"""Media probing, downloading, metadata tagging, artwork, and conversion engine."""

from __future__ import annotations

import base64
import hashlib
import json
import os
import re
import shutil
import struct
import subprocess
import tempfile
import threading
import time
import urllib.parse
import urllib.request
import uuid
from concurrent.futures import ThreadPoolExecutor
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any, Callable

from config import ART_CACHE_DIR, AUDIO_EXTENSIONS, CONFIG_DIR, SPOTIFY_NATIVE_EXTENSIONS
from link_resolver import (
    detect_streaming_service,
    find_audio_match,
    find_audio_matches,
    is_match_uri,
    parse_match_uri,
    resolve_streaming_link,
)
from platform_utils import (
    IS_WINDOWS,
    atomic_replace,
    decode_process_bytes,
    get_shared_ssl_context,
    normalize_path,
    path_key,
    popen_cmd,
    resolve_tool,
    run_cmd,
    safe_log,
)

STAGING_DIR = CONFIG_DIR / "staging"
PREVIEW_CACHE_DIR = STAGING_DIR / "preview-cache"
MAX_PREVIEW_CACHE_FILES = 2
CEF_NATIVE_PREVIEW_EXTENSIONS = {".mp3", ".wav", ".ogg", ".opus", ".flac"}
_PREVIEW_LOCK_GUARD = threading.Lock()
_PREVIEW_KEY_LOCKS: dict[str, threading.Lock] = {}
_MAX_PREVIEW_KEY_LOCKS = 64
_STAGING_CLEANUP_LOCK = threading.Lock()
_LAST_STAGING_CLEANUP_TS = 0.0
_STAGING_CLEANUP_MIN_INTERVAL = 60.0
_SAFE_STAGE_ID_RE = re.compile(r"^[a-zA-Z0-9_-]{4,48}$")
MAX_IMPORT_FILE_BYTES = 500 * 1024 * 1024  # 500 MB per dropped audio file
ART_THUMB_MAX_PX = 400
ART_THUMB_QUALITY = 4
ART_EMBED_MAX_PX = 1000
ART_EMBED_QUALITY = 2
MAX_FINISHED_DOWNLOAD_JOBS = 30

YT_DLP_PATH = resolve_tool("yt-dlp")
FFMPEG_PATH = resolve_tool("ffmpeg")
FFPROBE_PATH = resolve_tool("ffprobe")

YT_DLP_BIN = YT_DLP_PATH or "yt-dlp"
FFMPEG_BIN = FFMPEG_PATH or "ffmpeg"
FFPROBE_BIN = FFPROBE_PATH or "ffprobe"

_WINDOWS_RESERVED_NAMES = {
    "con",
    "prn",
    "aux",
    "nul",
    *(f"com{i}" for i in range(1, 10)),
    *(f"lpt{i}" for i in range(1, 10)),
}

JUNK_TITLE_PATTERNS = [
    r"\s*[\(\[]\s*official\s*(music\s*)?(video|audio|visualizer|lyric\s*video|lyrics|hd|4k|mv)\s*[\)\]]",
    r"\s*[\(\[]\s*(lyrics?|audio|hd|4k|hq|mv|full\s*song|explicit|clean)\s*[\)\]]",
    r"\s*[\(\[]\s*prod\.?\s+by\s+[^\)\]]+[\)\]]",
    r"\s*\|\s*official\s*(music\s*)?(video|audio).*$",
]


def sanitize_filename(name: str, max_len: int = 140, *, windows_compat: bool | None = None) -> str:
    cleaned = re.sub(r'[\\/:*?"<>|\x00-\x1f]', "", name or "").strip()
    cleaned = re.sub(r"\s+", " ", cleaned)
    cleaned = cleaned[:max_len].rstrip(". ")
    if not cleaned or cleaned in {".", ".."}:
        return "Untitled"
    # Guard Windows reserved device names (CON, PRN, AUX, NUL, COM1-9, LPT1-9) on Windows
    apply_win = IS_WINDOWS if windows_compat is None else windows_compat
    if apply_win:
        stem_part = cleaned.split(".", 1)[0].rstrip(" ").lower()
        if stem_part in _WINDOWS_RESERVED_NAMES:
            cleaned = f"_{cleaned}"
            cleaned = cleaned[:max_len].rstrip(". ")
    return cleaned or "Untitled"


def clean_track_title(raw_title: str) -> str:
    title = (raw_title or "").strip()
    for pat in JUNK_TITLE_PATTERNS:
        title = re.sub(pat, "", title, flags=re.IGNORECASE)
    title = re.sub(r"\s+", " ", title).strip(" -–—|")
    return title or raw_title.strip() or "Untitled"


def infer_artist_and_title(info: dict[str, Any], clean_titles: bool = True) -> tuple[str, str]:
    """Infer clean artist and track title from yt-dlp metadata."""
    raw_title = (info.get("track") or info.get("title") or "Untitled").strip()
    artist = (
        info.get("artist")
        or info.get("creator")
        or info.get("album_artist")
        or ""
    ).strip()
    uploader = (info.get("uploader") or info.get("channel") or "").strip()
    uploader = re.sub(r"\s*-\s*Topic$", "", uploader, flags=re.IGNORECASE).strip()

    title = clean_track_title(raw_title) if clean_titles else raw_title

    if not artist:
        # Try splitting "Artist - Title"
        split_match = re.match(r"^(.+?)\s+[-–—]\s+(.+)$", title)
        if split_match and len(split_match.group(1)) <= 60:
            artist = split_match.group(1).strip()
            title = split_match.group(2).strip()
        else:
            artist = uploader or "Unknown Artist"

    return artist, title


def format_bytes(num_bytes: int | float | None) -> str:
    if not num_bytes or num_bytes <= 0:
        return ""
    for unit in ("B", "KB", "MB", "GB"):
        if num_bytes < 1024:
            return f"{num_bytes:.1f} {unit}" if unit != "B" else f"{int(num_bytes)} B"
        num_bytes /= 1024.0
    return f"{num_bytes:.1f} TB"


def initial_tool_versions_hint() -> dict[str, str]:
    """Fast non-blocking startup placeholder based on binary resolution (avoids 5-7s PyInstaller unpack)."""
    return {
        "yt_dlp": "checking" if YT_DLP_PATH else "missing",
        "ffmpeg": "checking" if FFMPEG_PATH else "missing",
        "ffprobe": "checking" if FFPROBE_PATH else "missing",
    }


def detect_tool_versions() -> dict[str, str]:
    probes = [
        ("yt_dlp", [YT_DLP_BIN, "--version"]),
        ("ffmpeg", [FFMPEG_BIN, "-version"]),
        ("ffprobe", [FFPROBE_BIN, "-version"]),
    ]

    def _probe_one(item: tuple[str, list[str]]) -> tuple[str, str]:
        name, cmd = item
        try:
            proc = run_cmd(cmd, stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True, timeout=15)
            out = proc.stdout or ""
            if proc.returncode == 0 and out.strip():
                return name, out.splitlines()[0].strip()
            return name, "missing"
        except Exception:
            return name, "missing"

    versions: dict[str, str] = {}
    with ThreadPoolExecutor(max_workers=3) as pool:
        for name, ver in pool.map(_probe_one, probes):
            versions[name] = ver
    return versions


_CHAPTER_NUM_PREFIX_RE = re.compile(r"^\s*\d{1,3}\s*[.\-)\]:]\s+(?=\S)")


def parse_video_chapters(
    raw_chapters: list[dict[str, Any]] | None,
    total_duration: float = 0.0,
    *,
    clean_titles: bool = True,
) -> list[dict[str, Any]]:
    """Parse yt-dlp video chapter metadata into normalized, sequential album track chapters."""
    if not isinstance(raw_chapters, list) or len(raw_chapters) < 2:
        return []
    total_dur = max(0.0, float(total_duration or 0.0))
    normalized_raw: list[tuple[float, float | None, str]] = []
    for item in raw_chapters:
        if not isinstance(item, dict):
            continue
        try:
            start_t = max(0.0, float(item.get("start_time")))
        except (TypeError, ValueError):
            continue
        end_val = item.get("end_time")
        end_t: float | None = None
        if end_val is not None:
            try:
                end_t = float(end_val)
            except (TypeError, ValueError):
                end_t = None
        raw_title = str(item.get("title") or "").strip()
        normalized_raw.append((start_t, end_t, raw_title))

    if len(normalized_raw) < 2:
        return []
    normalized_raw.sort(key=lambda x: x[0])

    chapters: list[dict[str, Any]] = []
    for idx, (start_t, end_t, raw_title) in enumerate(normalized_raw):
        if end_t is None or end_t <= start_t:
            if idx + 1 < len(normalized_raw):
                end_t = normalized_raw[idx + 1][0]
            elif total_dur > start_t:
                end_t = total_dur
            else:
                continue
        if total_dur > 0 and end_t > total_dur:
            end_t = total_dur
        dur = round(end_t - start_t, 2)
        if dur < 1.0:
            continue
        title = _CHAPTER_NUM_PREFIX_RE.sub("", raw_title).strip() or raw_title or f"Track {len(chapters) + 1}"
        if clean_titles:
            title = clean_track_title(title)
        track_num = len(chapters) + 1
        chapters.append(
            {
                "index": track_num,
                "track_number": track_num,
                "title": title,
                "start_time": round(start_t, 3),
                "end_time": round(end_t, 3),
                "duration": dur,
            }
        )
    return chapters if len(chapters) >= 2 else []


def build_chapter_split_command(
    source_path: str | Path,
    dest_path: str | Path,
    start_time: float,
    end_time: float,
    *,
    tags: dict[str, Any] | None = None,
    artwork_path: str | Path | None = None,
    ffmpeg_bin: str | None = None,
) -> list[str]:
    """Build a deterministic, sample-accurate ffmpeg command to slice and tag one chapter track."""
    start = max(0.0, float(start_time))
    end = float(end_time)
    if end <= start:
        raise ValueError(f"Invalid chapter range: start_time={start} must be < end_time={end}")

    src = Path(source_path)
    dst = Path(dest_path)
    ext = dst.suffix.lower()
    bin_path = ffmpeg_bin or FFMPEG_BIN
    can_embed_art = ext in {".mp3", ".m4a", ".mp4", ".flac"}
    use_art = bool(artwork_path and can_embed_art and Path(artwork_path).exists())

    cmd: list[str] = [
        bin_path,
        "-y",
        "-v",
        "error",
        "-i",
        str(src),
    ]
    if use_art:
        cmd.extend(["-i", str(artwork_path)])

    cmd.extend(["-ss", f"{start:.3f}", "-to", f"{end:.3f}"])
    if use_art:
        cmd.extend(["-map", "0:a:0", "-map", "1:v:0", "-c:v", "mjpeg", "-disposition:v:0", "attached_pic"])
    else:
        cmd.extend(["-map", "0:a:0", "-vn"])

    if ext in {".m4a", ".mp4"}:
        cmd.extend(["-c:a", "aac", "-b:a", "256k", "-movflags", "+faststart"])
    elif ext == ".mp3":
        cmd.extend(["-c:a", "libmp3lame", "-b:a", "320k", "-id3v2_version", "3"])
    elif ext == ".flac":
        cmd.extend(["-c:a", "flac"])
    elif ext == ".wav":
        cmd.extend(["-c:a", "pcm_s16le"])
    else:
        cmd.extend(["-c:a", "copy"])

    # Avoid carrying over source chapter markers into individual track files
    cmd.extend(["-map_chapters", "-1"])

    tag_map = tags or {}
    meta_pairs = [
        ("title", tag_map.get("title")),
        ("artist", tag_map.get("artist")),
        ("album", tag_map.get("album")),
        ("album_artist", tag_map.get("album_artist")),
        ("date", tag_map.get("year")),
        ("genre", tag_map.get("genre")),
        ("track", tag_map.get("track") or (str(tag_map["track_number"]) if tag_map.get("track_number") else "")),
        ("comment", tag_map.get("comment")),
    ]
    for key, val in meta_pairs:
        sval = str(val or "").strip()
        if sval:
            cmd.extend(["-metadata", f"{key}={sval}"])

    cmd.append(str(dst))
    return cmd


def _select_best_audio_stream(formats: list[dict[str, Any]]) -> dict[str, Any] | None:
    """Inspect yt-dlp format list and identify the best audio stream."""
    if not formats:
        return None

    audio_only = [
        f
        for f in formats
        if f.get("acodec") and f.get("acodec") != "none" and (not f.get("vcodec") or f.get("vcodec") == "none")
    ]
    candidates = audio_only if audio_only else [
        f for f in formats if f.get("acodec") and f.get("acodec") != "none"
    ]
    if not candidates:
        return None

    def score(fmt: dict[str, Any]) -> tuple[int, float, float]:
        ext = (fmt.get("ext") or "").lower()
        acodec = (fmt.get("acodec") or "").lower()
        is_lossless = 1 if (ext in {"flac", "wav", "alac", "aiff"} or "flac" in acodec or "pcm" in acodec) else 0
        abr = float(fmt.get("abr") or fmt.get("tbr") or 0)
        asr = float(fmt.get("asr") or 0)
        return (is_lossless, abr, asr)

    return max(candidates, key=score)


def _select_best_spotify_native_stream(formats: list[dict[str, Any]]) -> dict[str, Any] | None:
    native = [
        f
        for f in formats
        if f.get("acodec")
        and f.get("acodec") != "none"
        and (not f.get("vcodec") or f.get("vcodec") == "none")
        and f".{(f.get('ext') or '').lower()}" in SPOTIFY_NATIVE_EXTENSIONS
    ]
    if not native:
        return None
    return max(native, key=lambda f: float(f.get("abr") or f.get("tbr") or 0))


def _describe_stream(stream: dict[str, Any] | None) -> dict[str, Any]:
    if not stream:
        return {
            "ext": "unknown",
            "acodec": "best",
            "abr": None,
            "asr": None,
            "filesize": None,
            "label": "Best available source audio",
            "spotify_native": False,
        }

    ext = (stream.get("ext") or "audio").lower()
    acodec = (stream.get("acodec") or ext).lower()
    if acodec.startswith("mp4a"):
        codec_pretty = "AAC"
    elif "opus" in acodec:
        codec_pretty = "Opus"
    elif "mp3" in acodec:
        codec_pretty = "MP3"
    elif "flac" in acodec:
        codec_pretty = "FLAC"
    elif "vorbis" in acodec:
        codec_pretty = "Vorbis"
    else:
        codec_pretty = acodec.upper()

    abr = stream.get("abr") or stream.get("tbr")
    asr = stream.get("asr")
    size = stream.get("filesize") or stream.get("filesize_approx")

    parts = [f"{ext.upper()} ({codec_pretty})"]
    if abr:
        parts.append(f"{round(float(abr))} kbps")
    if asr:
        parts.append(f"{round(float(asr) / 1000, 1):g} kHz")
    if size:
        parts.append(f"~{format_bytes(size)}")

    return {
        "ext": ext,
        "acodec": codec_pretty,
        "abr": round(float(abr)) if abr else None,
        "asr": int(asr) if asr else None,
        "filesize": int(size) if size else None,
        "label": " · ".join(parts),
        "spotify_native": f".{ext}" in SPOTIFY_NATIVE_EXTENSIONS,
    }


