"""Synced lyrics (.lrc) sidecar management & LRCLIB lookup (pure Python stdlib)."""

from __future__ import annotations

import concurrent.futures
import json
import re
import threading
import time
import urllib.parse
import urllib.request
import uuid
from pathlib import Path
from typing import Any, Callable

from platform_utils import get_shared_ssl_context

_LRC_LINE_RE = re.compile(r"^\[\d{1,3}:\d{2}(?:[.:]\d{1,3})?\]")
_LRC_TS_TOKEN_RE = re.compile(r"\[(\d{1,3}):(\d{2})(?:[.:](\d{1,3}))?\]")
_LRC_ANY_TS_RE = re.compile(r"\[\d{1,3}:\d{2}(?:[.:]\d{1,3})?\]")
_LRC_META_TAG_RE = re.compile(r"^\[[a-z]{2,8}:[^\]]*\]$", re.IGNORECASE)
_TITLE_DECOR_RE = re.compile(
    r"\s*(?:\((?:feat\.?|ft\.?|featuring|with|explicit(?:\s+version)?|clean(?:\s+version)?|deluxe|remaster(?:ed)?|bonus\s+track|og|demo|leak|unreleased|v\d+)[^)]*\)|\[(?:v\d+|demo|og|leak|unreleased|explicit|clean|remaster(?:ed)?)[^\]]*\])",
    re.IGNORECASE,
)
_NON_ALNUM_RE = re.compile(r"[^a-z0-9]+")

# Common artist aliases used on community LRC / leak uploads
_ARTIST_ALIASES: dict[str, tuple[str, ...]] = {
    "kanye west": ("Ye", "¥$", "Kanye", "Yeezy"),
    "ye": ("Kanye West", "¥$"),
    "tyler the creator": ("Tyler, The Creator",),
    "the weeknd": ("Weeknd",),
    "childish gambino": ("Donald Glover",),
    "donald glover": ("Childish Gambino",),
    "mf doom": ("DOOM",),
    "travis scott": ("Travi$ Scott",),
    "j cole": ("J. Cole",),
    "playboi carti": ("Carti",),
    "a$ap rocky": ("ASAP Rocky",),
    "asap rocky": ("A$AP Rocky",),
    "joey bada$$": ("Joey Badass",),
    "ty dolla $ign": ("Ty Dolla Sign",),
    "ke$ha": ("Kesha",),
}

# Negative cache for misses & in-flight deduplication so pre-warm + UI open never double-fetch
_MISS_LOCK = threading.Lock()
_LRCLIB_MISS_CACHE: dict[str, float] = {}
_MISS_TTL_SEC = 1800.0  # 30 min
_INFLIGHT_LOCK = threading.Lock()
_INFLIGHT_EVENTS: dict[str, threading.Event] = {}
_INFLIGHT_RESULTS: dict[str, dict[str, Any]] = {}


def _norm_key(s: str) -> str:
    return _NON_ALNUM_RE.sub("", (s or "").lower().replace("$", "s"))


def _artist_aliases(artist: str) -> list[str]:
    """Return primary artist plus well-known community aliases (deduplicated)."""
    primary = _primary_artist_for_lyrics(artist)
    out: list[str] = []
    if primary and primary.lower() != "unknown artist":
        out.append(primary)
        low = primary.lower().strip()
        norm_space = re.sub(r"[^a-z0-9$]+", " ", low).strip()
        for key in (low, norm_space):
            for alias in _ARTIST_ALIASES.get(key, ()):
                if alias not in out:
                    out.append(alias)
        if "$" in primary:
            s_var = primary.replace("$", "S")
            if s_var not in out:
                out.append(s_var)
    return out


