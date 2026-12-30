"""Synced lyrics (.lrc) sidecar management & LRCLIB lookup (pure Python stdlib)."""

from __future__ import annotations

import json
import re
import threading
import time
import urllib.parse
import urllib.request
from pathlib import Path
from typing import Any

from platform_utils import get_shared_ssl_context

_LRC_LINE_RE = re.compile(r"^\[\d{1,3}:\d{2}(?:[.:]\d{1,3})?\]")
_LRC_TS_TOKEN_RE = re.compile(r"\[(\d{1,3}):(\d{2})(?:[.:](\d{1,3}))?\]")
_LRC_ANY_TS_RE = re.compile(r"\[\d{1,3}:\d{2}(?:[.:]\d{1,3})?\]")
_LRC_META_TAG_RE = re.compile(r"^\[[a-z]{2,8}:[^\]]*\]$", re.IGNORECASE)
_TITLE_DECOR_RE = re.compile(
    r"\s*(?:\((?:feat\.?|ft\.?|featuring|with|explicit(?:\s+version)?|clean(?:\s+version)?|deluxe|remaster(?:ed)?|bonus\s+track)[^)]*\)|\[(?:v\d+|demo|og|explicit|clean|remaster(?:ed)?)[^\]]*\])",
    re.IGNORECASE,
)

# Negative cache for LRCLIB misses so playing an unreleased track doesn't re-hit LRCLIB every time
_MISS_LOCK = threading.Lock()
_LRCLIB_MISS_CACHE: dict[str, float] = {}
_MISS_TTL_SEC = 1800.0  # 30 min


def parse_lrc_lines(synced_text: str | None) -> list[dict[str, Any]]:
    """Parse LRC text into sorted `[{'time_ms': int, 'text': str}, ...]` entries."""
    if not synced_text:
        return []
    entries: list[dict[str, Any]] = []
    for raw_line in synced_text.splitlines():
        s = raw_line.strip()
        if not s or _LRC_META_TAG_RE.match(s):
            continue
        matches = list(_LRC_TS_TOKEN_RE.finditer(s))
        if not matches:
            continue
        lyric_text = _LRC_ANY_TS_RE.sub("", s).strip()
        for m in matches:
            mins = int(m.group(1))
            secs = int(m.group(2))
            frac = m.group(3) or "0"
            if len(frac) == 1:
                ms = int(frac) * 100
            elif len(frac) == 2:
                ms = int(frac) * 10
            else:
                ms = int(frac[:3])
            entries.append({"time_ms": (mins * 60 + secs) * 1000 + ms, "text": lyric_text})
    entries.sort(key=lambda x: x["time_ms"])
    return entries


def _clean_title_for_lyrics(title: str) -> str:
    cleaned = _TITLE_DECOR_RE.sub("", (title or "").strip()).strip(" -–—")
    return cleaned or (title or "").strip()


def _primary_artist_for_lyrics(artist: str) -> str:
    raw = (artist or "").strip()
    if not raw:
        return ""
    # Split collab strings like "Kanye West, Ant Clemons" -> "Kanye West" for cleaner LRCLIB matches
    if "," in raw and raw.lower() not in {"tyler, the creator", "earth, wind & fire"}:
        return raw.split(",", 1)[0].strip()
    return raw


def get_sidecar_lrc_path(audio_path: str | Path) -> Path:
    p = Path(audio_path)
    return p.with_suffix(".lrc")


def has_synced_timestamps(text: str | None) -> bool:
    if not text:
        return False
    return any(_LRC_LINE_RE.match(line.strip()) for line in text.splitlines() if line.strip())


