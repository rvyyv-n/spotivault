"""Passive GitHub Releases update checker with 24-hour disk + memory caching (stdlib only)."""

from __future__ import annotations

import json
import os
import re
import tempfile
import threading
import time
import urllib.error
import urllib.request
from pathlib import Path
from typing import Any, Callable

from config import APP_VERSION, GITHUB_REPO, UPDATE_CACHE_FILE
from platform_utils import atomic_replace, get_shared_ssl_context

UPDATE_CACHE_TTL_SECONDS = 24 * 60 * 60
OFFLINE_BACKOFF_SECONDS = 10 * 60

_UPDATE_LOCK = threading.Lock()
_MEM_CACHE: dict[tuple[str, str], dict[str, Any]] = {}
_OFFLINE_BACKOFF: dict[tuple[str, str], tuple[float, str]] = {}

_SEMVER_RE = re.compile(
    r"^[vV]?(?P<core>\d+(?:\.\d+)*)(?:-(?P<pre>[0-9A-Za-z.-]+))?(?:\+[0-9A-Za-z.-]+)?$"
)


def parse_version(raw: str | None) -> tuple[tuple[int, ...], tuple[str, ...]] | None:
    """Parse a semantic version string (e.g. 'v1.2.3', '1.2.3-rc.1') into comparable parts."""
    text = str(raw or "").strip()
    if not text:
        return None
    match = _SEMVER_RE.match(text)
    if not match:
        return None
    core = tuple(int(p) for p in match.group("core").split("."))
    pre_raw = match.group("pre")
    pre = tuple(pre_raw.split(".")) if pre_raw else ()
    return core, pre


def is_newer_version(latest: str | None, current: str | None) -> bool:
    """Return True if `latest` is strictly newer than `current` per SemVer rules."""
    p_latest = parse_version(latest)
    p_current = parse_version(current)
    if not p_latest or not p_current:
        return False

    c_lat, pre_lat = p_latest
    c_cur, pre_cur = p_current
    max_len = max(len(c_lat), len(c_cur))
    lat_pad = c_lat + (0,) * (max_len - len(c_lat))
    cur_pad = c_cur + (0,) * (max_len - len(c_cur))
    if lat_pad != cur_pad:
        return lat_pad > cur_pad

    # Equal core version: stable release > prerelease
    if not pre_lat and not pre_cur:
        return False
    if not pre_lat and pre_cur:
        return True
    if pre_lat and not pre_cur:
        return False

    for a, b in zip(pre_lat, pre_cur):
        if a == b:
            continue
        a_num, b_num = a.isdigit(), b.isdigit()
        if a_num and b_num:
            return int(a) > int(b)
        if a_num != b_num:
            # SemVer: numeric identifiers have lower precedence than non-numeric
            return not a_num
        return a > b
    return len(pre_lat) > len(pre_cur)


def update_commands_for_os() -> dict[str, str]:
    """Return copyable update commands for Windows, macOS, and Linux."""
    return {
        "windows": r"git pull; powershell -ExecutionPolicy Bypass -File .\install.ps1",
        "macos": "git pull && ./install.sh",
        "linux": "git pull && ./install.sh",
    }


def fetch_latest_github_release(
    repo: str = GITHUB_REPO,
    *,
    timeout: float = 5.0,
) -> dict[str, Any]:
    """Query the GitHub Releases API for the latest published release."""
    url = f"https://api.github.com/repos/{repo}/releases/latest"
    req = urllib.request.Request(
        url,
        headers={
            "Accept": "application/vnd.github+json",
            "X-GitHub-Api-Version": "2022-11-28",
            "User-Agent": f"SpotiVault/{APP_VERSION} (https://github.com/{repo})",
        },
    )
    try:
        with urllib.request.urlopen(req, timeout=timeout, context=get_shared_ssl_context()) as resp:
            raw = resp.read().decode("utf-8", errors="replace")
            data = json.loads(raw)
            if not isinstance(data, dict):
                raise ValueError("Unexpected GitHub release response format")
            return data
    except urllib.error.HTTPError as exc:
        if exc.code == 404:
            return {"no_releases": True}
        raise


def _read_disk_cache(cache_path: Path, repo: str) -> dict[str, Any] | None:
    if not cache_path.is_file():
        return None
    try:
        data = json.loads(cache_path.read_text(encoding="utf-8"))
        if not isinstance(data, dict):
            return None
        if data.get("repo") != repo:
            return None
        if not isinstance(data.get("checked_at"), (int, float)):
            return None
        return data
    except (OSError, json.JSONDecodeError, ValueError):
        return None


def _write_disk_cache(cache_path: Path, record: dict[str, Any]) -> None:
    try:
        cache_path.parent.mkdir(parents=True, exist_ok=True)
        fd, tmp_name = tempfile.mkstemp(dir=str(cache_path.parent), prefix=".update-cache.", suffix=".tmp")
        try:
            with os.fdopen(fd, "w", encoding="utf-8") as fh:
                fh.write(json.dumps(record, indent=2))
            atomic_replace(tmp_name, cache_path)
        finally:
            if os.path.exists(tmp_name):
                try:
                    os.unlink(tmp_name)
                except OSError:
                    pass
    except OSError:
        pass