def _artists_overlap(expected_artist: str, cand_artist: str) -> bool:
    """True if candidate artist matches expected artist, an alias, or a collaborator."""
    if not expected_artist or expected_artist.lower() == "unknown artist":
        return True
    cand_norm = _norm_key(cand_artist)
    if not cand_norm:
        return False
    # Build set of acceptable artist keys (primary + aliases + explicit collaborators)
    acceptable: set[str] = set()
    for a in _artist_aliases(expected_artist):
        k = _norm_key(a)
        if k:
            acceptable.add(k)
    for part in re.split(r"\s*(?:,|&|\bfeat\.?\b|\bft\.?\b|\bx\b)\s*", expected_artist, flags=re.IGNORECASE):
        k = _norm_key(part)
        if len(k) >= 3:
            acceptable.add(k)
    # Match against whole candidate or split candidate collaborators
    cand_parts = {cand_norm}
    for part in re.split(r"\s*(?:,|&|\bfeat\.?\b|\bft\.?\b|\bx\b)\s*", cand_artist, flags=re.IGNORECASE):
        k = _norm_key(part)
        if k:
            cand_parts.add(k)
    for ak in acceptable:
        if ak in cand_parts:
            return True
        if len(ak) >= 4 and any(ak in cp or cp in ak for cp in cand_parts if len(cp) >= 4):
            return True
    return False


def _titles_match(expected_title: str, cand_title: str) -> bool:
    ek = _norm_key(_clean_title_for_lyrics(expected_title))
    ck = _norm_key(_clean_title_for_lyrics(cand_title))
    if not ek or not ck:
        return False
    if ek == ck:
        return True
    return len(ek) >= 5 and len(ck) >= 5 and (ek in ck or ck in ek)


def format_lrc_timestamp(time_ms: int | float) -> str:
    """Format milliseconds into canonical LRC `[MM:SS.cc]`, clamped at `00:00.00`."""
    clamped = max(0, int(round(time_ms)))
    total_cs = (clamped + 5) // 10  # round to nearest centisecond
    cs = total_cs % 100
    total_secs = total_cs // 100
    secs = total_secs % 60
    mins = total_secs // 60
    return f"[{mins:02d}:{secs:02d}.{cs:02d}]"


def shift_lrc_timestamps(lrc_text: str | None, offset_ms: int | float) -> str:
    """Shift every LRC timestamp token by `offset_ms`, clamping at `00:00.00`.

    Preserves non-offset metadata tags, multi-timestamp lines, blank lines, and lyric text verbatim.
    """
    if not lrc_text:
        return ""
    delta = int(round(offset_ms))
    out_lines: list[str] = []

    def _replace_token(match: re.Match[str]) -> str:
        mins = int(match.group(1))
        secs = int(match.group(2))
        frac = match.group(3) or "0"
        if len(frac) == 1:
            ms = int(frac) * 100
        elif len(frac) == 2:
            ms = int(frac) * 10
        else:
            ms = int(frac[:3])
        orig_ms = (mins * 60 + secs) * 1000 + ms
        return format_lrc_timestamp(max(0, orig_ms + delta))

    for raw_line in lrc_text.splitlines():
        stripped = raw_line.strip()
        # Drop any embedded [offset:...] header when baking an explicit shift so players don't double-apply
        if stripped.lower().startswith("[offset:") and stripped.endswith("]"):
            continue
        if _LRC_TS_TOKEN_RE.search(raw_line):
            out_lines.append(_LRC_TS_TOKEN_RE.sub(_replace_token, raw_line))
        else:
            out_lines.append(raw_line)
    return "\n".join(out_lines)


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


def _http_get_json(
    url: str,
    timeout: float = 8.0,
    headers: dict[str, str] | None = None,
    data: bytes | None = None,
) -> Any:
    hdrs = {
        "User-Agent": "SpotiVault/1.0 (https://github.com/rvyyv-n/spotivault)",
        "Accept": "application/json",
        **(headers or {}),
    }
    req = urllib.request.Request(url, data=data, headers=hdrs)
    with urllib.request.urlopen(req, timeout=timeout, context=get_shared_ssl_context()) as resp:
        return json.loads(resp.read().decode("utf-8", errors="replace"))