def read_sidecar_lyrics(audio_path: str | Path) -> dict[str, Any]:
    """Read local sidecar `.lrc` file next to `audio_path`, if present."""
    lrc_path = get_sidecar_lrc_path(audio_path)
    if not lrc_path.is_file():
        return {
            "has_sidecar": False,
            "sidecar_path": str(lrc_path),
            "synced_lyrics": "",
            "plain_lyrics": "",
            "source": "none",
        }
    try:
        raw = lrc_path.read_text(encoding="utf-8-sig", errors="replace").strip()
    except OSError:
        raw = ""
    if not raw:
        return {
            "has_sidecar": True,
            "sidecar_path": str(lrc_path),
            "synced_lyrics": "",
            "plain_lyrics": "",
            "source": "sidecar",
        }
    if has_synced_timestamps(raw):
        plain_lines = []
        for ln in raw.splitlines():
            s = ln.strip()
            if _LRC_META_TAG_RE.match(s):
                continue
            plain_lines.append(_LRC_ANY_TS_RE.sub("", ln).strip())
        plain = "\n".join(plain_lines).strip()
        return {
            "has_sidecar": True,
            "sidecar_path": str(lrc_path),
            "synced_lyrics": raw,
            "plain_lyrics": plain,
            "source": "sidecar",
        }
    return {
        "has_sidecar": True,
        "sidecar_path": str(lrc_path),
        "synced_lyrics": "",
        "plain_lyrics": raw,
        "source": "sidecar",
    }


def save_sidecar_lyrics(audio_path: str | Path, lyrics_text: str, *, delete_if_empty: bool = False) -> dict[str, Any]:
    """Write (or remove) a sidecar `.lrc` file next to `audio_path`."""
    lrc_path = get_sidecar_lrc_path(audio_path)
    clean = (lyrics_text or "").replace("\r\n", "\n").strip()
    if not clean:
        if delete_if_empty and lrc_path.exists():
            lrc_path.unlink(missing_ok=True)
        return read_sidecar_lyrics(audio_path)
    lrc_path.write_text(clean + "\n", encoding="utf-8")
    return read_sidecar_lyrics(audio_path)


def _http_get_json(url: str, timeout: float = 8.0) -> Any:
    req = urllib.request.Request(
        url,
        headers={
            "User-Agent": "SpotiVault/1.0 (https://github.com/rvyyv-n/spotivault)",
            "Accept": "application/json",
        },
    )
    with urllib.request.urlopen(req, timeout=timeout, context=get_shared_ssl_context()) as resp:
        return json.loads(resp.read().decode("utf-8", errors="replace"))


def fetch_lrclib_lyrics(
    title: str,
    artist: str,
    album: str = "",
    duration: float = 0.0,
) -> dict[str, Any]:
    """Fetch synced/plain lyrics from LRCLIB (free, no API key, stdlib HTTP)."""
    clean_title = (title or "").strip()
    clean_artist = (artist or "").strip()
    if not clean_title:
        return {"found": False, "synced_lyrics": "", "plain_lyrics": "", "source": "lrclib"}

    # 1. Try exact match endpoint first
    params: dict[str, str] = {"track_name": clean_title}
    if clean_artist and clean_artist.lower() != "unknown artist":
        params["artist_name"] = clean_artist
    if album and album.strip().lower() not in {"", "unknown album", "single", "singles"}:
        params["album_name"] = album.strip()
    if duration and duration > 0:
        params["duration"] = str(int(round(duration)))

    try:
        data = _http_get_json("https://lrclib.net/api/get?" + urllib.parse.urlencode(params))
        if isinstance(data, dict) and (data.get("syncedLyrics") or data.get("plainLyrics")):
            return {
                "found": True,
                "synced_lyrics": (data.get("syncedLyrics") or "").strip(),
                "plain_lyrics": (data.get("plainLyrics") or "").strip(),
                "instrumental": bool(data.get("instrumental")),
                "matched_title": data.get("trackName") or clean_title,
                "matched_artist": data.get("artistName") or clean_artist,
                "source": "lrclib",
            }
    except Exception:
        pass

    # 2. Fallback to fuzzy search endpoint (tries cleaned title + primary artist as well)
    primary_art = _primary_artist_for_lyrics(clean_artist)
    stripped_title = _clean_title_for_lyrics(clean_title)
    queries: list[str] = []
    for a_cand, t_cand in (
        (clean_artist, clean_title),
        (primary_art, stripped_title),
        (primary_art, clean_title),
    ):
        parts = [p for p in (a_cand if a_cand.lower() != "unknown artist" else "", t_cand) if p]
        q = " ".join(parts).strip()
        if q and q not in queries:
            queries.append(q)

    for q in queries:
        try:
            items = _http_get_json("https://lrclib.net/api/search?" + urllib.parse.urlencode({"q": q}))
            if not isinstance(items, list) or not items:
                continue
            # Filter out obvious duration mismatches (>15s off when duration is known) & prefer synced lyrics
            cands = []
            for x in items:
                if not isinstance(x, dict) or not (x.get("syncedLyrics") or x.get("plainLyrics")):
                    continue
                d = float(x.get("duration") or 0)
                if duration > 0 and d > 0 and abs(d - duration) > 15.0:
                    continue
                cands.append(x)

            def _score(it: dict[str, Any]) -> tuple[int, float]:
                has_sync = 1 if (it.get("syncedLyrics") or "").strip() else 0
                d = float(it.get("duration") or 0)
                dur_diff = abs(d - duration) if (duration > 0 and d > 0) else 5.0
                return (has_sync, -dur_diff)

            best = max(cands, key=_score, default=None)
            if best:
                return {
                    "found": True,
                    "synced_lyrics": (best.get("syncedLyrics") or "").strip(),
                    "plain_lyrics": (best.get("plainLyrics") or "").strip(),
                    "instrumental": bool(best.get("instrumental")),
                    "matched_title": best.get("trackName") or clean_title,
                    "matched_artist": best.get("artistName") or clean_artist,
                    "source": "lrclib",
                }
        except Exception:
            continue

    return {"found": False, "synced_lyrics": "", "plain_lyrics": "", "source": "lrclib"}