def build_format_options(best_stream: dict[str, Any], best_native: dict[str, Any] | None) -> list[dict[str, Any]]:
    """Build format options showing both the detected best available format and user choices."""
    raw_ext = best_stream.get("ext", "audio").upper()
    raw_label = best_stream.get("label", "Best source stream")
    raw_native = bool(best_stream.get("spotify_native"))

    if best_native:
        native_desc = _describe_stream(best_native)
        spotify_sub = f"Direct {native_desc['label']} (no re-encode)" if (
            best_native.get("abr") and best_stream.get("abr") and float(best_native.get("abr") or 0) >= float(best_stream.get("abr") or 0) * 0.85
        ) else f"Transcodes best source ({raw_ext}) → M4A AAC 256k"
    else:
        spotify_sub = f"Transcodes best source ({raw_ext}) → M4A AAC 256k"

    return [
        {
            "id": "best_spotify",
            "label": "Best for Spotify (Auto M4A/MP3)",
            "ext": "m4a",
            "description": spotify_sub,
            "badges": ["Recommended", "Spotify Native"],
            "spotify_compatible": True,
        },
        {
            "id": "best_raw",
            "label": f"Best Original Source ({raw_ext})",
            "ext": best_stream.get("ext", "original"),
            "description": f"{raw_label} — untouched highest quality stream",
            "badges": ["Best Source", "Spotify Native" if raw_native else "Archive / Raw"],
            "spotify_compatible": raw_native,
        },
        {
            "id": "m4a",
            "label": "M4A (AAC · Highest Quality)",
            "ext": "m4a",
            "description": "Apple & Spotify native AAC with crisp cover art & tags",
            "badges": ["Spotify Native"],
            "spotify_compatible": True,
        },
        {
            "id": "mp3",
            "label": "MP3 (320 kbps)",
            "ext": "mp3",
            "description": "Universal compatibility across all Spotify Local Files devices",
            "badges": ["Spotify Native"],
            "spotify_compatible": True,
        },
        {
            "id": "wav",
            "label": "WAV (Uncompressed PCM)",
            "ext": "wav",
            "description": "Uncompressed lossless audio (large file, limited Spotify tag support)",
            "badges": ["Lossless"],
            "spotify_compatible": False,
        },
        {
            "id": "flac",
            "label": "FLAC (Lossless)",
            "ext": "flac",
            "description": "Lossless compressed archive with full Vorbis tags & cover art",
            "badges": ["Lossless"],
            "spotify_compatible": False,
        },
    ]


_SAFE_COOKIE_BROWSER_RE = re.compile(r"^[a-z0-9_-]+(?::[^/\r\n\\]+)?$", re.IGNORECASE)


def build_yt_dlp_cookie_args(cfg: dict[str, Any] | None) -> list[str]:
    """Return yt-dlp --cookies-from-browser / --cookies CLI arguments based on config."""
    if not isinstance(cfg, dict):
        return []
    mode = str(cfg.get("yt_cookies_mode") or "none").strip().lower()
    if mode == "browser":
        browser = str(cfg.get("yt_cookies_browser") or "").strip()
        if browser and _SAFE_COOKIE_BROWSER_RE.match(browser):
            return ["--cookies-from-browser", browser]
    elif mode == "file":
        raw_path = str(cfg.get("yt_cookies_file") or "").strip()
        if raw_path:
            cookie_path = Path(normalize_path(raw_path))
            if cookie_path.is_file():
                return ["--cookies", str(cookie_path)]
    return []


def is_youtube_url(url: str) -> bool:
    low = (url or "").lower()
    return any(d in low for d in ("youtube.com", "youtu.be", "music.youtube.com"))


def _is_bot_check_error(err_text: str) -> bool:
    low = (err_text or "").lower()
    return ("sign in to confirm" in low and "bot" in low) or "confirm you're not a bot" in low or "confirm you’re not a bot" in low


def _is_browser_cookie_lock_error(err_text: str) -> bool:
    low = (err_text or "").lower()
    return any(
        tok in low
        for tok in (
            "could not copy chrome cookie database",
            "could not copy edge cookie database",
            "could not copy brave cookie database",
            "failed to decrypt with dpapi",
            "app-bound",
            "cookie database",
        )
    )


def friendly_yt_dlp_error(raw_err: str, *, cookies_configured: bool = False) -> str:
    """Turn verbose yt-dlp error strings into clear, actionable messages."""
    clean = (raw_err or "Failed to process URL").strip()
    if _is_browser_cookie_lock_error(clean):
        return (
            "Could not read cookies from that browser (Chrome/Edge lock cookies on Windows). "
            "Open Settings → YouTube Cookies and switch to Firefox or an exported cookies.txt file."
        )
    if _is_bot_check_error(clean):
        if cookies_configured:
            return (
                "YouTube still asked for sign-in verification. Refresh your YouTube login in your browser "
                "or re-export cookies.txt in Settings → YouTube Cookies."
            )
        return (
            "YouTube requested sign-in verification (anti-bot check). "
            "Open Settings → YouTube Cookies and select Firefox or a cookies.txt file, then try again."
        )
    lines = [l.strip() for l in clean.splitlines() if l.strip()]
    err_line = next((l for l in reversed(lines) if "ERROR:" in l), lines[-1] if lines else clean)
    return err_line


def _run_yt_dlp_json(
    url: str,
    *,
    flat_playlist: bool = True,
    cookie_args: list[str] | None = None,
    timeout: int = 45,
    max_attempts: int | None = None,
) -> dict[str, Any]:
    """Run yt-dlp --dump-single-json with clean UTF-8/cp1252 decoding and YouTube network retries."""
    c_args = list(cookie_args or [])
    base = [
        YT_DLP_BIN,
        "--dump-single-json",
        "--no-warnings",
        "--skip-download",
    ]
    if flat_playlist:
        base.append("--flat-playlist")

    attempts: list[list[str]] = [[*base, *c_args, url]]
    if is_youtube_url(url):
        attempts.append([*base, "--force-ipv4", *c_args, url])
        if not c_args:
            attempts.append([
                *base,
                "--force-ipv4",
                "--extractor-args",
                "youtube:player_client=tv,web_safari,mweb",
                url,
            ])
    if max_attempts is not None and max_attempts > 0:
        attempts = attempts[:max_attempts]

    last_err = "Failed to probe URL"
    for cmd in attempts:
        proc = run_cmd(cmd, capture_output=True, timeout=timeout)
        stdout_txt = decode_process_bytes(proc.stdout)
        stderr_txt = decode_process_bytes(proc.stderr)
        if proc.returncode == 0 and stdout_txt.strip():
            return json.loads(stdout_txt)
        last_err = (stderr_txt or stdout_txt or "Failed to probe URL").strip()
        low = last_err.lower()
        if _is_bot_check_error(last_err) or _is_browser_cookie_lock_error(last_err):
            break
        retryable = any(
            tok in low
            for tok in ("403", "429", "forbidden", "too many requests", "timed out", "reset by peer", "eof", "unavailable", "requested format")
        )
        if not retryable:
            break

    raise RuntimeError(friendly_yt_dlp_error(last_err, cookies_configured=bool(c_args)))


def _yt_dlp_search_entries(search_spec: str, cookie_args: list[str] | None = None) -> list[dict[str, Any]]:
    """Run a fast flat-playlist yt-dlp search (ytsearch5: / scsearch5:) and return entries."""
    cmd = [
        YT_DLP_BIN,
        "--flat-playlist",
        "--dump-single-json",
        "--no-warnings",
        "--skip-download",
        *(cookie_args or []),
        search_spec,
    ]
    proc = run_cmd(cmd, capture_output=True, timeout=25)
    stdout_txt = decode_process_bytes(proc.stdout)
    if proc.returncode != 0 or not stdout_txt.strip():
        return []
    data = json.loads(stdout_txt)
    return [e for e in (data.get("entries") or []) if isinstance(e, dict)]