def _pick_best_lrclib(
    items: list[Any],
    clean_title: str,
    clean_artist: str,
    duration: float,
    *,
    require_artist_match: bool = False,
    max_dur_diff: float = 15.0,
) -> dict[str, Any] | None:
    cands: list[dict[str, Any]] = []
    for x in items:
        if not isinstance(x, dict) or not (x.get("syncedLyrics") or x.get("plainLyrics")):
            continue
        if require_artist_match:
            if not _artists_overlap(clean_artist, str(x.get("artistName") or "")):
                continue
            if not _titles_match(clean_title, str(x.get("trackName") or "")):
                continue
        d = float(x.get("duration") or 0)
        if duration > 0 and d > 0 and abs(d - duration) > max_dur_diff:
            continue
        cands.append(x)

    def _score(it: dict[str, Any]) -> tuple[int, int, int, float]:
        has_sync = 1 if (it.get("syncedLyrics") or "").strip() else 0
        art_ok = 1 if _artists_overlap(clean_artist, str(it.get("artistName") or "")) else 0
        title_ok = 1 if _titles_match(clean_title, str(it.get("trackName") or "")) else 0
        d = float(it.get("duration") or 0)
        dur_diff = abs(d - duration) if (duration > 0 and d > 0) else 5.0
        return (has_sync, art_ok, title_ok, -dur_diff)

    return max(cands, key=_score, default=None)