def enrich_lyrics_payload(info: dict[str, Any]) -> dict[str, Any]:
    """Attach parsed `lines` and `synced` flag to a lyrics response dict."""
    synced_txt = (info.get("synced_lyrics") or "").strip()
    plain_txt = (info.get("plain_lyrics") or "").strip()
    parsed = parse_lrc_lines(synced_txt) if synced_txt else []
    if parsed:
        return {**info, "synced": True, "lines": parsed}
    if plain_txt:
        plain_lines = [{"time_ms": None, "text": ln.strip()} for ln in plain_txt.splitlines()]
        return {**info, "synced": False, "lines": plain_lines}
    return {**info, "synced": False, "lines": []}


def get_or_fetch_track_lyrics(
    track: dict[str, Any],
    *,
    auto_fetch: bool = False,
    save_fetched: bool = True,
    force_refetch: bool = False,
) -> dict[str, Any]:
    """Return local sidecar `.lrc` lyrics, optionally auto-fetching from LRCLIB and saving sidecar."""
    audio_path = track.get("path") or ""
    if audio_path and not force_refetch:
        sidecar = read_sidecar_lyrics(audio_path)
        if sidecar.get("synced_lyrics") or sidecar.get("plain_lyrics"):
            return enrich_lyrics_payload(sidecar)
    else:
        sidecar = read_sidecar_lyrics(audio_path) if audio_path else {
            "has_sidecar": False,
            "sidecar_path": "",
            "synced_lyrics": "",
            "plain_lyrics": "",
            "source": "none",
        }

    if not auto_fetch:
        return enrich_lyrics_payload(sidecar)

    title = str(track.get("title") or "")
    artist = str(track.get("artist") or "")
    album = str(track.get("album") or "")
    duration = float(track.get("duration") or 0)
    miss_key = f"{artist.lower()}::{title.lower()}::{int(round(duration))}"
    now = time.monotonic()
    if not force_refetch:
        with _MISS_LOCK:
            miss_ts = _LRCLIB_MISS_CACHE.get(miss_key, 0.0)
            if miss_ts and (now - miss_ts) < _MISS_TTL_SEC:
                return enrich_lyrics_payload(sidecar)

    fetched = fetch_lrclib_lyrics(title=title, artist=artist, album=album, duration=duration)
    if fetched.get("found"):
        with _MISS_LOCK:
            _LRCLIB_MISS_CACHE.pop(miss_key, None)
        text_to_save = fetched.get("synced_lyrics") or fetched.get("plain_lyrics") or ""
        if save_fetched and audio_path and text_to_save and Path(audio_path).is_file():
            try:
                saved = save_sidecar_lyrics(audio_path, text_to_save)
                saved["source"] = "lrclib"
                return enrich_lyrics_payload(saved)
            except OSError:
                pass
        return enrich_lyrics_payload({**sidecar, **fetched})

    with _MISS_LOCK:
        _LRCLIB_MISS_CACHE[miss_key] = now
    return enrich_lyrics_payload(sidecar)