def _build_response(
    record: dict[str, Any] | None,
    *,
    current_version: str,
    repo: str,
    checked_at: float,
    cached: bool,
    offline: bool,
    stale: bool = False,
    error: str | None = None,
) -> dict[str, Any]:
    releases_fallback = f"https://github.com/{repo}/releases"
    latest_tag = str((record or {}).get("latest_tag") or "").strip()
    latest_version = (record or {}).get("latest_version")
    latest_version_str = str(latest_version).strip() if latest_version else None
    is_prerelease = bool((record or {}).get("prerelease"))
    is_draft = bool((record or {}).get("draft"))
    update_available = (
        bool(latest_version_str)
        and not is_prerelease
        and not is_draft
        and is_newer_version(latest_version_str, current_version)
    )
    out: dict[str, Any] = {
        "ok": True,
        "current_version": current_version,
        "latest_version": latest_version_str,
        "latest_tag": latest_tag,
        "update_available": update_available,
        "release_url": str((record or {}).get("release_url") or releases_fallback),
        "release_name": str((record or {}).get("release_name") or ""),
        "published_at": str((record or {}).get("published_at") or ""),
        "checked_at": int((record or {}).get("checked_at") or checked_at),
        "cached": bool(cached),
        "offline": bool(offline),
        "update_commands": update_commands_for_os(),
    }
    if stale:
        out["stale"] = True
    if error:
        out["error"] = error
    if (record or {}).get("no_releases"):
        out["status"] = "no_releases"
    return out


def clear_update_check_memory_cache() -> None:
    """Clear in-memory update check cache and offline backoff (primarily for tests)."""
    with _UPDATE_LOCK:
        _MEM_CACHE.clear()
        _OFFLINE_BACKOFF.clear()


def check_for_updates(
    *,
    current_version: str = APP_VERSION,
    repo: str = GITHUB_REPO,
    cache_file: Path | None = None,
    ttl_seconds: int = UPDATE_CACHE_TTL_SECONDS,
    offline_backoff_seconds: int = OFFLINE_BACKOFF_SECONDS,
    force: bool = False,
    now: float | None = None,
    fetcher: Callable[[str], dict[str, Any]] | None = None,
) -> dict[str, Any]:
    """Return latest GitHub release status with a 24h TTL cache and graceful offline fallback."""
    ts = float(time.time() if now is None else now)
    cache_path = Path(cache_file) if cache_file is not None else UPDATE_CACHE_FILE
    cache_key = (str(cache_path), repo)

    with _UPDATE_LOCK:
        record = _MEM_CACHE.get(cache_key)
        if record is None:
            record = _read_disk_cache(cache_path, repo)
            if record is not None:
                _MEM_CACHE[cache_key] = record

        if not force and record is not None:
            age = ts - float(record.get("checked_at") or 0)
            if 0 <= age < ttl_seconds:
                return _build_response(
                    record,
                    current_version=current_version,
                    repo=repo,
                    checked_at=ts,
                    cached=True,
                    offline=False,
                )

        if not force and cache_key in _OFFLINE_BACKOFF:
            failed_at, prev_err = _OFFLINE_BACKOFF[cache_key]
            if 0 <= (ts - failed_at) < offline_backoff_seconds:
                return _build_response(
                    record,
                    current_version=current_version,
                    repo=repo,
                    checked_at=ts,
                    cached=record is not None,
                    offline=True,
                    stale=record is not None,
                    error=prev_err,
                )

    fetch_fn = fetcher or fetch_latest_github_release
    try:
        payload = fetch_fn(repo)
    except Exception as exc:
        err_msg = str(exc) or exc.__class__.__name__
        with _UPDATE_LOCK:
            _OFFLINE_BACKOFF[cache_key] = (ts, err_msg)
            stale_rec = _MEM_CACHE.get(cache_key) or _read_disk_cache(cache_path, repo)
        return _build_response(
            stale_rec,
            current_version=current_version,
            repo=repo,
            checked_at=ts,
            cached=stale_rec is not None,
            offline=True,
            stale=stale_rec is not None,
            error=err_msg,
        )

    if payload.get("no_releases"):
        new_record: dict[str, Any] = {
            "repo": repo,
            "checked_at": int(ts),
            "no_releases": True,
            "latest_tag": "",
            "latest_version": None,
            "release_url": f"https://github.com/{repo}/releases",
            "release_name": "",
            "published_at": "",
            "draft": False,
            "prerelease": False,
        }
    else:
        tag = str(payload.get("tag_name") or "").strip()
        clean_ver = tag.lstrip("vV") if tag else None
        new_record = {
            "repo": repo,
            "checked_at": int(ts),
            "no_releases": False,
            "latest_tag": tag,
            "latest_version": clean_ver,
            "release_url": str(payload.get("html_url") or f"https://github.com/{repo}/releases"),
            "release_name": str(payload.get("name") or tag),
            "published_at": str(payload.get("published_at") or ""),
            "draft": bool(payload.get("draft")),
            "prerelease": bool(payload.get("prerelease")),
        }

    with _UPDATE_LOCK:
        _MEM_CACHE[cache_key] = new_record
        _OFFLINE_BACKOFF.pop(cache_key, None)
    _write_disk_cache(cache_path, new_record)

    return _build_response(
        new_record,
        current_version=current_version,
        repo=repo,
        checked_at=ts,
        cached=False,
        offline=False,
    )