def fetch_lrclib_lyrics(
    title: str,
    artist: str,
    album: str = "",
    duration: float = 0.0,
) -> dict[str, Any]:
    """Fetch synced/plain lyrics from LRCLIB (free, no API key, stdlib HTTP).

    Tries exact `/api/get` first (~250ms fast path), then fans out alias/fuzzy queries
    in parallel so alternate leak/edit tags resolve rapidly.
    """
    clean_title = (title or "").strip()
    clean_artist = (artist or "").strip()
    if not clean_title:
        return {"found": False, "synced_lyrics": "", "plain_lyrics": "", "source": "lrclib"}

    # 1. Fast path: exact match endpoint
    params: dict[str, str] = {"track_name": clean_title}
    if clean_artist and clean_artist.lower() != "unknown artist":
        params["artist_name"] = clean_artist
    if album and album.strip().lower() not in {"", "unknown album", "single", "singles"}:
        params["album_name"] = album.strip()
    if duration and duration > 0:
        params["duration"] = str(int(round(duration)))

    exact_plain: dict[str, Any] | None = None
    try:
        data = _http_get_json("https://lrclib.net/api/get?" + urllib.parse.urlencode(params), timeout=4.0)
        if isinstance(data, dict) and (data.get("syncedLyrics") or data.get("plainLyrics")):
            hit = {
                "found": True,
                "synced_lyrics": (data.get("syncedLyrics") or "").strip(),
                "plain_lyrics": (data.get("plainLyrics") or "").strip(),
                "instrumental": bool(data.get("instrumental")),
                "matched_title": data.get("trackName") or clean_title,
                "matched_artist": data.get("artistName") or clean_artist,
                "source": "lrclib",
            }
            if hit["synced_lyrics"]:
                return hit
            exact_plain = hit
    except Exception:
        pass

    # 2. Build deduplicated search queries (primary + cleaned title + aliases + structured track_name)
    primary_art = _primary_artist_for_lyrics(clean_artist)
    stripped_title = _clean_title_for_lyrics(clean_title)
    aliases = _artist_aliases(clean_artist)

    query_specs: list[tuple[dict[str, str], bool]] = []
    seen_q: set[str] = set()

    def _add_q(qs: dict[str, str], strict_artist: bool) -> None:
        key = urllib.parse.urlencode(sorted(qs.items()))
        if key not in seen_q:
            seen_q.add(key)
            query_specs.append((qs, strict_artist))

    for a_cand, t_cand in (
        (primary_art, stripped_title),
        (clean_artist, clean_title),
    ):
        parts = [p for p in (a_cand if a_cand.lower() != "unknown artist" else "", t_cand) if p]
        q = " ".join(parts).strip()
        if q:
            _add_q({"q": q}, False)

    for alias in aliases[1:3]:
        _add_q({"q": f"{alias} {stripped_title}".strip()}, True)

    if stripped_title:
        _add_q({"track_name": stripped_title}, True)

    def _run_search(spec: tuple[dict[str, str], bool]) -> tuple[list[dict[str, Any]], bool]:
        qs, strict_artist = spec
        try:
            items = _http_get_json("https://lrclib.net/api/search?" + urllib.parse.urlencode(qs), timeout=4.2)
            if isinstance(items, list):
                return ([x for x in items if isinstance(x, dict)], strict_artist)
        except Exception:
            pass
        return ([], strict_artist)

    results_by_spec: list[tuple[list[dict[str, Any]], bool]] = []
    if len(query_specs) <= 1:
        for spec in query_specs:
            results_by_spec.append(_run_search(spec))
    else:
        with concurrent.futures.ThreadPoolExecutor(max_workers=min(5, len(query_specs))) as pool:
            futs = [pool.submit(_run_search, spec) for spec in query_specs]
            for fut in futs:
                try:
                    results_by_spec.append(fut.result(timeout=5.0))
                except Exception:
                    pass

    relaxed_pool: list[dict[str, Any]] = []
    best_overall: dict[str, Any] | None = None
    for items, strict_artist in results_by_spec:
        if not items:
            continue
        best = _pick_best_lrclib(
            items,
            clean_title,
            clean_artist,
            duration,
            require_artist_match=strict_artist,
            max_dur_diff=15.0,
        )
        if best:
            if (best.get("syncedLyrics") or "").strip():
                return {
                    "found": True,
                    "synced_lyrics": (best.get("syncedLyrics") or "").strip(),
                    "plain_lyrics": (best.get("plainLyrics") or "").strip(),
                    "instrumental": bool(best.get("instrumental")),
                    "matched_title": best.get("trackName") or clean_title,
                    "matched_artist": best.get("artistName") or clean_artist,
                    "source": "lrclib",
                }
            if best_overall is None:
                best_overall = best
        for it in items:
            if it.get("syncedLyrics") or it.get("plainLyrics"):
                relaxed_pool.append(it)

    if relaxed_pool:
        best_relaxed = _pick_best_lrclib(
            relaxed_pool,
            clean_title,
            clean_artist,
            duration,
            require_artist_match=True,
            max_dur_diff=45.0,
        )
        if best_relaxed and (best_relaxed.get("syncedLyrics") or "").strip():
            return {
                "found": True,
                "synced_lyrics": (best_relaxed.get("syncedLyrics") or "").strip(),
                "plain_lyrics": (best_relaxed.get("plainLyrics") or "").strip(),
                "instrumental": bool(best_relaxed.get("instrumental")),
                "matched_title": best_relaxed.get("trackName") or clean_title,
                "matched_artist": best_relaxed.get("artistName") or clean_artist,
                "source": "lrclib",
            }
        if best_overall is None and best_relaxed:
            best_overall = best_relaxed

    if best_overall:
        return {
            "found": True,
            "synced_lyrics": (best_overall.get("syncedLyrics") or "").strip(),
            "plain_lyrics": (best_overall.get("plainLyrics") or "").strip(),
            "instrumental": bool(best_overall.get("instrumental")),
            "matched_title": best_overall.get("trackName") or clean_title,
            "matched_artist": best_overall.get("artistName") or clean_artist,
            "source": "lrclib",
        }
    if exact_plain:
        return exact_plain

    return {"found": False, "synced_lyrics": "", "plain_lyrics": "", "source": "lrclib"}