def _search_catalog_itunes(query: str, limit: int = 6) -> list[dict[str, Any]]:
    """Search Apple Music / iTunes catalog for official tracks & albums (stdlib HTTP, no API key)."""
    out: list[dict[str, Any]] = []
    seen_urls: set[str] = set()
    for entity, kind, lim in (("album", "album", max(2, limit // 2)), ("song", "track", limit)):
        url = (
            "https://itunes.apple.com/search?"
            + urllib.parse.urlencode({"term": query, "media": "music", "entity": entity, "limit": str(lim)})
        )
        req = urllib.request.Request(url, headers={"User-Agent": "SpotiVault/1.0"})
        try:
            with urllib.request.urlopen(req, timeout=8, context=get_shared_ssl_context()) as resp:
                data = json.loads(resp.read().decode("utf-8", errors="replace"))
        except Exception:
            continue
        for item in data.get("results") or []:
            if kind == "album":
                target_url = str(item.get("collectionViewUrl") or "").strip()
                title = str(item.get("collectionName") or "").strip()
                album_name = title
                dur = 0.0
                track_count = int(item.get("trackCount") or 0)
            else:
                target_url = str(item.get("trackViewUrl") or "").strip()
                title = str(item.get("trackName") or "").strip()
                album_name = str(item.get("collectionName") or "").strip()
                dur = round(float(item.get("trackTimeMillis") or 0) / 1000.0, 1)
                track_count = 1
            if not target_url or not title or target_url in seen_urls:
                continue
            seen_urls.add(target_url)
            art = str(item.get("artworkUrl100") or item.get("artworkUrl60") or "").strip()
            if art:
                art = re.sub(r"\d+x\d+(?:bb)?", "300x300bb", art)
            rel_date = str(item.get("releaseDate") or "")
            year_m = re.match(r"(\d{4})", rel_date)
            out.append(
                {
                    "id": f"cat-{hashlib.sha1(target_url.encode('utf-8')).hexdigest()[:10]}",
                    "source": "catalog",
                    "source_label": "Apple Music Catalog",
                    "kind": kind,
                    "title": title,
                    "artist": str(item.get("artistName") or "Unknown Artist").strip(),
                    "album": album_name,
                    "year": year_m.group(1) if year_m else "",
                    "duration": dur,
                    "track_count": track_count,
                    "thumbnail": art or None,
                    "url": target_url,
                }
            )
    return out[:limit]


def _normalize_ytdlp_search_entry(entry: dict[str, Any], source: str) -> dict[str, Any] | None:
    if not isinstance(entry, dict):
        return None
    raw_url = str(entry.get("webpage_url") or entry.get("url") or "").strip()
    vid = str(entry.get("id") or "").strip()
    if source == "youtube":
        if not raw_url.startswith("http") and vid:
            raw_url = f"https://www.youtube.com/watch?v={vid}"
        source_label = "YouTube"
    else:
        source_label = "SoundCloud"
    if not raw_url.startswith("http"):
        return None
    title = str(entry.get("title") or "").strip()
    if not title:
        return None
    artist = str(entry.get("artist") or entry.get("uploader") or entry.get("channel") or "").strip()
    thumb = str(entry.get("thumbnail") or "").strip()
    if not thumb and isinstance(entry.get("thumbnails"), list) and entry["thumbnails"]:
        thumb = str(entry["thumbnails"][-1].get("url") or "").strip()
    if not thumb and source == "youtube" and vid:
        thumb = f"https://i.ytimg.com/vi/{vid}/hqdefault.jpg"
    return {
        "id": f"{source[:2]}-{hashlib.sha1(raw_url.encode('utf-8')).hexdigest()[:10]}",
        "source": source,
        "source_label": source_label,
        "kind": "track",
        "title": title,
        "artist": artist or "Unknown Artist",
        "album": "",
        "year": "",
        "duration": float(entry.get("duration") or 0),
        "track_count": 1,
        "thumbnail": thumb or None,
        "url": raw_url,
    }


def search_music_sources(
    query: str,
    *,
    sources: str = "all",
    limit: int = 12,
    cfg: dict[str, Any] | None = None,
) -> dict[str, Any]:
    """Search YouTube, SoundCloud, and Apple Music catalog metadata inline for Add Music."""
    q = (query or "").strip()
    if not q:
        return {"query": "", "results": [], "counts": {"catalog": 0, "youtube": 0, "soundcloud": 0}}

    src_mode = (sources or "all").strip().lower()
    cookie_args = build_yt_dlp_cookie_args(cfg)
    want_catalog = src_mode in {"all", "catalog"}
    want_yt = src_mode in {"all", "youtube"}
    want_sc = src_mode in {"all", "soundcloud"}

    cat_items: list[dict[str, Any]] = []
    yt_items: list[dict[str, Any]] = []
    sc_items: list[dict[str, Any]] = []

    def _run_cat() -> list[dict[str, Any]]:
        return _search_catalog_itunes(q, limit=min(6, limit))

    def _run_yt() -> list[dict[str, Any]]:
        entries = _yt_dlp_search_entries(f"ytsearch{min(6, limit)}:{q}", cookie_args=cookie_args)
        return [x for x in (_normalize_ytdlp_search_entry(e, "youtube") for e in entries) if x]

    def _run_sc() -> list[dict[str, Any]]:
        entries = _yt_dlp_search_entries(f"scsearch{min(4, limit)}:{q}")
        return [x for x in (_normalize_ytdlp_search_entry(e, "soundcloud") for e in entries) if x]

    futures: dict[str, Any] = {}
    with ThreadPoolExecutor(max_workers=3) as pool:
        if want_catalog:
            futures["catalog"] = pool.submit(_run_cat)
        if want_yt:
            futures["youtube"] = pool.submit(_run_yt)
        if want_sc:
            futures["soundcloud"] = pool.submit(_run_sc)

        for key, fut in futures.items():
            try:
                res = fut.result(timeout=26)
            except Exception:
                res = []
            if key == "catalog":
                cat_items = res
            elif key == "youtube":
                yt_items = res
            elif key == "soundcloud":
                sc_items = res

    combined: list[dict[str, Any]] = []
    seen_urls: set[str] = set()
    for bucket in (cat_items, yt_items, sc_items):
        for item in bucket:
            u = item.get("url") or ""
            if u and u not in seen_urls:
                seen_urls.add(u)
                combined.append(item)

    return {
        "query": q,
        "results": combined[:limit],
        "counts": {
            "catalog": len(cat_items),
            "youtube": len(yt_items),
            "soundcloud": len(sc_items),
        },
    }


def _probe_streaming_service_url(url: str, cfg: dict[str, Any] | None = None) -> dict[str, Any]:
    """Resolve Qobuz/Tidal/Apple Music/Deezer/Spotify/Amazon Music metadata and match audio stream."""
    resolved = resolve_streaming_link(url)
    cookie_args = build_yt_dlp_cookie_args(cfg)
    svc_label = resolved.get("service_label") or "Music"

    def _search_both(spec: str) -> list[dict[str, Any]]:
        return _yt_dlp_search_entries(spec, cookie_args)

    def _probe_first_playable(
        track_title: str,
        track_artist: str,
        *,
        duration: float = 0.0,
        direct_links: dict[str, str] | None = None,
    ) -> tuple[dict[str, str], dict[str, Any]] | tuple[None, None]:
        """Try top YouTube candidates first (fast 1-shot probe), then SoundCloud candidates (skipping DRM/unavailable)."""
        last_exc: Exception | None = None
        for provider_group in (("youtube",), ("soundcloud",)):
            candidates = find_audio_matches(
                track_title,
                track_artist,
                duration=duration,
                direct_links=direct_links if provider_group == ("youtube",) else None,
                search_fn=_search_both,
                limit=3,
                providers=provider_group,
            )
            for cand in candidates:
                try:
                    probed = _run_yt_dlp_json(
                        cand["url"],
                        flat_playlist=False,
                        cookie_args=cookie_args,
                        timeout=25,
                        max_attempts=1,
                    )
                    if probed and (probed.get("formats") or probed.get("url")):
                        return cand, probed
                except Exception as exc:
                    last_exc = exc
                    if _is_browser_cookie_lock_error(str(exc)):
                        raise
                    continue
        if last_exc is not None:
            raise last_exc
        return None, None

    if resolved.get("kind") == "playlist":
        entries = list(resolved.get("entries") or [])
        first_best = _describe_stream(None)
        first_native = None
        matched_via = "YouTube / SoundCloud"
        if entries:
            e0 = entries[0]
            try:
                cand, sub_data = _probe_first_playable(
                    e0.get("title") or "",
                    e0.get("artist") or resolved.get("artist") or "",
                    duration=float(e0.get("duration") or 0),
                )
                if cand and sub_data:
                    formats = sub_data.get("formats") or []
                    first_best = _describe_stream(_select_best_audio_stream(formats))
                    first_native = _select_best_spotify_native_stream(formats)
                    entries[0] = {**e0, "url": sub_data.get("webpage_url") or cand["url"]}
                    matched_via = cand.get("provider") or matched_via
            except Exception:
                pass

        return {
            "kind": "playlist",
            "url": url,
            "source_url": url,
            "extractor": f"{svc_label} · via {matched_via}",
            "matched_from": svc_label,
            "matched_via": matched_via,
            "catalog_verified": True,
            "title": resolved.get("title") or "Album",
            "artist": resolved.get("artist") or "Various Artists",
            "album": resolved.get("album") or resolved.get("title") or "Album",
            "album_artist": resolved.get("album_artist") or resolved.get("artist") or "Various Artists",
            "year": resolved.get("year") or "",
            "genre": resolved.get("genre") or "",
            "thumbnail": resolved.get("thumbnail") or "",
            "fallback_artwork_url": resolved.get("fallback_artwork_url") or "",
            "track_count": len(entries),
            "entries": entries,
            "best_source": first_best,
            "format_options": build_format_options(first_best, first_native),
        }

    # Single track: match best playable audio stream and inspect its exact formats
    title = resolved.get("title") or "Untitled"
    artist = resolved.get("artist") or "Unknown Artist"
    duration = float(resolved.get("duration") or 0)
    match, data = _probe_first_playable(
        title,
        artist,
        duration=duration,
        direct_links=resolved.get("direct_links"),
    )
    if not match or not data:
        raise RuntimeError(f"Resolved \"{artist} - {title}\" from {svc_label}, but could not find a playable stream on YouTube or SoundCloud.")

    matched_url = match["url"]
    matched_via = match.get("provider") or "YouTube"

    formats = (data or {}).get("formats") or []
    best_stream = _select_best_audio_stream(formats)
    best_native = _select_best_spotify_native_stream(formats)
    best_desc = _describe_stream(best_stream)

    audio_streams = []
    seen_keys: set[tuple[str, int]] = set()
    for f in sorted(
        [x for x in formats if x.get("acodec") and x.get("acodec") != "none"],
        key=lambda x: float(x.get("abr") or x.get("tbr") or 0),
        reverse=True,
    ):
        d = _describe_stream(f)
        key = (d["ext"], d["abr"] or 0)
        if key not in seen_keys:
            seen_keys.add(key)
            audio_streams.append(
                {
                    "format_id": f.get("format_id"),
                    "ext": d["ext"],
                    "acodec": d["acodec"],
                    "abr": d["abr"],
                    "asr": d["asr"],
                    "filesize": d["filesize"],
                    "label": d["label"],
                    "spotify_native": d["spotify_native"],
                }
            )
        if len(audio_streams) >= 6:
            break

    thumb = resolved.get("thumbnail") or (data or {}).get("thumbnail") or ""
    return {
        "kind": "track",
        "url": (data or {}).get("webpage_url") or matched_url,
        "source_url": url,
        "extractor": f"{svc_label} · via {matched_via}",
        "matched_from": svc_label,
        "matched_via": matched_via,
        "catalog_verified": True,
        "title": title,
        "raw_title": f"{artist} - {title}",
        "artist": artist,
        "album": resolved.get("album") or "Single",
        "album_artist": resolved.get("album_artist") or artist,
        "year": resolved.get("year") or "",
        "genre": resolved.get("genre") or "",
        "track_number": int(resolved.get("track_number") or 0),
        "duration": duration or (data or {}).get("duration") or 0,
        "thumbnail": thumb,
        "fallback_artwork_url": resolved.get("fallback_artwork_url") or "",
        "best_source": best_desc,
        "available_streams": audio_streams,
        "format_options": build_format_options(best_desc, best_native),
    }


def probe_url(url: str, clean_titles: bool = True, cfg: dict[str, Any] | None = None) -> dict[str, Any]:
    """Probe any yt-dlp URL (YouTube, SoundCloud, Bandcamp, etc.) or catalog link (Qobuz, Tidal, Apple Music, Deezer, Spotify)."""
    url = (url or "").strip()
    if not url:
        raise ValueError("URL is required")

    if detect_streaming_service(url):
        return _probe_streaming_service_url(url, cfg=cfg)

    cookie_args = build_yt_dlp_cookie_args(cfg)
    data = _run_yt_dlp_json(url, flat_playlist=True, cookie_args=cookie_args, timeout=45)
    is_playlist = data.get("_type") == "playlist" or bool(data.get("entries"))

    if is_playlist:
        entries = [e for e in (data.get("entries") or []) if e]
        # Probe first entry for accurate format detection if available
        first_best = _describe_stream(None)
        first_native = None
        if entries:
            first_url = entries[0].get("webpage_url") or entries[0].get("url")
            if first_url and str(first_url).startswith("http"):
                try:
                    sub_data = _run_yt_dlp_json(first_url, flat_playlist=False, cookie_args=cookie_args, timeout=25)
                    formats = sub_data.get("formats") or []
                    first_best = _describe_stream(_select_best_audio_stream(formats))
                    first_native = _select_best_spotify_native_stream(formats)
                except Exception:
                    pass

        playlist_title = (data.get("title") or "Downloaded Playlist").strip()
        playlist_artist = (data.get("uploader") or data.get("channel") or "").strip()
        parsed_entries = []
        for idx, entry in enumerate(entries, start=1):
            e_artist, e_title = infer_artist_and_title(entry, clean_titles=clean_titles)
            if e_artist == "Unknown Artist" and playlist_artist:
                e_artist = playlist_artist
            e_url = entry.get("webpage_url") or entry.get("url") or ""
            if e_url and not str(e_url).startswith("http") and entry.get("id"):
                if "youtube" in (data.get("extractor_key") or "").lower():
                    e_url = f"https://www.youtube.com/watch?v={entry['id']}"
            thumb = entry.get("thumbnail")
            if not thumb and entry.get("thumbnails"):
                thumb = entry["thumbnails"][-1].get("url")
            parsed_entries.append(
                {
                    "index": idx,
                    "url": e_url,
                    "title": e_title,
                    "artist": e_artist,
                    "album": playlist_title,
                    "duration": entry.get("duration") or 0,
                    "thumbnail": thumb or data.get("thumbnail") or "",
                }
            )

        thumb = data.get("thumbnail")
        if not thumb and data.get("thumbnails"):
            thumb = data["thumbnails"][-1].get("url")
        if not thumb and parsed_entries:
            thumb = parsed_entries[0].get("thumbnail", "")

        return {
            "kind": "playlist",
            "url": url,
            "extractor": data.get("extractor_key") or data.get("extractor") or "Web",
            "title": playlist_title,
            "artist": playlist_artist or "Various Artists",
            "album": playlist_title,
            "thumbnail": thumb or "",
            "track_count": len(parsed_entries),
            "entries": parsed_entries,
            "best_source": first_best,
            "format_options": build_format_options(first_best, first_native),
        }

    # Single track
    formats = data.get("formats") or []
    best_stream = _select_best_audio_stream(formats)
    best_native = _select_best_spotify_native_stream(formats)
    best_desc = _describe_stream(best_stream)

    artist, title = infer_artist_and_title(data, clean_titles=clean_titles)
    album = (data.get("album") or "").strip()
    year = ""
    if data.get("release_year"):
        year = str(data["release_year"])
    elif data.get("upload_date") and len(str(data["upload_date"])) >= 4:
        year = str(data["upload_date"])[:4]

    thumb = data.get("thumbnail") or ""
    if not thumb and data.get("thumbnails"):
        thumb = data["thumbnails"][-1].get("url") or ""

    # Expose top available raw audio streams for transparency
    audio_streams = []
    seen_keys: set[tuple[str, int]] = set()
    for f in sorted(
        [x for x in formats if x.get("acodec") and x.get("acodec") != "none"],
        key=lambda x: float(x.get("abr") or x.get("tbr") or 0),
        reverse=True,
    ):
        d = _describe_stream(f)
        key = (d["ext"], d["abr"] or 0)
        if key not in seen_keys:
            seen_keys.add(key)
            audio_streams.append(
                {
                    "format_id": f.get("format_id"),
                    "ext": d["ext"],
                    "acodec": d["acodec"],
                    "abr": d["abr"],
                    "asr": d["asr"],
                    "filesize": d["filesize"],
                    "label": d["label"],
                    "spotify_native": d["spotify_native"],
                }
            )
        if len(audio_streams) >= 6:
            break

    chapters = parse_video_chapters(
        data.get("chapters"),
        total_duration=float(data.get("duration") or 0),
        clean_titles=clean_titles,
    )

    return {
        "kind": "track",
        "url": data.get("webpage_url") or url,
        "extractor": data.get("extractor_key") or data.get("extractor") or "Web",
        "title": title,
        "raw_title": data.get("title") or title,
        "artist": artist,
        "album": album or "Singles",
        "album_artist": (data.get("album_artist") or artist),
        "year": year,
        "genre": (data.get("genre") or ""),
        "duration": data.get("duration") or 0,
        "thumbnail": thumb,
        "chapters": chapters,
        "best_source": best_desc,
        "available_streams": audio_streams,
        "format_options": build_format_options(best_desc, best_native),
    }


# ---------------------------------------------------------------------------
# FFprobe / FFmpeg Metadata & Artwork Engine
# ---------------------------------------------------------------------------

def probe_audio_file(file_path: str | Path) -> dict[str, Any]:
    """Read tags, technical audio stats, and embedded cover art info using ffprobe."""
    norm_str = normalize_path(file_path)
    path = Path(norm_str)
    cmd = [
        FFPROBE_BIN,
        "-v",
        "quiet",
        "-print_format",
        "json",
        "-show_format",
        "-show_streams",
        str(path),
    ]
    proc = run_cmd(cmd, capture_output=True, text=True, timeout=15)
    if proc.returncode != 0:
        raise RuntimeError(f"ffprobe failed for {path.name}")

    data = json.loads(proc.stdout or "{}")
    fmt = data.get("format") or {}
    streams = data.get("streams") or []

    # Merge tags from format and audio streams only (never video/cover-art streams!)
    tags_lower: dict[str, str] = {}
    audio_streams = [s for s in streams if s.get("codec_type") == "audio"]
    for container in [*audio_streams, fmt]:
        for k, v in (container.get("tags") or {}).items():
            if v is not None and str(v).strip():
                tags_lower[k.lower()] = str(v).strip()

    audio_stream = next((s for s in streams if s.get("codec_type") == "audio"), {})
    has_artwork = any(
        s.get("codec_type") == "video"
        and (
            (s.get("disposition") or {}).get("attached_pic") == 1
            or (s.get("codec_name") or "").lower() in {"mjpeg", "png", "webp", "bmp"}
        )
        for s in streams
    ) or get_custom_artwork_path(path).exists()

    stem = path.stem
    fallback_artist = "Unknown Artist"
    fallback_title = stem
    split_match = re.match(r"^(?:\d{1,2}\s*[-.]\s*)?(.+?)\s+[-–—]\s+(.+)$", stem)
    if split_match and not tags_lower.get("title"):
        fallback_artist = split_match.group(1).strip()
        fallback_title = split_match.group(2).strip()

    generic_folders = {
        "spotify local files",
        "music",
        "downloads",
        "media",
        "media.localized",
        "automatically add to music",
        "automatically add to music.localized",
        "unknown album",
    }
    parent_name = path.parent.name
    fallback_album = (
        parent_name
        if parent_name and parent_name.lower() not in generic_folders and not parent_name.endswith(".localized")
        else "Unknown Album"
    )

    raw_artist_tag = tags_lower.get("artist") or ""
    if raw_artist_tag.strip().lower() in {"unknown artist", "unknown"}:
        raw_artist_tag = ""
    raw_album_artist = tags_lower.get("album_artist") or tags_lower.get("albumartist") or ""
    if raw_album_artist.strip().lower() in {"unknown artist", "unknown"}:
        raw_album_artist = ""
    title = tags_lower.get("title") or fallback_title
    artist = raw_artist_tag or raw_album_artist or fallback_artist
    album = tags_lower.get("album") or fallback_album
    album_artist = raw_album_artist or artist
    genre = tags_lower.get("genre") or ""
    year_raw = tags_lower.get("date") or tags_lower.get("year") or tags_lower.get("tyer") or ""
    year_match = re.search(r"(\d{4})", year_raw)
    year = year_match.group(1) if year_match else ""

    def parse_num(val: str) -> int:
        m = re.match(r"(\d+)", val or "")
        return int(m.group(1)) if m else 0

    track_number = parse_num(tags_lower.get("track") or tags_lower.get("tracknumber") or "")
    disc_number = parse_num(tags_lower.get("disc") or tags_lower.get("discnumber") or "")

    duration = float(fmt.get("duration") or audio_stream.get("duration") or 0)
    bitrate_bps = int(float(audio_stream.get("bit_rate") or fmt.get("bit_rate") or 0))
    sample_rate = int(float(audio_stream.get("sample_rate") or 0))
    channels = int(audio_stream.get("channels") or 0)
    codec = (audio_stream.get("codec_name") or path.suffix.lstrip(".")).upper()
    ext = path.suffix.lower()

    st = path.stat()
    return {
        "path": norm_str,
        "filename": path.name,
        "folder": normalize_path(path.parent),
        "ext": ext.lstrip("."),
        "spotify_compatible": ext in SPOTIFY_NATIVE_EXTENSIONS,
        "title": title,
        "artist": artist,
        "album": album,
        "album_artist": album_artist,
        "genre": genre,
        "year": year,
        "track_number": track_number,
        "disc_number": disc_number,
        "comment": tags_lower.get("comment") or tags_lower.get("description") or "",
        "duration": round(duration, 2),
        "bitrate": round(bitrate_bps / 1000) if bitrate_bps else 0,
        "sample_rate": sample_rate,
        "channels": channels,
        "codec": codec,
        "size": st.st_size,
        "mtime_ns": st.st_mtime_ns,
        "added_at": int(st.st_mtime),
        "has_artwork": has_artwork,
    }


def inspect_audio_technical(file_path: str | Path) -> dict[str, Any]:
    """Run on-demand ffprobe inspection for Track Technical Inspector (bit depth, codec, cover dims)."""
    path = Path(file_path)
    out: dict[str, Any] = {
        "exists": path.is_file(),
        "bit_depth": 0,
        "sample_fmt": "",
        "codec_long_name": "",
        "container": path.suffix.lstrip(".").upper(),
        "artwork_width": 0,
        "artwork_height": 0,
        "artwork_codec": "",
    }
    if not path.is_file():
        return out
    cmd = [
        FFPROBE_BIN,
        "-v",
        "quiet",
        "-print_format",
        "json",
        "-show_format",
        "-show_streams",
        str(path),
    ]
    try:
        proc = run_cmd(cmd, capture_output=True, timeout=15)
        data = json.loads(decode_process_bytes(proc.stdout) or "{}")
    except Exception:
        data = {}

    fmt = data.get("format") or {}
    streams = data.get("streams") or []
    audio_stream = next((s for s in streams if s.get("codec_type") == "audio"), {})
    video_stream = next((s for s in streams if s.get("codec_type") == "video"), {})

    out["container"] = str(fmt.get("format_long_name") or fmt.get("format_name") or out["container"])
    out["codec_long_name"] = str(audio_stream.get("codec_long_name") or audio_stream.get("codec_name") or "")
    out["sample_fmt"] = str(audio_stream.get("sample_fmt") or "")
    raw_bits = int(audio_stream.get("bits_per_raw_sample") or audio_stream.get("bits_per_sample") or 0)
    if not raw_bits and out["sample_fmt"]:
        m_bits = re.search(r"(\d+)", out["sample_fmt"])
        if m_bits:
            raw_bits = int(m_bits.group(1))
    out["bit_depth"] = raw_bits

    if video_stream:
        out["artwork_width"] = int(video_stream.get("width") or 0)
        out["artwork_height"] = int(video_stream.get("height") or 0)
        out["artwork_codec"] = str(video_stream.get("codec_name") or "").upper()
    else:
        custom_art = get_custom_artwork_path(path)
        if custom_art.is_file():
            dims = _read_jpeg_dimensions(custom_art)
            if dims:
                out["artwork_width"], out["artwork_height"] = dims
                out["artwork_codec"] = "JPEG (Sidecar)"
    return out


def _normalize_audio_lufs_in_place(file_path: Path) -> None:
    """Apply EBU R128 -14 LUFS loudness normalization while preserving sample rate & cover art."""
    ext = file_path.suffix.lower().lstrip(".")
    info = probe_audio_file(file_path)
    tech = inspect_audio_technical(file_path)
    src_sr = int(info.get("sample_rate") or 0) or 44100
    bit_depth = int(tech.get("bit_depth") or 16)
    has_art = bool(info.get("has_artwork")) and ext in {"m4a", "mp3", "flac"}

    tmp_out = file_path.with_name(f".{file_path.stem}.lufs.{ext}")
    cmd = [
        FFMPEG_BIN,
        "-y",
        "-v",
        "error",
        "-i",
        str(file_path),
        "-map",
        "0:a",
    ]
    if has_art:
        cmd += ["-map", "0:v:0", "-c:v", "copy", "-disposition:v:0", "attached_pic"]
    else:
        cmd += ["-vn"]
    cmd += ["-af", "loudnorm=I=-14:TP=-1.5:LRA=11", "-ar", str(src_sr)]
    if ext == "mp3":
        cmd += ["-c:a", "libmp3lame", "-b:a", "320k", "-id3v2_version", "3"]
    elif ext in {"m4a", "mp4"}:
        cmd += ["-c:a", "aac", "-b:a", "256k", "-movflags", "+faststart"]
    elif ext == "wav":
        wav_codec = "pcm_s24le" if bit_depth >= 24 else "pcm_s16le"
        cmd += ["-c:a", wav_codec]
    elif ext == "flac":
        cmd += ["-c:a", "flac", "-compression_level", "5"]
    cmd += ["-map_metadata", "0", str(tmp_out)]
    try:
        proc = run_cmd(cmd, capture_output=True, text=True, timeout=180)
        if proc.returncode == 0 and tmp_out.is_file() and tmp_out.stat().st_size > 0:
            atomic_replace(tmp_out, file_path)
        else:
            tmp_out.unlink(missing_ok=True)
    except Exception:
        tmp_out.unlink(missing_ok=True)


def get_custom_artwork_path(file_path: str | Path) -> Path:
    """Sidecar artwork cache path for formats without attached_pic support (e.g. WAV/AIFF)."""
    key = hashlib.sha1(path_key(file_path, resolve=True).encode("utf-8")).hexdigest()[:24]
    return ART_CACHE_DIR / f"custom-{key}.jpg"


def get_artist_portrait_path(artist_name: str) -> Path:
    """Cached real portrait image path for a local artist."""
    norm = re.sub(r"\s+", " ", (artist_name or "").strip().lower())
    key = hashlib.sha1(norm.encode("utf-8")).hexdigest()[:20]
    return ART_CACHE_DIR / f"artist-{key}.jpg"


def save_artist_portrait(
    artist_name: str,
    artwork_url: str | None = None,
    artwork_base64: str | None = None,
    fallback_artwork_url: str | None = None,
    reject_blank: bool = False,
) -> Path | None:
    """Download/decode and square-crop an artist portrait into ART_CACHE_DIR (compact Retina thumbnail)."""
    art_file = _prepare_artwork_file(
        artwork_url=artwork_url,
        artwork_base64=artwork_base64,
        fallback_artwork_url=fallback_artwork_url,
        max_size=ART_THUMB_MAX_PX,
        quality=ART_THUMB_QUALITY,
    )
    if not art_file:
        return None
    try:
        # Auto-fetch guard: solid-color placeholders (e.g. Donda black square) compress to <4.5KB at 400px q:v 4
        if reject_blank and art_file.stat().st_size < 4500:
            return None
        ART_CACHE_DIR.mkdir(parents=True, exist_ok=True)
        dest = get_artist_portrait_path(artist_name)
        tmp = dest.with_suffix(".tmp.jpg")
        shutil.copy2(art_file, tmp)
        atomic_replace(tmp, dest)
        return dest
    finally:
        art_file.unlink(missing_ok=True)


def _read_jpeg_dimensions(image_path: Path) -> tuple[int, int] | None:
    """Fast pure-Python JPEG SOF width/height reader (0 subprocesses, avoids generational re-encoding)."""
    try:
        with image_path.open("rb") as fh:
            if fh.read(2) != b"\xff\xd8":
                return None
            while True:
                b = fh.read(1)
                if not b:
                    return None
                while b != b"\xff":
                    b = fh.read(1)
                    if not b:
                        return None
                while b == b"\xff":
                    b = fh.read(1)
                    if not b:
                        return None
                marker = b[0]
                if marker in (0xD8, 0xD9, 0x01) or (0xD0 <= marker <= 0xD7):
                    continue
                if marker == 0xDA:  # Start of Scan
                    return None
                seg_len_bytes = fh.read(2)
                if len(seg_len_bytes) < 2:
                    return None
                seg_len = struct.unpack(">H", seg_len_bytes)[0]
                if seg_len < 2:
                    return None
                # SOF0..SOF3, SOF5..SOF7, SOF9..SOF11, SOF13..SOF15
                if marker in (0xC0, 0xC1, 0xC2, 0xC3, 0xC5, 0xC6, 0xC7, 0xC9, 0xCA, 0xCB, 0xCD, 0xCE, 0xCF):
                    sof = fh.read(5)
                    if len(sof) < 5:
                        return None
                    height, width = struct.unpack(">HH", sof[1:5])
                    return int(width), int(height)
                fh.seek(seg_len - 2, os.SEEK_CUR)
    except OSError:
        return None


def compact_jpeg_image(
    image_path: str | Path,
    max_size: int = ART_THUMB_MAX_PX,
    quality: int = ART_THUMB_QUALITY,
) -> int:
    """Re-encode an oversized (>max_size px) cached JPEG down to Retina thumbnail dimensions.

    Checks JPEG pixel dimensions in pure Python first so already-compact thumbnails are
    never re-encoded again (zero generational quality loss & zero ffmpeg calls).
    """
    path = Path(image_path)
    if not path.exists() or not path.is_file():
        return 0
    dims = _read_jpeg_dimensions(path)
    if dims is not None and max(dims) <= int(max_size):
        return 0
    try:
        before_size = path.stat().st_size
    except OSError:
        return 0
    tmp = path.with_suffix(".compact.tmp.jpg")
    try:
        cmd = [
            FFMPEG_BIN,
            "-y",
            "-v",
            "error",
            "-i",
            str(path),
            "-vframes",
            "1",
            "-vf",
            f"scale='min({int(max_size)},iw)':-2",
            "-q:v",
            str(int(quality)),
            str(tmp),
        ]
        proc = run_cmd(cmd, capture_output=True, timeout=15)
        if proc.returncode == 0 and tmp.exists():
            after_size = tmp.stat().st_size
            if 0 < after_size < before_size:
                atomic_replace(tmp, path)
                return before_size - after_size
        tmp.unlink(missing_ok=True)
        return 0
    except Exception:
        tmp.unlink(missing_ok=True)
        return 0


def get_artwork_cache_path(track_id: str, mtime_ns: int) -> Path:
    key = hashlib.sha1(f"{track_id}:{mtime_ns}".encode()).hexdigest()[:20]
    return ART_CACHE_DIR / f"{key}.jpg"


def extract_full_artwork_temp(file_path: str | Path) -> tuple[Path | None, bool]:
    """Extract full-resolution embedded cover art to a temp file for lossless embedding onto audio files.

    Returns (path, should_unlink). Keeps art-cache/ clean and avoids shrinking embedded covers.
    """
    path = Path(file_path)
    custom_art = get_custom_artwork_path(path)
    if custom_art.exists() and custom_art.stat().st_size > 0:
        return custom_art, False

    fd, tmp_name = tempfile.mkstemp(prefix="lv_art_full_", suffix=".jpg")
    os.close(fd)
    tmp_path = Path(tmp_name)
    cmd = [
        FFMPEG_BIN,
        "-y",
        "-v",
        "error",
        "-i",
        str(path),
        "-an",
        "-vframes",
        "1",
        "-vf",
        f"scale='min({ART_EMBED_MAX_PX},iw)':-2",
        "-q:v",
        str(ART_EMBED_QUALITY),
        str(tmp_path),
    ]
    proc = run_cmd(cmd, capture_output=True, timeout=15)
    if proc.returncode == 0 and tmp_path.exists() and tmp_path.stat().st_size > 0:
        return tmp_path, True

    tmp_path.unlink(missing_ok=True)
    for candidate_name in ("cover.jpg", "cover.png", "folder.jpg", "folder.png", "front.jpg", "artwork.jpg"):
        candidate = path.parent / candidate_name
        if candidate.exists():
            return candidate, False
    return None, False


def extract_embedded_artwork(file_path: str | Path, track_id: str, mtime_ns: int) -> Path | None:
    """Extract embedded cover art to a compact Retina UI cache JPEG, or return custom/folder cover image."""
    path = Path(file_path)
    cache_path = get_artwork_cache_path(track_id, mtime_ns)
    # Fast hit path for formats that embed artwork natively (avoids Path.resolve() + mkdir on every request)
    ext = path.suffix.lower()
    if ext in {".mp3", ".m4a", ".mp4", ".flac"}:
        if cache_path.exists() and cache_path.stat().st_size > 0:
            return cache_path
    custom_art = get_custom_artwork_path(path)
    if custom_art.exists() and custom_art.stat().st_size > 0:
        return custom_art
    if cache_path.exists() and cache_path.stat().st_size > 0:
        return cache_path

    ART_CACHE_DIR.mkdir(parents=True, exist_ok=True)
    tmp_path = cache_path.with_name(f".{cache_path.stem}.{uuid.uuid4().hex[:6]}.tmp.jpg")
    cmd = [
        FFMPEG_BIN,
        "-y",
        "-v",
        "error",
        "-i",
        str(path),
        "-an",
        "-vframes",
        "1",
        "-vf",
        f"scale='min({ART_THUMB_MAX_PX},iw)':-2",
        "-q:v",
        str(ART_THUMB_QUALITY),
        str(tmp_path),
    ]
    proc = run_cmd(cmd, capture_output=True, timeout=15)
    if proc.returncode == 0 and tmp_path.exists() and tmp_path.stat().st_size > 0:
        atomic_replace(tmp_path, cache_path)
        return cache_path

    tmp_path.unlink(missing_ok=True)

    # Fallback: check for folder cover.jpg / folder.jpg / album.jpg
    for candidate_name in ("cover.jpg", "cover.png", "folder.jpg", "folder.png", "front.jpg", "artwork.jpg"):
        candidate = path.parent / candidate_name
        if candidate.exists():
            return candidate
    return None


def _download_image_bytes(url: str) -> bytes | None:
    ctx = get_shared_ssl_context()
    parsed = urllib.parse.urlparse(url)
    origin = f"{parsed.scheme}://{parsed.netloc}/" if parsed.scheme and parsed.netloc else ""
    headers = {
        "User-Agent": "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
        "Accept": "image/avif,image/webp,image/apng,image/*,*/*;q=0.8",
        "Connection": "close",
    }
    if origin:
        headers["Referer"] = origin
    req = urllib.request.Request(url, headers=headers)
    with urllib.request.urlopen(req, timeout=16, context=ctx) as resp:
        data = resp.read()
    return data if data and len(data) > 256 else None


def _prepare_artwork_file(
    artwork_url: str | None = None,
    artwork_base64: str | None = None,
    fallback_artwork_url: str | None = None,
    artwork_path: str | Path | None = None,
    max_size: int = ART_EMBED_MAX_PX,
    quality: int = ART_EMBED_QUALITY,
) -> Path | None:
    """Download, decode, or read local artwork and normalize to a crisp square-cropped JPEG."""
    raw_tmp = None
    owns_raw_tmp = False
    try:
        if artwork_path:
            local_p = Path(artwork_path)
            if not local_p.exists() or local_p.stat().st_size == 0:
                return None
            raw_tmp = local_p
            owns_raw_tmp = False
        elif artwork_base64:
            payload = artwork_base64.split(",", 1)[-1]
            data = base64.b64decode(payload)
            fd, raw_name = tempfile.mkstemp(suffix=".img")
            os.write(fd, data)
            os.close(fd)
            raw_tmp = Path(raw_name)
            owns_raw_tmp = True
        elif artwork_url and artwork_url.startswith(("http://", "https://")):
            data = None
            for candidate_url in [artwork_url, fallback_artwork_url]:
                if not candidate_url or not candidate_url.startswith(("http://", "https://")):
                    continue
                try:
                    data = _download_image_bytes(candidate_url)
                    if data:
                        break
                except Exception:
                    continue
            if not data:
                return None
            fd, raw_name = tempfile.mkstemp(suffix=".img")
            os.write(fd, data)
            os.close(fd)
            raw_tmp = Path(raw_name)
            owns_raw_tmp = True
        else:
            return None

        out_fd, out_name = tempfile.mkstemp(suffix=".jpg")
        os.close(out_fd)
        out_path = Path(out_name)

        # Center-crop to square (ideal for YouTube 16:9 thumbnails -> crisp album covers!) & cap at max_size
        crop_filter = f"crop='min(iw,ih)':'min(iw,ih)',scale='min({int(max_size)},iw)':-2"
        cmd = [
            FFMPEG_BIN,
            "-y",
            "-v",
            "error",
            "-i",
            str(raw_tmp),
            "-vf",
            crop_filter,
            "-q:v",
            str(int(quality)),
            str(out_path),
        ]
        proc = run_cmd(cmd, capture_output=True, timeout=20)
        if proc.returncode == 0 and out_path.exists() and out_path.stat().st_size > 0:
            return out_path
        out_path.unlink(missing_ok=True)
        return None
    except Exception:
        return None
    finally:
        if raw_tmp and owns_raw_tmp:
            raw_tmp.unlink(missing_ok=True)


def _encode_synchsafe(n: int) -> bytes:
    return bytes([(n >> 21) & 0x7F, (n >> 14) & 0x7F, (n >> 7) & 0x7F, n & 0x7F])


def _id3v23_text_frame(frame_id: str, text: str) -> bytes:
    val = str(text or "").strip()
    if not val:
        return b""
    # Encoding 0x01 = UTF-16 with BOM (universal Unicode support across Spotify, Finder, Apple Music, ffprobe)
    payload = b"\x01" + val.encode("utf-16")
    return frame_id.encode("ascii") + struct.pack(">I", len(payload)) + b"\x00\x00" + payload


def _id3v23_apic_frame(jpeg_bytes: bytes) -> bytes:
    if not jpeg_bytes:
        return b""
    # Encoding 0x00 (ISO-8859-1) + "image/jpeg\0" + picture type 0x03 (Front Cover) + empty description "\0"
    payload = b"\x00image/jpeg\x00\x03\x00" + jpeg_bytes
    return b"APIC" + struct.pack(">I", len(payload)) + b"\x00\x00" + payload


def _build_id3v23_tag(tags: dict[str, Any], jpeg_bytes: bytes | None = None) -> bytes:
    frames = bytearray()
    frames += _id3v23_text_frame("TIT2", tags.get("title") or "")
    frames += _id3v23_text_frame("TPE1", tags.get("artist") or "")
    frames += _id3v23_text_frame("TALB", tags.get("album") or "")
    frames += _id3v23_text_frame("TPE2", tags.get("album_artist") or "")
    frames += _id3v23_text_frame("TCON", tags.get("genre") or "")
    year_str = str(tags.get("year") or "").strip()
    if year_str:
        frames += _id3v23_text_frame("TYER", year_str[:4])
    tnum = tags.get("track_number")
    if tnum not in (None, "", 0, "0"):
        frames += _id3v23_text_frame("TRCK", str(tnum))
    dnum = tags.get("disc_number")
    if dnum not in (None, "", 0, "0"):
        frames += _id3v23_text_frame("TPOS", str(dnum))
    if jpeg_bytes:
        frames += _id3v23_apic_frame(jpeg_bytes)
    return b"ID3\x03\x00\x00" + _encode_synchsafe(len(frames)) + bytes(frames)


def _write_wav_id3v2_metadata(path: Path, tags: dict[str, Any], art_file: Path | None = None) -> bool:
    """Losslessly write standard RIFF 'id3 ' chunk (ID3v2.3 tags + APIC JPEG cover art) to a WAV file.

    Spotify, macOS Finder, Apple Music, and ffprobe all read ID3v2.3 APIC cover art natively
    from a WAV file's RIFF 'id3 ' chunk without touching a single PCM audio sample.
    """
    fsize = path.stat().st_size
    if fsize < 12 or fsize >= 0xFFFFFF00:
        return False
    with path.open("rb") as fh:
        hdr = fh.read(12)
    if hdr[:4] != b"RIFF" or hdr[8:12] != b"WAVE":
        return False

    # Merge new tags onto existing probed tags so partial tag updates (e.g. cover-only sync) preserve all fields
    cur = probe_audio_file(path)
    merged: dict[str, Any] = {
        "title": cur.get("title") or "",
        "artist": cur.get("artist") or "",
        "album": cur.get("album") or "",
        "album_artist": cur.get("album_artist") or "",
        "genre": cur.get("genre") or "",
        "year": cur.get("year") or "",
        "track_number": cur.get("track_number") or 0,
        "disc_number": cur.get("disc_number") or 0,
    }
    for k, v in (tags or {}).items():
        if k in merged and v is not None:
            merged[k] = v

    # Resolve JPEG cover bytes: new art_file first, otherwise preserve full-res existing cover art
    jpeg_bytes: bytes | None = None
    if art_file and art_file.exists() and art_file.stat().st_size > 0:
        jpeg_bytes = art_file.read_bytes()
    else:
        existing_art, should_unlink = extract_full_artwork_temp(path)
        try:
            if existing_art and existing_art.exists() and existing_art.stat().st_size > 0:
                jpeg_bytes = existing_art.read_bytes()
        finally:
            if existing_art and should_unlink:
                existing_art.unlink(missing_ok=True)

    id3_blob = _build_id3v23_tag(merged, jpeg_bytes=jpeg_bytes)
    id3_chunk = b"id3 " + struct.pack("<I", len(id3_blob)) + id3_blob + (b"\x00" if len(id3_blob) & 1 else b"")

    # Stream-copy all non-metadata RIFF chunks bit-for-bit, dropping stale 'id3 '/'ID3 ' and 'LIST'/'INFO'
    tmp_out = path.with_name(f".{path.stem}.lvtmp.wav")
    try:
        with path.open("rb") as src_f, tmp_out.open("wb") as dst_f:
            dst_f.write(b"RIFF\x00\x00\x00\x00WAVE")
            pos = 12
            while pos + 8 <= fsize:
                src_f.seek(pos)
                ch_hdr = src_f.read(8)
                if len(ch_hdr) < 8:
                    break
                cid, csize = struct.unpack("<4sI", ch_hdr)
                padded_size = csize + (csize & 1)
                next_pos = pos + 8 + padded_size
                if next_pos > fsize:
                    # Clamp truncated trailing chunk safely
                    csize = max(0, fsize - (pos + 8))
                    padded_size = csize
                    next_pos = fsize

                skip_chunk = False
                if cid in (b"id3 ", b"ID3 "):
                    skip_chunk = True
                elif cid == b"LIST" and csize >= 4:
                    list_type = src_f.read(4)
                    if list_type == b"INFO":
                        skip_chunk = True
                    else:
                        src_f.seek(pos + 8)

                if not skip_chunk:
                    dst_f.write(struct.pack("<4sI", cid, csize))
                    remaining = csize
                    while remaining > 0:
                        buf = src_f.read(min(1024 * 1024, remaining))
                        if not buf:
                            break
                        dst_f.write(buf)
                        remaining -= len(buf)
                    if csize & 1:
                        dst_f.write(b"\x00")
                pos = next_pos

            dst_f.write(id3_chunk)
            final_size = dst_f.tell()
            if final_size >= 0xFFFFFFFF:
                tmp_out.unlink(missing_ok=True)
                return False
            dst_f.seek(4)
            dst_f.write(struct.pack("<I", final_size - 8))

        atomic_replace(tmp_out, path)
        # Clean up any old Local Vault sidecar cover now that real APIC is embedded inside the WAV
        if jpeg_bytes:
            get_custom_artwork_path(path).unlink(missing_ok=True)
        return True
    except Exception:
        tmp_out.unlink(missing_ok=True)
        return False


def write_track_metadata(
    file_path: str | Path,
    tags: dict[str, Any],
    artwork_url: str | None = None,
    artwork_base64: str | None = None,
    fallback_artwork_url: str | None = None,
    artwork_path: str | Path | None = None,
) -> dict[str, Any]:
    """Losslessly update metadata tags and/or cover art via ffmpeg stream copy (or native RIFF ID3v2 for WAV)."""
    path = Path(file_path)
    if not path.exists():
        raise FileNotFoundError(f"File not found: {path}")

    ext = path.suffix.lower()
    art_file = _prepare_artwork_file(
        artwork_url=artwork_url,
        artwork_base64=artwork_base64,
        fallback_artwork_url=fallback_artwork_url,
        artwork_path=artwork_path,
    )
    tmp_out = path.with_name(f".{path.stem}.lvtmp{ext}")

    try:
        # Native RIFF 'id3 ' writer for WAV embeds real ID3v2.3 APIC cover art readable by Spotify & Finder!
        if ext == ".wav" and _write_wav_id3v2_metadata(path, tags=tags, art_file=art_file):
            return probe_audio_file(path)

        cmd = [FFMPEG_BIN, "-y", "-v", "error", "-i", str(path)]

        can_embed_art = ext in {".mp3", ".m4a", ".mp4", ".flac"}
        if art_file and can_embed_art:
            cmd += ["-i", str(art_file), "-map", "0:a", "-map", "1:v"]
            cmd += ["-c:a", "copy", "-c:v", "mjpeg", "-disposition:v:0", "attached_pic"]
            if ext == ".mp3":
                cmd += ["-id3v2_version", "3", "-metadata:s:v", "title=Album cover", "-metadata:s:v", "comment=Cover (front)"]
        else:
            cmd += ["-map", "0", "-c", "copy"]
            if ext == ".mp3":
                cmd += ["-id3v2_version", "3"]

        # Map standard tag fields
        tag_map = {
            "title": "title",
            "artist": "artist",
            "album": "album",
            "album_artist": "album_artist",
            "genre": "genre",
            "year": "date",
            "comment": "comment",
        }
        for key, ff_key in tag_map.items():
            if key in tags and tags[key] is not None:
                cmd += ["-metadata", f"{ff_key}={str(tags[key]).strip()}"]

        if "track_number" in tags and tags["track_number"] not in (None, "", 0, "0"):
            cmd += ["-metadata", f"track={tags['track_number']}"]
        if "disc_number" in tags and tags["disc_number"] not in (None, "", 0, "0"):
            cmd += ["-metadata", f"disc={tags['disc_number']}"]

        if ext in {".m4a", ".mp4"}:
            cmd += ["-movflags", "+faststart"]
        elif ext == ".wav":
            cmd += ["-write_id3v2", "1"]

        cmd.append(str(tmp_out))
        proc = run_cmd(cmd, capture_output=True, text=True, timeout=60)
        if proc.returncode != 0 or not tmp_out.exists():
            raise RuntimeError(f"Metadata update failed: {proc.stderr.strip()}")

        atomic_replace(tmp_out, path)

        # Persist custom square cover art for formats without embedded pic support (e.g. WAV/AIFF)
        custom_art = get_custom_artwork_path(path)
        if art_file and not can_embed_art:
            ART_CACHE_DIR.mkdir(parents=True, exist_ok=True)
            shutil.copy2(art_file, custom_art)
        elif art_file and can_embed_art and custom_art.exists():
            custom_art.unlink(missing_ok=True)

        return probe_audio_file(path)
    finally:
        tmp_out.unlink(missing_ok=True)
        if art_file:
            art_file.unlink(missing_ok=True)


def convert_audio_file(
    file_path: str | Path,
    target_format: str,
    keep_original: bool = True,
    *,
    output_dir: str | Path | None = None,
    target_stem: str | None = None,
    normalize_lufs: bool = False,
) -> Path:
    """Convert an existing local audio file to m4a, mp3, wav, or flac preserving tags & artwork.

    When `output_dir` is given, writes the converted file into that folder without overwriting
    an existing file (leaving archival originals untouched in their source folder). When
    `normalize_lufs` is True, applies EBU R128 loudness normalization (`-14 LUFS`, `-1.5 dBTP`).
    """
    src = Path(file_path)
    if not src.exists():
        raise FileNotFoundError(f"File not found: {src}")

    fmt = target_format.lower().lstrip(".")
    if fmt not in {"m4a", "mp3", "wav", "flac"}:
        raise ValueError(f"Unsupported target format: {target_format}")

    stem = (target_stem or src.stem).strip() or src.stem
    if output_dir is not None:
        out_dir = Path(output_dir).expanduser()
        out_dir.mkdir(parents=True, exist_ok=True)
        dst = out_dir / f"{stem}.{fmt}"
        if dst.exists() and dst.resolve() == src.resolve():
            return src
        if dst.exists():
            dst = _unique_dest_path(out_dir, f"{stem} ({fmt.upper()})", f".{fmt}")
        tmp_dst = out_dir / f".lvtmp.{uuid.uuid4().hex[:8]}.{fmt}"
    else:
        dst = src.with_suffix(f".{fmt}")
        if dst == src:
            return src
        if dst.exists():
            dst = src.with_name(f"{src.stem} ({fmt.upper()}).{fmt}")
        tmp_dst = dst

    # Probe whether src has attached artwork or a Local Vault custom cover (for WAV/AIFF)
    info = probe_audio_file(src)
    custom_art = get_custom_artwork_path(src)
    has_custom = custom_art.exists() and custom_art.stat().st_size > 0
    has_art = info.get("has_artwork", False)
    can_dst_art = fmt in {"m4a", "mp3", "flac"}

    cmd = [FFMPEG_BIN, "-y", "-v", "error", "-i", str(src)]
    if can_dst_art and has_custom:
        cmd += ["-i", str(custom_art), "-map", "0:a", "-map", "1:v", "-c:v", "mjpeg", "-disposition:v:0", "attached_pic"]
    elif can_dst_art and has_art:
        cmd += ["-map", "0:a", "-map", "0:v:0", "-c:v", "mjpeg", "-disposition:v:0", "attached_pic"]
    else:
        cmd += ["-map", "0:a", "-vn"]

    if normalize_lufs:
        src_sr = int(info.get("sample_rate") or 0) or 44100
        cmd += ["-af", "loudnorm=I=-14:TP=-1.5:LRA=11", "-ar", str(src_sr)]

    if fmt == "mp3":
        cmd += ["-c:a", "libmp3lame", "-b:a", "320k", "-id3v2_version", "3"]
    elif fmt == "m4a":
        cmd += ["-c:a", "aac", "-b:a", "256k", "-movflags", "+faststart"]
    elif fmt == "wav":
        tech = inspect_audio_technical(src) if normalize_lufs else {}
        wav_codec = "pcm_s24le" if int(tech.get("bit_depth") or 16) >= 24 else "pcm_s16le"
        cmd += ["-c:a", wav_codec]
    elif fmt == "flac":
        cmd += ["-c:a", "flac", "-compression_level", "5"]

    cmd += ["-map_metadata", "0", str(tmp_dst)]
    try:
        proc = run_cmd(cmd, capture_output=True, text=True, timeout=180)
        if proc.returncode != 0 or not tmp_dst.exists():
            tmp_dst.unlink(missing_ok=True)
            raise RuntimeError(f"Conversion failed: {proc.stderr.strip()}")
        if tmp_dst != dst:
            atomic_replace(tmp_dst, dst)
    except Exception:
        if tmp_dst != dst:
            tmp_dst.unlink(missing_ok=True)
        raise

    if not keep_original:
        src.unlink(missing_ok=True)

    return dst


def get_preview_audio_path(file_path: str | Path, track_id: str, mtime_ns: int = 0) -> Path:
    """Return a CEF HTML5 <audio>-playable path (fast ~1s WAV decode for M4A/AAC/AIFF/WMA)."""
    src = Path(file_path)
    if not src.exists():
        raise FileNotFoundError(f"Audio file missing on disk: {src}")
    if src.suffix.lower() in CEF_NATIVE_PREVIEW_EXTENSIONS:
        return src

    PREVIEW_CACHE_DIR.mkdir(parents=True, exist_ok=True)
    key = hashlib.sha1(f"{track_id}:{mtime_ns}:{src.stat().st_size}".encode("utf-8")).hexdigest()[:24]
    cached = PREVIEW_CACHE_DIR / f"{key}.wav"

    with _PREVIEW_LOCK_GUARD:
        if len(_PREVIEW_KEY_LOCKS) >= _MAX_PREVIEW_KEY_LOCKS:
            for k in list(_PREVIEW_KEY_LOCKS.keys()):
                if k != key and not _PREVIEW_KEY_LOCKS[k].locked():
                    _PREVIEW_KEY_LOCKS.pop(k, None)
                    if len(_PREVIEW_KEY_LOCKS) < _MAX_PREVIEW_KEY_LOCKS:
                        break
        key_lock = _PREVIEW_KEY_LOCKS.setdefault(key, threading.Lock())

    with key_lock:
        if cached.exists() and cached.stat().st_size > 0:
            try:
                os.utime(cached, None)
            except OSError:
                pass
            return cached

        tmp = PREVIEW_CACHE_DIR / f".{key}.{uuid.uuid4().hex[:6]}.tmp.wav"
        cmd = [
            FFMPEG_BIN,
            "-y",
            "-v",
            "error",
            "-i",
            str(src),
            "-map",
            "0:a:0",
            "-vn",
            "-c:a",
            "pcm_s16le",
            str(tmp),
        ]
        try:
            proc = run_cmd(cmd, capture_output=True, timeout=45)
            if proc.returncode != 0 or not tmp.exists() or tmp.stat().st_size == 0:
                tmp.unlink(missing_ok=True)
                return src
            atomic_replace(tmp, cached)
        except Exception:
            tmp.unlink(missing_ok=True)
            return src

        # Keep preview cache bounded to the most recently played files
        try:
            files = sorted(
                [p for p in PREVIEW_CACHE_DIR.iterdir() if p.is_file() and not p.name.startswith(".")],
                key=lambda p: p.stat().st_mtime,
                reverse=True,
            )
            for stale in files[MAX_PREVIEW_CACHE_FILES:]:
                stale.unlink(missing_ok=True)
        except OSError:
            pass
        return cached


# ---------------------------------------------------------------------------
# Local Audio File Drag-and-Drop Staging & Import
# ---------------------------------------------------------------------------

def _dir_tree_size_and_mtime(root: Path) -> tuple[int, float]:
    total = 0
    latest = 0.0
    try:
        latest = root.stat().st_mtime
    except OSError:
        return 0, 0.0
    for dirpath, _dirnames, filenames in os.walk(root):
        try:
            dm = os.stat(dirpath).st_mtime
            if dm > latest:
                latest = dm
        except OSError:
            pass
        for fname in filenames:
            try:
                st = os.stat(os.path.join(dirpath, fname))
                total += st.st_size
                if st.st_mtime > latest:
                    latest = st.st_mtime
            except OSError:
                continue
    return total, latest


def cleanup_stale_preview_cache(max_age_seconds: int = 3600) -> dict[str, int]:
    """Remove stray temp WAV files and stale/excess entries from preview-cache/ safely."""
    removed_files = 0
    reclaimed_bytes = 0
    if not PREVIEW_CACHE_DIR.exists():
        return {"removed_files": 0, "reclaimed_bytes": 0}
    cutoff = time.time() - max(0, int(max_age_seconds))
    kept: list[tuple[float, int, Path]] = []
    try:
        for entry in list(PREVIEW_CACHE_DIR.iterdir()):
            if not entry.is_file():
                continue
            try:
                st = entry.stat()
            except OSError:
                continue
            # Always clean up crashed/interrupted temporary decode files (e.g. .<hash>.<rand>.tmp.wav)
            is_temp = entry.name.startswith(".") or ".tmp." in entry.name
            if is_temp or max_age_seconds <= 0 or st.st_mtime < cutoff:
                try:
                    entry.unlink(missing_ok=True)
                    removed_files += 1
                    reclaimed_bytes += st.st_size
                except OSError:
                    pass
            else:
                kept.append((st.st_mtime, st.st_size, entry))
        if len(kept) > MAX_PREVIEW_CACHE_FILES:
            kept.sort(key=lambda item: item[0], reverse=True)
            for _mt, sz, stale in kept[MAX_PREVIEW_CACHE_FILES:]:
                try:
                    stale.unlink(missing_ok=True)
                    removed_files += 1
                    reclaimed_bytes += sz
                except OSError:
                    pass
    except OSError:
        pass
    return {"removed_files": removed_files, "reclaimed_bytes": reclaimed_bytes}


def cleanup_stale_staging(
    max_age_seconds: int = 3600,
    *,
    include_preview_cache: bool | None = None,
) -> dict[str, int]:
    """Remove abandoned upload staging folders older than max_age_seconds.

    Skips `preview-cache/` during TTL sweeps (managed separately by `cleanup_stale_preview_cache`)
    while still clearing everything on manual reset (`max_age_seconds <= 0`).
    """
    removed_batches = 0
    reclaimed_bytes = 0
    if not STAGING_DIR.exists():
        return {"removed_batches": 0, "reclaimed_bytes": 0}
    sweep_preview = (max_age_seconds <= 0) if include_preview_cache is None else bool(include_preview_cache)
    preview_name = PREVIEW_CACHE_DIR.name
    cutoff = time.time() - max(0, int(max_age_seconds))
    try:
        for child in list(STAGING_DIR.iterdir()):
            try:
                if child.name == preview_name and not sweep_preview:
                    continue
                if child.is_dir():
                    sz, latest_mtime = _dir_tree_size_and_mtime(child)
                    if max_age_seconds <= 0 or latest_mtime < cutoff:
                        shutil.rmtree(child, ignore_errors=True)
                        removed_batches += 1
                        reclaimed_bytes += sz
                elif child.is_file():
                    st = child.stat()
                    if max_age_seconds <= 0 or st.st_mtime < cutoff:
                        child.unlink(missing_ok=True)
                        reclaimed_bytes += st.st_size
            except OSError:
                continue
    except OSError:
        pass
    return {"removed_batches": removed_batches, "reclaimed_bytes": reclaimed_bytes}


def stage_uploaded_audio(
    raw_stream: Any,
    content_length: int,
    filename: str,
    batch_id: str | None = None,
    rel_path: str = "",
) -> dict[str, Any]:
    """Stream an uploaded local audio file into staging, probe its tags/quality, and extract art preview."""
    global _LAST_STAGING_CLEANUP_TS
    now_mono = time.monotonic()
    should_sweep = False
    with _STAGING_CLEANUP_LOCK:
        if batch_id is None or (now_mono - _LAST_STAGING_CLEANUP_TS) >= _STAGING_CLEANUP_MIN_INTERVAL:
            _LAST_STAGING_CLEANUP_TS = now_mono
            should_sweep = True
    if should_sweep:
        cleanup_stale_staging()

    if content_length <= 0:
        raise ValueError("Empty audio file")
    if content_length > MAX_IMPORT_FILE_BYTES:
        raise ValueError(f"File too large (max {MAX_IMPORT_FILE_BYTES // (1024 * 1024)} MB)")

    orig_name = Path(filename or "").name.strip()
    if not orig_name:
        raise ValueError("Missing filename")
    ext = Path(orig_name).suffix.lower()
    if ext not in AUDIO_EXTENSIONS:
        raise ValueError(f"Unsupported audio format '{ext or 'unknown'}'")

    if batch_id and _SAFE_STAGE_ID_RE.match(batch_id):
        bid = batch_id
    else:
        bid = uuid.uuid4().hex[:14]
    stage_id = uuid.uuid4().hex[:12]

    stage_dir = STAGING_DIR / bid / stage_id
    stage_dir.mkdir(parents=True, exist_ok=True)
    safe_name = f"{sanitize_filename(Path(orig_name).stem, max_len=140)}{ext}"
    saved_path = stage_dir / safe_name

    remaining = content_length
    try:
        with saved_path.open("wb") as fh:
            while remaining > 0:
                chunk = raw_stream.read(min(65536, remaining))
                if not chunk:
                    break
                fh.write(chunk)
                remaining -= len(chunk)
        if not saved_path.exists() or saved_path.stat().st_size == 0:
            raise ValueError("Uploaded file was empty")

        probed = probe_audio_file(saved_path)

        # Never let the internal staging directory ID leak in as a fallback album name
        if (probed.get("album") or "").strip() == stage_id:
            probed["album"] = "Unknown Album"

        # If dropped from a folder (e.g. "Yandhi/01 Track.wav") and album tag is empty, infer album from parent folder
        clean_rel = (rel_path or "").strip().replace("\\", "/").strip("/")
        if clean_rel and "/" in clean_rel:
            parts = [p for p in clean_rel.split("/") if p]
            if len(parts) >= 2:
                parent_name = parts[-2].strip()
                if re.match(r"^(?:disc|cd|disk)\s*\d+$", parent_name, re.IGNORECASE) and len(parts) >= 3:
                    parent_name = parts[-3].strip()
                cur_alb = (probed.get("album") or "").strip().lower()
                if parent_name and cur_alb in {"", "unknown album"}:
                    probed["album"] = parent_name

        # Extract embedded artwork preview directly inside the staging directory
        artwork_url = None
        if probed.get("has_artwork"):
            art_out = stage_dir / "art.jpg"
            cmd = [
                FFMPEG_BIN,
                "-y",
                "-v",
                "error",
                "-i",
                str(saved_path),
                "-an",
                "-vframes",
                "1",
                "-vf",
                f"scale='min({ART_THUMB_MAX_PX},iw)':-2",
                "-q:v",
                str(ART_THUMB_QUALITY),
                str(art_out),
            ]
            proc = run_cmd(cmd, capture_output=True, timeout=15)
            if proc.returncode == 0 and art_out.exists() and art_out.stat().st_size > 0:
                artwork_url = f"/api/import/artwork/{bid}/{stage_id}"
            else:
                art_out.unlink(missing_ok=True)

        meta = {
            "batch_id": bid,
            "stage_id": stage_id,
            "original_filename": orig_name,
            "rel_path": clean_rel,
            "saved_path": str(saved_path),
            "probed": probed,
            "artwork_url": artwork_url,
        }
        (stage_dir / "meta.json").write_text(json.dumps(meta, ensure_ascii=False), encoding="utf-8")

        return {
            "batch_id": bid,
            "stage_id": stage_id,
            "original_filename": orig_name,
            "rel_path": clean_rel,
            "artwork_url": artwork_url,
            **probed,
        }
    except Exception:
        shutil.rmtree(stage_dir, ignore_errors=True)
        raise


def get_staged_artwork(batch_id: str, stage_id: str) -> Path | None:
    if not (_SAFE_STAGE_ID_RE.match(batch_id or "") and _SAFE_STAGE_ID_RE.match(stage_id or "")):
        return None
    art_path = STAGING_DIR / batch_id / stage_id / "art.jpg"
    return art_path if art_path.exists() and art_path.stat().st_size > 0 else None


def load_staged_item(batch_id: str, stage_id: str) -> dict[str, Any] | None:
    if not (_SAFE_STAGE_ID_RE.match(batch_id or "") and _SAFE_STAGE_ID_RE.match(stage_id or "")):
        return None
    meta_path = STAGING_DIR / batch_id / stage_id / "meta.json"
    if not meta_path.exists():
        return None
    try:
        return json.loads(meta_path.read_text(encoding="utf-8"))
    except Exception:
        return None


def delete_staging_batch(batch_id: str) -> bool:
    if not _SAFE_STAGE_ID_RE.match(batch_id or ""):
        return False
    target = STAGING_DIR / batch_id
    if target.exists() and target.is_dir():
        shutil.rmtree(target, ignore_errors=True)
        return True
    return False


def _unique_dest_path(dest_dir: Path, stem: str, ext: str) -> Path:
    dest_dir.mkdir(parents=True, exist_ok=True)
    candidate = dest_dir / f"{stem}{ext}"
    counter = 2
    while candidate.exists():
        candidate = dest_dir / f"{stem} ({counter}){ext}"
        counter += 1
    return candidate


def import_staged_file(
    saved_path: Path,
    orig_probed: dict[str, Any],
    dest_dir: Path,
    format_choice: str = "keep_original",
    tags: dict[str, Any] | None = None,
    artwork_url: str | None = None,
    artwork_base64: str | None = None,
    fallback_artwork_url: str | None = None,
    artwork_path: str | Path | None = None,
) -> list[Path]:
    """Commit a staged audio file to dest_dir with optional conversion, tags, and cover artwork."""
    if not saved_path.exists():
        raise FileNotFoundError("Staged audio file no longer exists")

    tags = dict(tags or {})
    src_ext = saved_path.suffix.lower()
    fmt = (format_choice or "keep_original").strip().lower()
    if fmt not in {"keep_original", "m4a", "mp3", "keep_and_m4a"}:
        fmt = "keep_original"

    title_str = sanitize_filename(tags.get("title") or orig_probed.get("title") or saved_path.stem)
    tnum = tags.get("track_number")
    if tnum in (None, "", 0, "0"):
        tnum = orig_probed.get("track_number") or 0
    try:
        tnum_int = int(tnum or 0)
    except (TypeError, ValueError):
        tnum_int = 0
    base_stem = f"{tnum_int:02d} - {title_str}" if tnum_int > 0 else title_str

    # Check whether user changed any tag or supplied custom artwork
    tag_fields = ("title", "artist", "album", "album_artist", "year", "genre", "track_number", "disc_number")
    tags_changed = False
    for k in tag_fields:
        if k not in tags or tags[k] is None:
            continue
        new_val = str(tags[k]).strip()
        old_val = str(orig_probed.get(k) or "").strip()
        if k in ("track_number", "disc_number") and new_val in ("", "0") and old_val in ("", "0"):
            continue
        if new_val != old_val:
            tags_changed = True
            break
    has_new_art = bool((artwork_url or "").strip() or (artwork_base64 or "").strip() or artwork_path)
    needs_meta_write = tags_changed or has_new_art

    created: list[Path] = []

    if fmt in ("keep_original", "keep_and_m4a") or (fmt == "m4a" and src_ext in {".m4a", ".mp4"}) or (fmt == "mp3" and src_ext == ".mp3"):
        dst_orig = _unique_dest_path(dest_dir, base_stem, src_ext)
        shutil.copy2(str(saved_path), str(dst_orig))
        if needs_meta_write:
            write_track_metadata(
                dst_orig,
                tags=tags,
                artwork_url=artwork_url,
                artwork_base64=artwork_base64,
                fallback_artwork_url=fallback_artwork_url,
                artwork_path=artwork_path,
            )
        created.append(dst_orig)

        if fmt == "keep_and_m4a" and src_ext not in SPOTIFY_NATIVE_EXTENSIONS:
            m4a_path = convert_audio_file(dst_orig, "m4a", keep_original=True)
            created.append(m4a_path)
    else:
        # Convert directly to target Spotify-native format (m4a or mp3) without keeping source copy
        tmp_conv_src = saved_path
        converted = convert_audio_file(tmp_conv_src, fmt, keep_original=True)
        try:
            dst_conv = _unique_dest_path(dest_dir, base_stem, f".{fmt}")
            shutil.move(str(converted), str(dst_conv))
        finally:
            if converted.exists():
                converted.unlink(missing_ok=True)
        if needs_meta_write:
            write_track_metadata(
                dst_conv,
                tags=tags,
                artwork_url=artwork_url,
                artwork_base64=artwork_base64,
                fallback_artwork_url=fallback_artwork_url,
                artwork_path=artwork_path,
            )
        created.append(dst_conv)

    return created


# ---------------------------------------------------------------------------
# Threaded Download Manager
# ---------------------------------------------------------------------------

@dataclass
class DownloadJob:
    id: str
    url: str
    format_choice: str
    title: str
    artist: str
    album: str
    album_artist: str = ""
    year: str = ""
    genre: str = ""
    track_number: int = 0
    thumbnail: str = ""
    fallback_artwork_url: str = ""
    raw_title: str = ""
    auto_ai_tag: bool = False
    target_dir: str = ""
    organize_by_artist_album: bool = False
    embed_artwork: bool = True
    embed_metadata: bool = True
    normalize_lufs: bool = False
    chapters: list[dict[str, Any]] = field(default_factory=list)
    cookie_args: list[str] = field(default_factory=list, repr=False)
    status: str = "queued"  # queued, downloading, processing, tagging, completed, error, cancelled
    progress: float = 0.0
    speed: str = ""
    eta: str = ""
    message: str = "Queued"
    output_path: str = ""
    output_paths: list[str] = field(default_factory=list)
    detected_format: str = ""
    error: str = ""
    created_at: float = field(default_factory=time.time)
    completed_at: float | None = None
    _process: subprocess.Popen[Any] | None = field(default=None, repr=False)
    _cancelled: bool = field(default=False, repr=False)

    def to_dict(self) -> dict[str, Any]:
        return {
            "id": self.id,
            "url": self.url,
            "format_choice": self.format_choice,
            "title": self.title,
            "artist": self.artist,
            "album": self.album,
            "album_artist": self.album_artist,
            "year": self.year,
            "genre": self.genre,
            "track_number": self.track_number,
            "thumbnail": self.thumbnail,
            "chapter_count": len(self.chapters),
            "status": self.status,
            "progress": round(self.progress, 1),
            "speed": self.speed,
            "eta": self.eta,
            "message": self.message,
            "output_path": self.output_path,
            "output_paths": self.output_paths,
            "detected_format": self.detected_format,
            "error": self.error,
            "created_at": self.created_at,
            "completed_at": self.completed_at,
        }


class DownloadManager:
    """Background download queue with live progress and post-download tagging."""

    def __init__(
        self,
        on_complete: Callable[[str], None] | None = None,
        ai_tagger: Callable[[DownloadJob], dict[str, Any] | None] | None = None,
        max_workers: int = 2,
    ) -> None:
        self._jobs: dict[str, DownloadJob] = {}
        self._order: list[str] = []
        self._lock = threading.Lock()
        self._sem = threading.Semaphore(max_workers)
        self._on_complete = on_complete
        self._ai_tagger = ai_tagger

    def list_jobs(self) -> list[dict[str, Any]]:
        with self._lock:
            return [self._jobs[jid].to_dict() for jid in reversed(self._order) if jid in self._jobs]

    def _prune_finished_jobs_locked(self) -> None:
        active_statuses = {"queued", "downloading", "processing", "tagging"}
        finished_ids = [
            jid for jid in self._order if jid in self._jobs and self._jobs[jid].status not in active_statuses
        ]
        excess = len(finished_ids) - MAX_FINISHED_DOWNLOAD_JOBS
        if excess > 0:
            for jid in finished_ids[:excess]:
                self._jobs.pop(jid, None)
                try:
                    self._order.remove(jid)
                except ValueError:
                    pass

    def enqueue(self, payload: dict[str, Any], cfg: dict[str, Any]) -> DownloadJob:
        job_id = uuid.uuid4().hex[:10]
        target_dir = payload.get("target_dir") or cfg["download_dir"]
        raw_chapters = payload.get("chapters")
        clean_chapters: list[dict[str, Any]] = []
        if isinstance(raw_chapters, list):
            for idx, ch in enumerate(raw_chapters, start=1):
                if not isinstance(ch, dict):
                    continue
                try:
                    st_t = max(0.0, float(ch.get("start_time")))
                    en_t = float(ch.get("end_time"))
                except (TypeError, ValueError):
                    continue
                if en_t <= st_t:
                    continue
                ch_title = str(ch.get("title") or "").strip() or f"Track {idx}"
                try:
                    ch_num = int(ch.get("track_number") or idx)
                except (TypeError, ValueError):
                    ch_num = idx
                clean_chapters.append(
                    {
                        "title": ch_title,
                        "artist": str(ch.get("artist") or "").strip(),
                        "track_number": max(1, ch_num),
                        "start_time": round(st_t, 3),
                        "end_time": round(en_t, 3),
                    }
                )

        job = DownloadJob(
            id=job_id,
            url=payload["url"].strip(),
            format_choice=payload.get("format_choice") or cfg.get("default_format", "best_spotify"),
            title=(payload.get("title") or "Untitled").strip(),
            artist=(payload.get("artist") or "Unknown Artist").strip(),
            album=(payload.get("album") or "Singles").strip(),
            album_artist=(payload.get("album_artist") or payload.get("artist") or "Unknown Artist").strip(),
            year=str(payload.get("year") or "").strip(),
            genre=str(payload.get("genre") or "").strip(),
            track_number=int(payload.get("track_number") or 0),
            thumbnail=str(payload.get("thumbnail") or "").strip(),
            fallback_artwork_url=str(payload.get("fallback_artwork_url") or "").strip(),
            raw_title=str(payload.get("raw_title") or payload.get("title") or "").strip(),
            auto_ai_tag=bool(payload.get("auto_ai_tag", False)),
            target_dir=str(Path(target_dir).expanduser()),
            organize_by_artist_album=bool(payload.get("organize_by_artist_album", cfg.get("organize_by_artist_album", False))),
            embed_artwork=bool(payload.get("embed_artwork", cfg.get("embed_artwork", True))),
            embed_metadata=bool(payload.get("embed_metadata", cfg.get("embed_metadata", True))),
            normalize_lufs=bool(payload.get("normalize_lufs", cfg.get("normalize_lufs", False))),
            chapters=clean_chapters,
            cookie_args=build_yt_dlp_cookie_args(cfg),
        )
        with self._lock:
            self._jobs[job_id] = job
            self._order.append(job_id)
            self._prune_finished_jobs_locked()

        thread = threading.Thread(target=self._run_job, args=(job,), daemon=True)
        thread.start()
        return job

    def cancel(self, job_id: str) -> bool:
        with self._lock:
            job = self._jobs.get(job_id)
            if not job:
                return False
            job._cancelled = True
            proc = job._process
            if proc and proc.poll() is None:
                try:
                    proc.terminate()
                except OSError:
                    pass
            if job.status in {"queued", "downloading", "processing", "tagging"}:
                job.status = "cancelled"
                job.message = "Cancelled"
            return True

    def remove(self, job_id: str) -> bool:
        with self._lock:
            job = self._jobs.get(job_id)
            if not job:
                return False
            if job.status in {"queued", "downloading", "processing", "tagging"}:
                self.cancel(job_id)
            self._jobs.pop(job_id, None)
            if job_id in self._order:
                self._order.remove(job_id)
            return True

    def retry(self, job_id: str, cfg: dict[str, Any]) -> DownloadJob:
        with self._lock:
            old = self._jobs.get(job_id)
            if not old:
                raise FileNotFoundError("Download job not found")
            payload = {
                "url": old.url,
                "format_choice": old.format_choice,
                "title": old.title,
                "artist": old.artist,
                "album": old.album,
                "album_artist": old.album_artist,
                "year": old.year,
                "genre": old.genre,
                "track_number": old.track_number,
                "thumbnail": old.thumbnail,
                "fallback_artwork_url": old.fallback_artwork_url,
                "raw_title": old.raw_title,
                "auto_ai_tag": old.auto_ai_tag,
                "target_dir": old.target_dir or cfg["download_dir"],
                "organize_by_artist_album": old.organize_by_artist_album,
                "embed_artwork": old.embed_artwork,
                "embed_metadata": old.embed_metadata,
                "normalize_lufs": old.normalize_lufs,
                "chapters": list(old.chapters),
            }
            self._jobs.pop(job_id, None)
            if job_id in self._order:
                self._order.remove(job_id)
        return self.enqueue(payload, cfg)

    def _resolve_output_dir(self, job: DownloadJob) -> Path:
        base = Path(job.target_dir).expanduser()
        if job.organize_by_artist_album:
            artist_dir = sanitize_filename(job.album_artist or job.artist or "Unknown Artist")
            album_dir = sanitize_filename(job.album or "Singles")
            dest = base / artist_dir / album_dir
        else:
            dest = base
        dest.mkdir(parents=True, exist_ok=True)
        return dest

    def _build_filename_stem(self, job: DownloadJob) -> str:
        if job.organize_by_artist_album and job.track_number > 0:
            return sanitize_filename(f"{job.track_number:02d} - {job.title}")
        if job.artist and job.artist.lower() != "unknown artist":
            return sanitize_filename(f"{job.artist} - {job.title}")
        return sanitize_filename(job.title)

    def _run_job(self, job: DownloadJob) -> None:
        with self._sem:
            if job._cancelled:
                return

            tmp_dir = Path(tempfile.mkdtemp(prefix="lv_dl_"))
            try:
                job.status = "downloading"
                job.progress = 2.0

                cookie_args = list(job.cookie_args or [])
                target_url = job.url
                matched_meta = parse_match_uri(target_url)
                if matched_meta:
                    job.message = "Matching audio stream…"
                    match = find_audio_match(
                        matched_meta.get("title") or job.title,
                        matched_meta.get("artist") or job.artist,
                        duration=float(matched_meta.get("duration") or 0),
                        search_fn=lambda spec: _yt_dlp_search_entries(spec, cookie_args),
                    )
                    if not match or not match.get("url"):
                        raise RuntimeError(f"Could not find a matching stream for \"{job.artist} - {job.title}\"")
                    target_url = match["url"]
                    job.message = f"Matched via {match.get('provider') or 'YouTube'}…"
                else:
                    job.message = "Starting yt-dlp…"

                out_template = str(tmp_dir / "track.%(ext)s")
                base_cmd = [
                    YT_DLP_BIN,
                    "--newline",
                    "--no-playlist",
                    "--no-warnings",
                    "--retries",
                    "3",
                    "--fragment-retries",
                    "3",
                    "--retry-sleep",
                    "http:2",
                    *cookie_args,
                ]
                if FFMPEG_BIN and os.path.isabs(FFMPEG_BIN) and os.path.isfile(FFMPEG_BIN):
                    base_cmd.extend(["--ffmpeg-location", str(Path(FFMPEG_BIN).parent)])
                base_cmd.extend([
                    "--progress-template",
                    "LVPROG:%(progress._percent_str)s|%(progress._speed_str)s|%(progress._eta_str)s",
                    "-o",
                    out_template,
                ])

                fmt_choice = job.format_choice
                fmt_args: list[str]
                if fmt_choice == "best_spotify":
                    # Prefer high-quality native m4a/mp3 if available, otherwise transcode best audio to m4a
                    fmt_args = [
                        "-f",
                        "bestaudio[ext=m4a][abr>=192]/bestaudio[ext=mp3][abr>=256]/bestaudio/best",
                        "-x",
                        "--audio-format",
                        "m4a",
                        "--audio-quality",
                        "0",
                    ]
                elif fmt_choice == "best_raw":
                    fmt_args = ["-f", "bestaudio/best", "-x", "--audio-format", "best", "--audio-quality", "0"]
                elif fmt_choice == "mp3":
                    fmt_args = ["-f", "bestaudio/best", "-x", "--audio-format", "mp3", "--audio-quality", "320K"]
                elif fmt_choice == "m4a":
                    fmt_args = ["-f", "bestaudio[ext=m4a]/bestaudio/best", "-x", "--audio-format", "m4a", "--audio-quality", "0"]
                elif fmt_choice == "wav":
                    fmt_args = ["-f", "bestaudio/best", "-x", "--audio-format", "wav", "--audio-quality", "0"]
                elif fmt_choice == "flac":
                    fmt_args = ["-f", "bestaudio/best", "-x", "--audio-format", "flac", "--audio-quality", "0"]
                else:
                    fmt_args = ["-f", "bestaudio/best", "-x", "--audio-format", "m4a", "--audio-quality", "0"]

                def _build_attempts(dl_url: str) -> list[tuple[str, list[str]]]:
                    att: list[tuple[str, list[str]]] = [
                        ("Downloading…", [*base_cmd, *fmt_args, dl_url]),
                    ]
                    if is_youtube_url(dl_url):
                        # Automatic self-healing fallbacks if YouTube returns HTTP 403 / IPv6 CDN rejection / SABR format error
                        att.append(
                            (
                                "Retrying stream (IPv4 fallback)…",
                                [*base_cmd, "--force-ipv4", *fmt_args, dl_url],
                            )
                        )
                        fallback_fmt = list(fmt_args)
                        if "-f" in fallback_fmt:
                            fi = fallback_fmt.index("-f")
                            fallback_fmt[fi + 1] = "bestaudio/best"
                        if not cookie_args:
                            att.append(
                                (
                                    "Retrying with alternate YouTube client…",
                                    [
                                        *base_cmd,
                                        "--force-ipv4",
                                        "--extractor-args",
                                        "youtube:player_client=tv,web_safari,mweb",
                                        *fallback_fmt,
                                        dl_url,
                                    ],
                                )
                            )
                    return att

                def _execute_attempts(dl_url: str) -> tuple[bool, str]:
                    attempts = _build_attempts(dl_url)
                    err_text = "yt-dlp failed"
                    for att_idx, (att_msg, cmd) in enumerate(attempts):
                        if job._cancelled:
                            return False, "Cancelled"
                        if att_idx > 0:
                            # Clean any partial files before retrying
                            for p in tmp_dir.iterdir():
                                try:
                                    if p.is_file():
                                        p.unlink()
                                except OSError:
                                    pass
                            job.status = "downloading"
                            job.progress = 3.0
                            job.message = att_msg

                        proc = popen_cmd(
                            cmd,
                            stdout=subprocess.PIPE,
                            stderr=subprocess.STDOUT,
                        )
                        job._process = proc

                        last_lines: list[str] = []
                        assert proc.stdout is not None
                        for raw_bytes in proc.stdout:
                            if job._cancelled:
                                break
                            line = decode_process_bytes(raw_bytes).strip()
                            if not line:
                                continue
                            last_lines.append(line)
                            if len(last_lines) > 15:
                                last_lines.pop(0)

                            if line.startswith("LVPROG:"):
                                parts = line[7:].split("|")
                                if parts:
                                    pct_match = re.search(r"([\d.]+)", parts[0])
                                    if pct_match:
                                        # Scale download progress 2% -> 82%
                                        job.progress = min(82.0, 2.0 + float(pct_match.group(1)) * 0.8)
                                if len(parts) > 1:
                                    job.speed = parts[1].strip()
                                if len(parts) > 2:
                                    job.eta = parts[2].strip()
                                job.message = f"Downloading… {job.speed}".strip()
                            elif "[ExtractAudio]" in line or "[ffmpeg]" in line or "Converting" in line:
                                job.status = "processing"
                                job.progress = max(job.progress, 86.0)
                                job.message = "Converting & packaging audio…"

                        rc = proc.wait()
                        if job._cancelled:
                            return False, "Cancelled"
                        if rc == 0:
                            return True, ""

                        err_text = next((l for l in reversed(last_lines) if "ERROR" in l), last_lines[-1] if last_lines else "yt-dlp failed")
                        low_err = err_text.lower()
                        if _is_bot_check_error(err_text) or _is_browser_cookie_lock_error(err_text):
                            break
                        retryable = any(tok in low_err for tok in ("403", "forbidden", "requested format", "fragment", "timed out", "reset by peer", "eof"))
                        if not retryable:
                            break
                    return False, err_text

                succeeded, last_err = _execute_attempts(target_url)
                if job._cancelled:
                    job.status = "cancelled"
                    job.message = "Cancelled"
                    return

                # If a deferred catalog match failed on YouTube (e.g. bot-check without cookies), try ranked SoundCloud candidates
                if not succeeded and matched_meta and is_youtube_url(target_url):
                    job.message = "Retrying stream via SoundCloud…"
                    sc_matches = find_audio_matches(
                        matched_meta.get("title") or job.title,
                        matched_meta.get("artist") or job.artist,
                        duration=float(matched_meta.get("duration") or 0),
                        search_fn=lambda spec: _yt_dlp_search_entries(spec, cookie_args),
                        limit=3,
                        providers=("soundcloud",),
                    )
                    for sc_cand in sc_matches:
                        for p in tmp_dir.iterdir():
                            try:
                                if p.is_file():
                                    p.unlink()
                            except OSError:
                                pass
                        target_url = sc_cand["url"]
                        succeeded, last_err = _execute_attempts(target_url)
                        if job._cancelled:
                            job.status = "cancelled"
                            job.message = "Cancelled"
                            return
                        if succeeded:
                            break

                if not succeeded:
                    raise RuntimeError(friendly_yt_dlp_error(last_err, cookies_configured=bool(cookie_args)))

                # Locate downloaded audio file
                files = [p for p in tmp_dir.iterdir() if p.is_file() and not p.name.endswith((".part", ".ytdl", ".webp", ".jpg", ".png"))]
                if not files:
                    raise RuntimeError("Download completed but output audio file was not found")
                downloaded_file = max(files, key=lambda p: p.stat().st_size)

                # Optional post-download AI tagging (when user queued before frontend AI finished)
                if job.auto_ai_tag and self._ai_tagger:
                    job.status = "tagging"
                    job.progress = 88.0
                    job.message = "AI tagging metadata & artwork…"
                    try:
                        ai_meta = self._ai_tagger(job)
                        if isinstance(ai_meta, dict):
                            if ai_meta.get("title"):
                                job.title = str(ai_meta["title"]).strip()
                            if ai_meta.get("artist"):
                                job.artist = str(ai_meta["artist"]).strip()
                            if ai_meta.get("album"):
                                job.album = str(ai_meta["album"]).strip()
                            if ai_meta.get("album_artist"):
                                job.album_artist = str(ai_meta["album_artist"]).strip()
                            if ai_meta.get("year"):
                                job.year = str(ai_meta["year"]).strip()
                            if ai_meta.get("genre"):
                                job.genre = str(ai_meta["genre"]).strip()
                            if ai_meta.get("artwork_url"):
                                job.thumbnail = str(ai_meta["artwork_url"]).strip()
                                if ai_meta.get("fallback_artwork_url"):
                                    job.fallback_artwork_url = str(ai_meta["fallback_artwork_url"]).strip()
                    except Exception as ai_exc:
                        safe_log(f"[LocalVault] Post-download AI tag skipped: {ai_exc}")

                # Chapter auto-splitter mode: slice downloaded full audio into individual tagged album tracks
                if job.chapters:
                    dest_dir = self._resolve_output_dir(job)
                    ext = downloaded_file.suffix.lower() or ".m4a"
                    shared_art: Path | None = None
                    if job.embed_artwork and job.thumbnail:
                        try:
                            shared_art = _prepare_artwork_file(
                                artwork_url=job.thumbnail,
                                fallback_artwork_url=job.fallback_artwork_url or None,
                            )
                        except Exception:
                            shared_art = None

                    created_paths: list[Path] = []
                    total_ch = len(job.chapters)
                    try:
                        for idx, ch in enumerate(job.chapters, start=1):
                            if job._cancelled:
                                job.status = "cancelled"
                                job.message = f"Cancelled after splitting {len(created_paths)}/{total_ch} tracks"
                                return
                            ch_title = str(ch.get("title") or f"Track {idx}").strip()
                            ch_artist = str(ch.get("artist") or job.artist or "Unknown Artist").strip()
                            ch_num = int(ch.get("track_number") or idx)
                            job.status = "processing"
                            job.progress = 83.0 + (idx - 1) / max(1, total_ch) * 15.0
                            job.message = f"Splitting {idx}/{total_ch}: {ch_title}"

                            ch_stem = sanitize_filename(f"{ch_num:02d} - {ch_title}")
                            ch_dest = _unique_dest_path(dest_dir, ch_stem, ext)
                            ch_tags = {
                                "title": ch_title,
                                "artist": ch_artist,
                                "album": job.album or job.title or "Album",
                                "album_artist": job.album_artist or job.artist,
                                "year": job.year,
                                "genre": job.genre,
                                "track_number": ch_num,
                                "track": f"{ch_num}/{total_ch}",
                                "comment": f"Source: {target_url}",
                            }
                            split_cmd = build_chapter_split_command(
                                downloaded_file,
                                ch_dest,
                                ch["start_time"],
                                ch["end_time"],
                                tags=ch_tags if job.embed_metadata else None,
                                artwork_path=shared_art if job.embed_artwork else None,
                            )
                            proc_split = run_cmd(split_cmd, capture_output=True, timeout=180)
                            if proc_split.returncode != 0 or not ch_dest.exists() or ch_dest.stat().st_size == 0:
                                err_detail = decode_process_bytes(proc_split.stderr).strip()[-240:]
                                ch_dest.unlink(missing_ok=True)
                                raise RuntimeError(f"Failed splitting chapter \"{ch_title}\": {err_detail or 'ffmpeg error'}")

                            if job.normalize_lufs:
                                _normalize_audio_lufs_in_place(ch_dest)

                            # Native RIFF ID3v2+APIC embedding for WAV chapter tracks
                            if ext == ".wav" and (job.embed_metadata or (job.embed_artwork and shared_art)):
                                try:
                                    _write_wav_id3v2_metadata(
                                        ch_dest,
                                        tags=ch_tags if job.embed_metadata else {},
                                        art_file=shared_art if job.embed_artwork else None,
                                    )
                                except Exception:
                                    pass

                            created_paths.append(ch_dest)
                            if self._on_complete:
                                self._on_complete(str(ch_dest))
                    finally:
                        if shared_art and shared_art.exists():
                            shared_art.unlink(missing_ok=True)

                    if not created_paths:
                        raise RuntimeError("No chapter tracks were created")
                    first_info = probe_audio_file(created_paths[0])
                    job.output_path = str(created_paths[0])
                    job.output_paths = [str(p) for p in created_paths]
                    job.detected_format = (
                        f"{first_info['ext'].upper()} · {len(created_paths)} tracks"
                        if first_info.get("ext")
                        else f"{len(created_paths)} tracks"
                    )
                    job.progress = 100.0
                    job.status = "completed"
                    job.completed_at = time.time()
                    job.message = f"Split into {len(created_paths)} tracks in {dest_dir.name}"
                    return

                # Move into destination folder with clean filename
                dest_dir = self._resolve_output_dir(job)
                stem = self._build_filename_stem(job)
                ext = downloaded_file.suffix.lower()
                dest_path = dest_dir / f"{stem}{ext}"
                counter = 2
                while dest_path.exists():
                    dest_path = dest_dir / f"{stem} ({counter}){ext}"
                    counter += 1

                shutil.move(str(downloaded_file), str(dest_path))

                if job.normalize_lufs:
                    job.status = "processing"
                    job.progress = 89.0
                    job.message = "Normalizing loudness (-14 LUFS)…"
                    _normalize_audio_lufs_in_place(dest_path)

                # Write crisp tags + square-cropped artwork
                if job.embed_metadata or job.embed_artwork:
                    job.status = "tagging"
                    job.progress = 92.0
                    job.message = "Embedding artwork & tags…"
                    tags = {
                        "title": job.title,
                        "artist": job.artist,
                        "album": job.album,
                        "album_artist": job.album_artist or job.artist,
                        "year": job.year,
                        "genre": job.genre,
                        "track_number": job.track_number,
                        "comment": f"Source: {target_url}",
                    }
                    try:
                        write_track_metadata(
                            dest_path,
                            tags=tags if job.embed_metadata else {},
                            artwork_url=job.thumbnail if job.embed_artwork else None,
                            fallback_artwork_url=(job.fallback_artwork_url or None) if job.embed_artwork else None,
                        )
                    except Exception as tag_err:
                        # Non-fatal for formats with limited tagging (e.g., WAV artwork)
                        job.message = f"Saved (partial tag warning: {tag_err})"

                info = probe_audio_file(dest_path)
                job.output_path = str(dest_path)
                job.detected_format = f"{info['ext'].upper()} · {info['bitrate']} kbps" if info["bitrate"] else info["ext"].upper()
                job.progress = 100.0
                job.status = "completed"
                job.completed_at = time.time()
                job.message = f"Saved to {dest_path.parent.name}"

                if self._on_complete:
                    self._on_complete(str(dest_path))

            except Exception as exc:
                if not job._cancelled:
                    job.status = "error"
                    job.error = str(exc)
                    job.message = f"Error: {exc}"
            finally:
                shutil.rmtree(tmp_dir, ignore_errors=True)
                with self._lock:
                    self._prune_finished_jobs_locked()


class ConversionJob:
    """Async batch audio conversion job (e.g. FLAC album -> Spotify-ready M4A/MP3)."""

    def __init__(
        self,
        track_ids: list[str],
        target_format: str = "m4a",
        *,
        keep_original: bool = True,
        output_dir: str | None = None,
        use_spotify_ready_dir: bool = True,
        normalize_lufs: bool = False,
        label: str = "",
    ) -> None:
        self.id = uuid.uuid4().hex[:12]
        self.track_ids = [str(tid) for tid in track_ids if tid]
        self.target_format = (target_format or "m4a").lower().lstrip(".")
        self.keep_original = bool(keep_original)
        self.output_dir = output_dir
        self.use_spotify_ready_dir = bool(use_spotify_ready_dir)
        self.normalize_lufs = bool(normalize_lufs)
        self.label = label or f"Convert {len(self.track_ids)} track(s) to {self.target_format.upper()}"
        self.status = "queued"  # queued | converting | completed | error | cancelled
        self.total = len(self.track_ids)
        self.completed = 0
        self.failed = 0
        self.skipped = 0
        self.progress = 0.0
        self.current_title = ""
        self.message = "Queued…"
        self.results: list[dict[str, Any]] = []
        self.errors: list[dict[str, Any]] = []
        self.created_at = time.time()
        self.completed_at: float | None = None
        self._cancelled = False

    def to_dict(self) -> dict[str, Any]:
        return {
            "id": self.id,
            "label": self.label,
            "target_format": self.target_format,
            "keep_original": self.keep_original,
            "output_dir": self.output_dir,
            "normalize_lufs": self.normalize_lufs,
            "status": self.status,
            "total": self.total,
            "completed": self.completed,
            "failed": self.failed,
            "skipped": self.skipped,
            "progress": round(self.progress, 1),
            "current_title": self.current_title,
            "message": self.message,
            "results": self.results[-50:],
            "errors": self.errors[-25:],
            "created_at": self.created_at,
            "completed_at": self.completed_at,
        }


class ConversionManager:
    """Daemon-threaded asynchronous converter for albums and multi-track selections."""

    MAX_HISTORY = 25

    def __init__(
        self,
        convert_fn: Callable[..., dict[str, Any]],
        get_track_fn: Callable[[str], dict[str, Any] | None],
        max_workers: int = 1,
    ) -> None:
        self._convert_fn = convert_fn
        self._get_track_fn = get_track_fn
        self._lock = threading.Lock()
        self._jobs: dict[str, ConversionJob] = {}
        self._order: list[str] = []
        self._sem = threading.Semaphore(max(1, max_workers))

    def list_jobs(self) -> list[dict[str, Any]]:
        with self._lock:
            return [self._jobs[jid].to_dict() for jid in reversed(self._order) if jid in self._jobs]

    def get_job(self, job_id: str) -> dict[str, Any] | None:
        with self._lock:
            job = self._jobs.get(job_id)
            return job.to_dict() if job else None

    def _prune_finished_locked(self) -> None:
        finished = [
            jid
            for jid in self._order
            if jid in self._jobs and self._jobs[jid].status in {"completed", "error", "cancelled"}
        ]
        if len(finished) <= self.MAX_HISTORY:
            return
        for jid in finished[: len(finished) - self.MAX_HISTORY]:
            self._jobs.pop(jid, None)
            if jid in self._order:
                self._order.remove(jid)

    def enqueue(
        self,
        track_ids: list[str],
        target_format: str = "m4a",
        *,
        keep_original: bool = True,
        output_dir: str | None = None,
        use_spotify_ready_dir: bool = True,
        normalize_lufs: bool = False,
        label: str = "",
    ) -> ConversionJob:
        clean_ids = []
        seen: set[str] = set()
        for tid in track_ids or []:
            s = str(tid or "").strip()
            if s and s not in seen:
                seen.add(s)
                clean_ids.append(s)
        if not clean_ids:
            raise ValueError("At least one track_id is required")
        fmt = (target_format or "m4a").lower().lstrip(".")
        if fmt not in {"m4a", "mp3", "wav", "flac"}:
            raise ValueError(f"Unsupported target format: {target_format}")

        job = ConversionJob(
            clean_ids,
            fmt,
            keep_original=keep_original,
            output_dir=output_dir,
            use_spotify_ready_dir=use_spotify_ready_dir,
            normalize_lufs=normalize_lufs,
            label=label,
        )
        with self._lock:
            self._jobs[job.id] = job
            self._order.append(job.id)
            self._prune_finished_locked()
        threading.Thread(target=self._run_job, args=(job,), daemon=True).start()
        return job

    def cancel(self, job_id: str) -> bool:
        with self._lock:
            job = self._jobs.get(job_id)
            if not job:
                return False
            job._cancelled = True
            if job.status in {"queued", "converting"}:
                job.status = "cancelled"
                job.message = "Cancelled"
                job.completed_at = time.time()
            return True

    def remove(self, job_id: str) -> bool:
        with self._lock:
            job = self._jobs.get(job_id)
            if not job:
                return False
            job._cancelled = True
            self._jobs.pop(job_id, None)
            if job_id in self._order:
                self._order.remove(job_id)
            return True

    def _run_job(self, job: ConversionJob) -> None:
        with self._sem:
            if job._cancelled:
                return
            job.status = "converting"
            total = max(1, job.total)
            try:
                for idx, tid in enumerate(job.track_ids, start=1):
                    if job._cancelled:
                        job.status = "cancelled"
                        job.message = f"Cancelled after {job.completed}/{total}"
                        job.completed_at = time.time()
                        return
                    track = self._get_track_fn(tid)
                    title = (track or {}).get("title") or tid
                    job.current_title = title
                    job.message = f"Converting {idx}/{total}: {title}"
                    try:
                        if track and (track.get("ext") or "").lower() == job.target_format:
                            job.skipped += 1
                        else:
                            res = self._convert_fn(
                                tid,
                                job.target_format,
                                keep_original=job.keep_original,
                                output_dir=job.output_dir,
                                use_spotify_ready_dir=job.use_spotify_ready_dir,
                                normalize_lufs=job.normalize_lufs,
                            )
                            job.completed += 1
                            job.results.append(
                                {
                                    "source_id": tid,
                                    "id": res.get("id"),
                                    "path": res.get("path"),
                                    "title": res.get("title") or title,
                                }
                            )
                    except Exception as exc:
                        job.failed += 1
                        job.errors.append({"id": tid, "title": title, "error": str(exc)})
                    job.progress = (idx / total) * 100.0

                if job._cancelled:
                    job.status = "cancelled"
                    job.completed_at = time.time()
                    return

                if job.failed > 0 and job.completed == 0 and job.skipped == 0:
                    job.status = "error"
                    job.message = f"Failed to convert {job.failed} track(s)"
                else:
                    job.status = "completed"
                    parts = []
                    if job.completed:
                        parts.append(f"Converted {job.completed}")
                    if job.skipped:
                        parts.append(f"{job.skipped} already {job.target_format.upper()}")
                    if job.failed:
                        parts.append(f"{job.failed} failed")
                    job.message = " · ".join(parts) or "Done"
                job.progress = 100.0
                job.completed_at = time.time()
            finally:
                with self._lock:
                    self._prune_finished_locked()
