"""Synced lyrics (.lrc) sidecar management & LRCLIB lookup (pure Python stdlib)."""

from __future__ import annotations

import json
import re
import urllib.parse
import urllib.request
from pathlib import Path
from typing import Any

from platform_utils import get_shared_ssl_context

_LRC_LINE_RE = re.compile(r"^\[\d{1,3}:\d{2}(?:[.:]\d{1,3})?\]")
_LRC_ANY_TS_RE = re.compile(r"\[\d{1,3}:\d{2}(?:[.:]\d{1,3})?\]")
_LRC_META_TAG_RE = re.compile(r"^\[[a-z]{2,8}:[^\]]*\]$", re.IGNORECASE)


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

    # 2. Fallback to fuzzy search endpoint
    q_parts = [p for p in (clean_artist if clean_artist.lower() != "unknown artist" else "", clean_title) if p]
    if not q_parts:
        return {"found": False, "synced_lyrics": "", "plain_lyrics": "", "source": "lrclib"}
    try:
        items = _http_get_json("https://lrclib.net/api/search?" + urllib.parse.urlencode({"q": " ".join(q_parts)}))
        if isinstance(items, list) and items:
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
        pass

    return {"found": False, "synced_lyrics": "", "plain_lyrics": "", "source": "lrclib"}