def fetch_netease_lyrics(
    title: str,
    artist: str,
    duration: float = 0.0,
) -> dict[str, Any]:
    """Fallback synced `.lrc` lookup via NetEase Cloud Music public search + lyric API."""
    clean_title = _clean_title_for_lyrics(title)
    clean_artist = (artist or "").strip()
    if not clean_title:
        return {"found": False, "synced_lyrics": "", "plain_lyrics": "", "source": "netease"}

    primary = _primary_artist_for_lyrics(clean_artist)
    query = f"{primary} {clean_title}".strip() if primary and primary.lower() != "unknown artist" else clean_title
    try:
        body = urllib.parse.urlencode({"s": query, "type": "1", "limit": "6"}).encode("utf-8")
        data = _http_get_json(
            "https://music.163.com/api/cloudsearch/pc",
            timeout=3.5,
            headers={
                "Referer": "https://music.163.com/",
                "Content-Type": "application/x-www-form-urlencoded",
            },
            data=body,
        )
    except Exception:
        return {"found": False, "synced_lyrics": "", "plain_lyrics": "", "source": "netease"}

    songs = ((data.get("result") or {}).get("songs") or []) if isinstance(data, dict) else []
    for song in songs:
        if not isinstance(song, dict):
            continue
        sid = song.get("id")
        sname = str(song.get("name") or "")
        sartists = ", ".join(str(a.get("name") or "") for a in (song.get("ar") or []) if isinstance(a, dict))
        sdur = float(song.get("dt") or 0) / 1000.0
        if not sid or not _titles_match(clean_title, sname):
            continue
        if clean_artist and not _artists_overlap(clean_artist, sartists):
            continue
        if duration > 0 and sdur > 0 and abs(sdur - duration) > 30.0:
            continue
        try:
            ldata = _http_get_json(
                f"https://music.163.com/api/song/lyric?id={int(sid)}&lv=1&kv=1&tv=-1",
                timeout=3.5,
                headers={"Referer": "https://music.163.com/"},
            )
            raw_lrc = str(((ldata.get("lrc") or {}).get("lyric") or "") if isinstance(ldata, dict) else "").strip()
            if not raw_lrc or len(raw_lrc) < 25:
                continue
            if has_synced_timestamps(raw_lrc):
                plain = "\n".join(
                    _LRC_ANY_TS_RE.sub("", ln).strip()
                    for ln in raw_lrc.splitlines()
                    if ln.strip() and not _LRC_META_TAG_RE.match(ln.strip())
                ).strip()
                return {
                    "found": True,
                    "synced_lyrics": raw_lrc,
                    "plain_lyrics": plain,
                    "matched_title": sname,
                    "matched_artist": sartists,
                    "source": "netease",
                }
            return {
                "found": True,
                "synced_lyrics": "",
                "plain_lyrics": raw_lrc,
                "matched_title": sname,
                "matched_artist": sartists,
                "source": "netease",
            }
        except Exception:
            continue

    return {"found": False, "synced_lyrics": "", "plain_lyrics": "", "source": "netease"}


def fetch_ovh_lyrics(title: str, artist: str) -> dict[str, Any]:
    """Last-resort plain lyrics fallback via lyrics.ovh (free, no key, single fast call)."""
    clean_title = _clean_title_for_lyrics(title)
    aliases = _artist_aliases(artist)
    if not clean_title or not aliases:
        return {"found": False, "synced_lyrics": "", "plain_lyrics": "", "source": "lyrics.ovh"}

    art = aliases[0]
    try:
        url = f"https://api.lyrics.ovh/v1/{urllib.parse.quote(art)}/{urllib.parse.quote(clean_title)}"
        data = _http_get_json(url, timeout=2.2)
        raw = str((data.get("lyrics") or "") if isinstance(data, dict) else "").replace("\r\n", "\n").strip()
        if raw.lower().startswith("paroles de la chanson"):
            raw = "\n".join(raw.splitlines()[1:]).strip()
        if len(raw) >= 40 and len(raw.splitlines()) >= 3:
            return {
                "found": True,
                "synced_lyrics": "",
                "plain_lyrics": raw,
                "matched_title": clean_title,
                "matched_artist": art,
                "source": "lyrics.ovh",
            }
    except Exception:
        pass

    return {"found": False, "synced_lyrics": "", "plain_lyrics": "", "source": "lyrics.ovh"}


def fetch_lyrics_multi_source(
    title: str,
    artist: str,
    album: str = "",
    duration: float = 0.0,
) -> dict[str, Any]:
    """Fast auto-fallback chain: LRCLIB first (fast synced path), then parallel NetEase + lyrics.ovh."""
    res = fetch_lrclib_lyrics(title=title, artist=artist, album=album, duration=duration)
    if res.get("found") and res.get("synced_lyrics"):
        return res

    plain_fallback = res if res.get("found") else None

    # Run NetEase and lyrics.ovh concurrently with tight timeouts (worst-case ~2.5s)
    ne: dict[str, Any] = {"found": False}
    ovh: dict[str, Any] = {"found": False}
    with concurrent.futures.ThreadPoolExecutor(max_workers=2) as pool:
        f_ne = pool.submit(fetch_netease_lyrics, title, artist, duration)
        f_ovh = pool.submit(fetch_ovh_lyrics, title, artist) if not plain_fallback else None
        try:
            ne = f_ne.result(timeout=3.5)
        except Exception:
            ne = {"found": False}
        if f_ovh is not None:
            try:
                ovh = f_ovh.result(timeout=2.5)
            except Exception:
                ovh = {"found": False}

    if ne.get("found") and ne.get("synced_lyrics"):
        return ne
    if plain_fallback:
        return plain_fallback
    if ne.get("found"):
        return ne
    if ovh.get("found"):
        return ovh

    return {"found": False, "synced_lyrics": "", "plain_lyrics": "", "source": "none"}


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

    # Deduplicate concurrent lookups (e.g. background pre-warm + instant UI open on the same track)
    wait_ev: threading.Event | None = None
    own_ev: threading.Event | None = None
    if not force_refetch:
        with _INFLIGHT_LOCK:
            existing_ev = _INFLIGHT_EVENTS.get(miss_key)
            if existing_ev is not None:
                wait_ev = existing_ev
            else:
                own_ev = threading.Event()
                _INFLIGHT_EVENTS[miss_key] = own_ev

    if wait_ev is not None:
        wait_ev.wait(timeout=8.0)
        with _INFLIGHT_LOCK:
            shared = _INFLIGHT_RESULTS.get(miss_key)
        if shared is not None:
            return dict(shared)
        if audio_path:
            recheck = read_sidecar_lyrics(audio_path)
            if recheck.get("synced_lyrics") or recheck.get("plain_lyrics"):
                return enrich_lyrics_payload(recheck)

    try:
        fetched = fetch_lyrics_multi_source(title=title, artist=artist, album=album, duration=duration)
        if fetched.get("found"):
            with _MISS_LOCK:
                _LRCLIB_MISS_CACHE.pop(miss_key, None)
            text_to_save = fetched.get("synced_lyrics") or fetched.get("plain_lyrics") or ""
            if save_fetched and audio_path and text_to_save and Path(audio_path).is_file():
                try:
                    saved = save_sidecar_lyrics(audio_path, text_to_save)
                    saved["source"] = fetched.get("source") or "lrclib"
                    payload = enrich_lyrics_payload(saved)
                except OSError:
                    payload = enrich_lyrics_payload({**sidecar, **fetched})
            else:
                payload = enrich_lyrics_payload({**sidecar, **fetched})
        else:
            with _MISS_LOCK:
                _LRCLIB_MISS_CACHE[miss_key] = now
                if len(_LRCLIB_MISS_CACHE) > 512:
                    cutoff = now - _MISS_TTL_SECONDS
                    for k in [mk for mk, ts in _LRCLIB_MISS_CACHE.items() if ts < cutoff]:
                        _LRCLIB_MISS_CACHE.pop(k, None)
                    while len(_LRCLIB_MISS_CACHE) > 512:
                        _LRCLIB_MISS_CACHE.pop(next(iter(_LRCLIB_MISS_CACHE)), None)
            payload = enrich_lyrics_payload(sidecar)
        if own_ev is not None:
            with _INFLIGHT_LOCK:
                _INFLIGHT_RESULTS[miss_key] = payload
        return payload
    finally:
        if own_ev is not None:
            own_ev.set()
            with _INFLIGHT_LOCK:
                if _INFLIGHT_EVENTS.get(miss_key) is own_ev:
                    _INFLIGHT_EVENTS.pop(miss_key, None)
                    _INFLIGHT_RESULTS.pop(miss_key, None)


# ---------------------------------------------------------------------------
# Rate-Limited Background Bulk "Pre-fetch Missing Lyrics" Manager
# ---------------------------------------------------------------------------

class LyricsPrefetchJob:
    """Async rate-limited background job that fills missing `.lrc` sidecars offline."""

    def __init__(
        self,
        track_ids: list[str],
        *,
        label: str = "",
        delay_seconds: float = 0.85,
        force: bool = False,
    ) -> None:
        self.id = uuid.uuid4().hex[:12]
        self.track_ids = [str(tid) for tid in track_ids if tid]
        self.label = label or f"Pre-fetch lyrics ({len(self.track_ids)} tracks)"
        self.delay_seconds = max(0.0, float(delay_seconds))
        self.force = bool(force)
        self.status = "queued"  # queued | running | completed | error | cancelled
        self.total = len(self.track_ids)
        self.processed = 0
        self.found = 0
        self.skipped = 0
        self.not_found = 0
        self.failed = 0
        self.progress = 0.0
        self.current_title = ""
        self.message = "Queued…"
        self.errors: list[dict[str, Any]] = []
        self.created_at = time.time()
        self.completed_at: float | None = None
        self._cancelled = False
        self._cancel_event = threading.Event()

    def to_dict(self) -> dict[str, Any]:
        return {
            "id": self.id,
            "label": self.label,
            "status": self.status,
            "total": self.total,
            "processed": self.processed,
            "found": self.found,
            "skipped": self.skipped,
            "not_found": self.not_found,
            "failed": self.failed,
            "progress": round(self.progress, 1),
            "current_title": self.current_title,
            "message": self.message,
            "errors": self.errors[-25:],
            "created_at": self.created_at,
            "completed_at": self.completed_at,
        }


class LyricsPrefetchManager:
    """Rate-limited background manager matching ConversionManager lifecycle (progress + cancel)."""

    MAX_HISTORY = 25

    def __init__(
        self,
        get_track_fn: Callable[[str], dict[str, Any] | None],
        *,
        fetch_fn: Callable[..., dict[str, Any]] | None = None,
        has_sidecar_fn: Callable[[str | Path], bool] | None = None,
        default_delay_seconds: float = 0.85,
        max_workers: int = 1,
    ) -> None:
        self._get_track_fn = get_track_fn
        self._fetch_fn = fetch_fn or get_or_fetch_track_lyrics
        self._has_sidecar_fn = has_sidecar_fn or (lambda p: bool(read_sidecar_lyrics(p).get("has_sidecar")))
        self._default_delay = max(0.0, float(default_delay_seconds))
        self._lock = threading.Lock()
        self._jobs: dict[str, LyricsPrefetchJob] = {}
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
        *,
        label: str = "",
        delay_seconds: float | None = None,
        force: bool = False,
    ) -> LyricsPrefetchJob:
        clean_ids: list[str] = []
        seen: set[str] = set()
        for tid in track_ids or []:
            s = str(tid or "").strip()
            if s and s not in seen:
                seen.add(s)
                clean_ids.append(s)
        if not clean_ids:
            raise ValueError("At least one track_id is required")

        delay = self._default_delay if delay_seconds is None else max(0.0, float(delay_seconds))
        job = LyricsPrefetchJob(clean_ids, label=label, delay_seconds=delay, force=force)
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
            job._cancel_event.set()
            if job.status in {"queued", "running"}:
                job.status = "cancelled"
                job.message = f"Cancelled ({job.found} found, {job.skipped} already had lyrics)"
                job.completed_at = time.time()
            return True

    def remove(self, job_id: str) -> bool:
        with self._lock:
            job = self._jobs.get(job_id)
            if not job:
                return False
            job._cancelled = True
            job._cancel_event.set()
            self._jobs.pop(job_id, None)
            if job_id in self._order:
                self._order.remove(job_id)
            return True

    def _run_job(self, job: LyricsPrefetchJob) -> None:
        with self._sem:
            if job._cancelled:
                return
            job.status = "running"
            total = max(1, job.total)
            made_network_call = False
            try:
                for idx, tid in enumerate(job.track_ids, start=1):
                    if job._cancelled:
                        job.status = "cancelled"
                        job.message = f"Cancelled after {job.processed}/{total}"
                        job.completed_at = time.time()
                        return

                    track = self._get_track_fn(tid)
                    title = (track or {}).get("title") or tid
                    job.current_title = title
                    audio_path = (track or {}).get("path") or ""

                    if not track or not audio_path:
                        job.skipped += 1
                        job.processed = idx
                        job.progress = (idx / total) * 100.0
                        continue

                    # Fast local skip without rate-limit delay when .lrc sidecar already exists
                    if not job.force and self._has_sidecar_fn(audio_path):
                        job.skipped += 1
                        job.processed = idx
                        job.progress = (idx / total) * 100.0
                        job.message = f"Checking {idx}/{total}: {title} (has lyrics)"
                        continue

                    # Polite rate-limit pause between outbound lyrics requests (wakes instantly on cancel)
                    if made_network_call and job.delay_seconds > 0:
                        if job._cancel_event.wait(job.delay_seconds):
                            job.status = "cancelled"
                            job.message = f"Cancelled after {job.processed}/{total}"
                            job.completed_at = time.time()
                            return

                    job.message = f"Fetching {idx}/{total}: {title}"
                    made_network_call = True
                    try:
                        res = self._fetch_fn(
                            track,
                            auto_fetch=True,
                            save_fetched=True,
                            force_refetch=job.force,
                        )
                        if res and (res.get("has_sidecar") or res.get("synced_lyrics") or res.get("plain_lyrics")):
                            job.found += 1
                        else:
                            job.not_found += 1
                    except Exception as exc:
                        job.failed += 1
                        job.errors.append({"id": tid, "title": title, "error": str(exc)})

                    job.processed = idx
                    job.progress = (idx / total) * 100.0

                if job._cancelled:
                    job.status = "cancelled"
                    job.completed_at = time.time()
                    return

                parts: list[str] = []
                if job.found:
                    parts.append(f"Saved {job.found}")
                if job.skipped:
                    parts.append(f"{job.skipped} already had lyrics")
                if job.not_found:
                    parts.append(f"{job.not_found} not found")
                if job.failed:
                    parts.append(f"{job.failed} failed")
                job.status = "error" if (job.failed > 0 and job.found == 0 and job.skipped == 0 and job.not_found == 0) else "completed"
                job.message = " · ".join(parts) or "Done"
                job.progress = 100.0
                job.completed_at = time.time()
            finally:
                with self._lock:
                    self._prune_finished_locked()
