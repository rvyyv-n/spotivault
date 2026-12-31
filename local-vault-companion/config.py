"""Configuration management for Spicetify Local Vault Companion."""

from __future__ import annotations

import json
import os
import re
import sys
import tempfile
import threading
import time
from pathlib import Path
from typing import Any

from platform_utils import atomic_replace, normalize_path, path_key

_CONFIG_LOCK = threading.RLock()
_CONFIG_CACHE_KEY: tuple[str, int | None, int | None, str] | None = None
_CONFIG_CACHE_VAL: dict[str, Any] | None = None
_CONFIG_MISSING_TS: float = 0.0
_MISSING_CONFIG_CACHE_TTL = 15.0

CONFIG_DIR = Path.home() / ".config" / "spicetify-local-vault"
CONFIG_FILE = CONFIG_DIR / "config.json"
ART_CACHE_DIR = CONFIG_DIR / "art-cache"
DB_FILE = CONFIG_DIR / "library.db"
UPDATE_CACHE_FILE = CONFIG_DIR / "update-cache.json"

APP_VERSION = "1.0.0"
GITHUB_REPO = "rvyyv-n/spotivault"

DEFAULT_DOWNLOAD_DIR = Path.home() / "Music" / "Spotify Local Files"
DEFAULT_PORT = 48721
DEFAULT_HOST = "127.0.0.1"

AUDIO_EXTENSIONS = {
    ".mp3",
    ".m4a",
    ".mp4",
    ".wav",
    ".flac",
    ".ogg",
    ".opus",
    ".aac",
    ".aiff",
    ".aif",
    ".wma",
}

SPOTIFY_NATIVE_EXTENSIONS = {".mp3", ".m4a", ".mp4"}


_WIN_DRIVE_RE = re.compile(r"^[A-Za-z]:[\\/]")


def _is_abs_prefs_path(candidate: str) -> bool:
    if not candidate:
        return False
    if candidate.startswith("/") or candidate.startswith("\\\\"):
        return True
    return bool(_WIN_DRIVE_RE.match(candidate))


def parse_spotify_prefs_local_dirs(content: str, *, check_exists: bool = True) -> list[str]:
    """Parse local-files directories from a Spotify prefs file across Windows, macOS, and Linux."""
    detected: list[str] = []
    seen_keys: set[str] = set()
    seen_inodes: set[tuple[int, int]] = set()
    for match in re.finditer(r'local-files\.[^=]+="([^"]+)"', content or ""):
        raw = match.group(1)
        for candidate in raw.split(","):
            candidate = candidate.strip()
            if not candidate:
                continue
            # Unescape JSON-style doubled backslashes from Windows Spotify prefs (e.g. C:\\Users\\...)
            # without mangling already-unescaped UNC paths like \\server\share.
            if candidate.startswith("\\\\\\\\"):
                candidate = "\\\\" + candidate[4:].replace("\\\\", "\\")
            elif not candidate.startswith("\\\\") and "\\\\" in candidate:
                candidate = candidate.replace("\\\\", "\\")
            if not _is_abs_prefs_path(candidate):
                continue
            if check_exists and not os.path.isdir(candidate):
                continue
            norm = normalize_path(candidate) if (check_exists or os.path.isabs(candidate)) else candidate
            key = path_key(norm) if os.path.isabs(norm) else norm.lower()
            if key in seen_keys:
                continue
            inode_key: tuple[int, int] | None = None
            if check_exists:
                try:
                    st = os.stat(norm)
                    if st.st_ino:
                        inode_key = (st.st_dev, st.st_ino)
                except OSError:
                    inode_key = None
                if inode_key is not None and inode_key in seen_inodes:
                    continue
            seen_keys.add(key)
            if inode_key is not None:
                seen_inodes.add(inode_key)
            detected.append(norm)
    return detected


def _candidate_spotify_prefs_files() -> list[Path]:
    home = Path.home()
    prefs_files: list[Path] = []
    user_dirs: list[Path] = []

    if sys.platform == "darwin":
        user_dirs.append(home / "Library" / "Application Support" / "Spotify" / "Users")
    elif sys.platform == "win32":
        appdata = os.environ.get("APPDATA")
        if appdata:
            user_dirs.append(Path(appdata) / "Spotify" / "Users")
        local_appdata = os.environ.get("LOCALAPPDATA")
        if local_appdata:
            packages_dir = Path(local_appdata) / "Packages"
            if packages_dir.is_dir():
                for pkg in packages_dir.glob("SpotifyAB.SpotifyMusic_*"):
                    user_dirs.append(pkg / "LocalState" / "Spotify" / "Users")
    else:
        xdg_cfg = os.environ.get("XDG_CONFIG_HOME")
        cfg_root = Path(xdg_cfg) if xdg_cfg else (home / ".config")
        user_dirs.extend([
            cfg_root / "spotify" / "Users",
            home / ".var" / "app" / "com.spotify.Client" / "config" / "spotify" / "Users",
            home / "snap" / "spotify" / "common" / ".config" / "spotify" / "Users",
        ])

    for udir in user_dirs:
        if udir.is_dir():
            prefs_files.extend(udir.glob("*/prefs"))
    return prefs_files


def detect_spotify_prefs_local_dirs_strict() -> tuple[bool, list[str]]:
    """Read Spotify's configured Local Files directories directly from the active user's prefs file.

    Returns `(has_explicit_sources, dirs)` without injecting DEFAULT_DOWNLOAD_DIR.
    Modern Spotify builds often store local-files sources in `local-files.bnk` rather than
    writing `local-files.*` keys to `prefs`; when no `local-files.*` keys exist in `prefs`,
    returns `(False, [])` so Sync Doctor reports unknown rather than raising false alarms.
    """
    prefs_files = _candidate_spotify_prefs_files()
    if not prefs_files:
        return False, []

    # Prefer the most recently modified Spotify user prefs file (active desktop account)
    def _mtime(p: Path) -> float:
        try:
            return p.stat().st_mtime
        except OSError:
            return 0.0

    for prefs_file in sorted(prefs_files, key=_mtime, reverse=True):
        try:
            content = prefs_file.read_text(encoding="utf-8", errors="ignore")
        except OSError:
            continue
        parsed = parse_spotify_prefs_local_dirs(content, check_exists=False)
        if parsed:
            return True, parsed

    return False, []


def _is_path_covered_by_roots(target_path: str, roots: list[str]) -> bool:
    """Return True if target_path matches or sits inside any root directory."""
    tk = path_key(normalize_path(target_path)).replace("\\", "/")
    if len(tk) > 1:
        tk = tk.rstrip("/")
    if not tk:
        return False
    for r in roots:
        rk = path_key(normalize_path(r)).replace("\\", "/")
        if len(rk) > 1:
            rk = rk.rstrip("/")
        if not rk:
            continue
        if rk == "/":
            if tk.startswith("/"):
                return True
        elif tk == rk or tk.startswith(rk + "/"):
            return True
    return False


def get_spotify_sync_status(
    cfg: dict[str, Any] | None = None,
    *,
    prefs_found: bool | None = None,
    spotify_local_dirs: list[str] | None = None,
) -> dict[str, Any]:
    """Compare SpotiVault watched folders against Spotify's configured Local Files folders."""
    active_cfg = cfg if cfg is not None else load_config()
    if prefs_found is None or spotify_local_dirs is None:
        prefs_found, spotify_local_dirs = detect_spotify_prefs_local_dirs_strict()

    watched: list[str] = []
    seen_w: set[str] = set()
    candidates = list(active_cfg.get("watched_dirs") or [])
    ready_dir = str(active_cfg.get("spotify_ready_dir") or "").strip()
    if ready_dir:
        candidates.append(ready_dir)
    for d in candidates:
        norm_d = normalize_path(d)
        k = path_key(norm_d)
        if norm_d and k not in seen_w:
            seen_w.add(k)
            watched.append(norm_d)

    sp_dirs = [normalize_path(d) for d in (spotify_local_dirs or []) if str(d or "").strip()]
    missing_in_spotify = [d for d in watched if not _is_path_covered_by_roots(d, sp_dirs)] if prefs_found else []
    extra_in_spotify = [d for d in sp_dirs if not _is_path_covered_by_roots(d, watched)] if prefs_found else []

    return {
        "prefs_found": bool(prefs_found),
        "spotify_local_dirs": sp_dirs,
        "watched_dirs": watched,
        "missing_in_spotify": missing_in_spotify,
        "extra_in_spotify": extra_in_spotify,
        "in_sync": (not prefs_found) or (len(missing_in_spotify) == 0),
    }


def detect_spotify_local_dirs() -> list[str]:
    """Best-effort detection of Spotify's configured Local Files directories on Windows, macOS, and Linux."""
    detected: list[str] = []
    seen_keys: set[str] = set()

    for prefs_file in _candidate_spotify_prefs_files():
        try:
            content = prefs_file.read_text(encoding="utf-8", errors="ignore")
            for found in parse_spotify_prefs_local_dirs(content, check_exists=True):
                key = path_key(found)
                if key not in seen_keys:
                    seen_keys.add(key)
                    detected.append(found)
        except OSError:
            continue

    default_dl = normalize_path(DEFAULT_DOWNLOAD_DIR)
    if Path(default_dl).is_dir() and path_key(default_dl) not in seen_keys:
        seen_keys.add(path_key(default_dl))
        detected.insert(0, default_dl)

    return detected


DEFAULT_ARTIST_ALIASES: dict[str, str] = {
    "lonny breaux": "Frank Ocean",
    "christopher breaux": "Frank Ocean",
    "christopher francis ocean": "Frank Ocean",
    "ye": "Kanye West",
    "kanye": "Kanye West",
    "yeezy": "Kanye West",
    "kanye omari west": "Kanye West",
    "childish gambino": "Childish Gambino",
    "the weeknd": "The Weeknd",
    "abel tesfaye": "The Weeknd",
    "king kunta": "Kendrick Lamar",
    "k. dot": "Kendrick Lamar",
    "k-dot": "Kendrick Lamar",
    "kdot": "Kendrick Lamar",
    "la flame": "Travis Scott",
    "travi$ scott": "Travis Scott",
    "asap rocky": "A$AP Rocky",
    "a$ap rocky": "A$AP Rocky",
    "tyler the creator": "Tyler, The Creator",
    "tyler, the creator": "Tyler, The Creator",
    "playboi carti": "Playboi Carti",
    "sir cartier": "Playboi Carti",
    "king vamp": "Playboi Carti",
    "joey bada$$": "Joey Bada$$",
    "joey badass": "Joey Bada$$",
    "mf doom": "MF DOOM",
    "viktor vaughn": "MF DOOM",
    "king geedorah": "MF DOOM",
    "daniel dumile": "MF DOOM",
    "mac miller": "Mac Miller",
    "larry fisherman": "Mac Miller",
    "delusional thomas": "Mac Miller",
    "young thug": "Young Thug",
    "jeffery": "Young Thug",
    "sex": "Young Thug",
    "weeknd": "The Weeknd",
    "beabadoobee": "beabadoobee",
}


def _sanitize_aliases(raw: dict[str, Any]) -> dict[str, str]:
    """Normalize alias keys and prevent circular loops (e.g. 'ye' -> 'Kanye West' AND 'kanye west' -> 'Ye')."""
    cleaned: dict[str, str] = {}
    for k, v in raw.items():
        ks = str(k or "").strip().lower()
        vs = str(v or "").strip()
        if not ks or not vs or ks == vs.lower():
            continue
        cleaned[ks] = vs
    # Resolve chains & break 2-cycles: if A -> B and B -> A, keep the earlier mapping and drop the reverse
    final: dict[str, str] = {}
    for ks, vs in cleaned.items():
        vl = vs.lower()
        # Drop reverse cycle if vl already maps back to ks
        if vl in final and final[vl].lower() == ks:
            continue
        # Follow 1-hop chain if vl itself maps to a canonical target (not back to ks)
        if vl in cleaned and cleaned[vl].lower() != ks:
            vs = cleaned[vl]
        final[ks] = vs
    return final


def _normalize_watched_dirs(download_dir: str, watched_dirs: list[str] | None) -> tuple[str, list[str]]:
    raw_dl = str(download_dir or "").strip()
    norm_dl = normalize_path(raw_dl) if raw_dl else normalize_path(DEFAULT_DOWNLOAD_DIR)
    watched_clean: list[str] = []
    seen_keys: set[str] = set()
    for d in watched_dirs or []:
        raw_d = str(d or "").strip()
        if not raw_d:
            continue
        expanded = normalize_path(raw_d)
        dk = path_key(expanded)
        if expanded and dk not in seen_keys:
            seen_keys.add(dk)
            watched_clean.append(expanded)
    dl_key = path_key(norm_dl)
    if dl_key not in seen_keys:
        watched_clean.insert(0, norm_dl)
    return norm_dl, watched_clean


VALID_COOKIE_MODES = {"none", "browser", "file"}


def _sanitize_cookie_settings(cfg: dict[str, Any]) -> None:
    mode = str(cfg.get("yt_cookies_mode") or "none").strip().lower()
    if mode not in VALID_COOKIE_MODES:
        mode = "none"
    cfg["yt_cookies_mode"] = mode
    cfg["yt_cookies_browser"] = str(cfg.get("yt_cookies_browser") or "").strip()
    raw_file = str(cfg.get("yt_cookies_file") or "").strip()
    cfg["yt_cookies_file"] = normalize_path(raw_file) if raw_file else ""


def _base_default_config(primary: str, watched: list[str]) -> dict[str, Any]:
    return {
        "host": DEFAULT_HOST,
        "port": DEFAULT_PORT,
        "download_dir": primary,
        "spotify_ready_dir": "",  # empty = <download_dir>/<Artist>/<Album>/
        "watched_dirs": watched,
        "default_format": "best_spotify",
        "organize_by_artist_album": False,
        "embed_artwork": True,
        "embed_metadata": True,
        "clean_titles": True,
        "deduplicate_lossless_pairs": True,
        "fold_single_track_albums": False,
        "normalize_lufs": False,
        # YouTube / yt-dlp authentication cookies (optional)
        "yt_cookies_mode": "none",  # none | browser | file
        "yt_cookies_browser": "",   # firefox | chrome | edge | brave | safari | opera | vivaldi | chromium
        "yt_cookies_file": "",      # path to Netscape cookies.txt
        # AI & Metadata Cleanup settings
        "ai_provider": "auto",  # auto | groq | openrouter | gemini | ollama | none
        "ai_api_key": "",
        "ai_model": "",
        "ollama_url": "http://127.0.0.1:11434",
        "auto_fetch_artwork": True,
        "preserve_version_tags": True,
        "artist_aliases": dict(DEFAULT_ARTIST_ALIASES),
    }


def default_config() -> dict[str, Any]:
    detected = detect_spotify_local_dirs()
    primary = detected[0] if detected else normalize_path(DEFAULT_DOWNLOAD_DIR)
    primary, watched = _normalize_watched_dirs(primary, [primary, *detected])
    return _base_default_config(primary, watched)


def _copy_config(cfg: dict[str, Any]) -> dict[str, Any]:
    out = dict(cfg)
    out["watched_dirs"] = list(cfg.get("watched_dirs") or [])
    out["artist_aliases"] = dict(cfg.get("artist_aliases") or {})
    return out


def clear_config_cache() -> None:
    """Clear the in-memory config cache (primarily for tests)."""
    global _CONFIG_CACHE_KEY, _CONFIG_CACHE_VAL, _CONFIG_MISSING_TS
    with _CONFIG_LOCK:
        _CONFIG_CACHE_KEY = None
        _CONFIG_CACHE_VAL = None
        _CONFIG_MISSING_TS = 0.0


def ensure_dirs(cfg: dict[str, Any]) -> None:
    CONFIG_DIR.mkdir(parents=True, exist_ok=True)
    ART_CACHE_DIR.mkdir(parents=True, exist_ok=True)
    dl_dir = Path(cfg["download_dir"]).expanduser()
    dl_dir.mkdir(parents=True, exist_ok=True)
    ready_raw = str(cfg.get("spotify_ready_dir") or "").strip()
    if ready_raw:
        try:
            Path(ready_raw).expanduser().mkdir(parents=True, exist_ok=True)
        except OSError:
            pass


def load_config() -> dict[str, Any]:
    global _CONFIG_CACHE_KEY, _CONFIG_CACHE_VAL, _CONFIG_MISSING_TS
    with _CONFIG_LOCK:
        cfg_file = CONFIG_FILE
        try:
            st = cfg_file.stat()
            cache_key: tuple[str, int | None, int | None, str] = (
                str(cfg_file),
                st.st_mtime_ns,
                st.st_size,
                str(DEFAULT_DOWNLOAD_DIR),
            )
            file_exists = True
        except OSError:
            cache_key = (str(cfg_file), None, None, str(DEFAULT_DOWNLOAD_DIR))
            file_exists = False

        if _CONFIG_CACHE_KEY == cache_key and _CONFIG_CACHE_VAL is not None:
            if file_exists or (time.monotonic() - _CONFIG_MISSING_TS) < _MISSING_CONFIG_CACHE_TTL:
                return _copy_config(_CONFIG_CACHE_VAL)

        saved: dict[str, Any] | None = None
        saved_has_aliases = False
        if file_exists:
            try:
                parsed = json.loads(cfg_file.read_text(encoding="utf-8"))
                if isinstance(parsed, dict):
                    saved = parsed
                    saved_has_aliases = "artist_aliases" in saved and isinstance(saved["artist_aliases"], dict)
            except (OSError, json.JSONDecodeError):
                saved = None

        # Only probe Spotify prefs directories on disk if config.json lacks download_dir/watched_dirs
        if saved is not None and str(saved.get("download_dir") or "").strip() and isinstance(saved.get("watched_dirs"), list) and saved.get("watched_dirs"):
            defaults = _base_default_config(str(saved["download_dir"]), list(saved["watched_dirs"]))
            defaults.update(saved)
        else:
            defaults = default_config()
            if saved is not None:
                defaults.update(saved)

        # Normalize & deduplicate paths across OS case/slash rules
        raw_ready = str(defaults.get("spotify_ready_dir") or "").strip()
        defaults["spotify_ready_dir"] = normalize_path(raw_ready) if raw_ready else ""
        watched_in = list(defaults.get("watched_dirs", []) or [])
        if defaults["spotify_ready_dir"]:
            watched_in.append(defaults["spotify_ready_dir"])
        defaults["download_dir"], defaults["watched_dirs"] = _normalize_watched_dirs(
            defaults.get("download_dir", ""),
            watched_in,
        )

        # Normalize artist_aliases keys to lowercase & prevent circular loops
        raw_aliases = defaults.get("artist_aliases")
        base_aliases = {} if saved_has_aliases else dict(DEFAULT_ARTIST_ALIASES)
        if isinstance(raw_aliases, dict):
            base_aliases.update(raw_aliases)
        defaults["artist_aliases"] = _sanitize_aliases(base_aliases)
        _sanitize_cookie_settings(defaults)

        ensure_dirs(defaults)
        _CONFIG_CACHE_KEY = cache_key
        _CONFIG_CACHE_VAL = _copy_config(defaults)
        if not file_exists:
            _CONFIG_MISSING_TS = time.monotonic()
        return defaults


def save_config(cfg: dict[str, Any]) -> dict[str, Any]:
    with _CONFIG_LOCK:
        current = load_config()
        allowed_keys = {
            "download_dir",
            "spotify_ready_dir",
            "watched_dirs",
            "default_format",
            "organize_by_artist_album",
            "embed_artwork",
            "embed_metadata",
            "clean_titles",
            "deduplicate_lossless_pairs",
            "fold_single_track_albums",
            "normalize_lufs",
            "yt_cookies_mode",
            "yt_cookies_browser",
            "yt_cookies_file",
            "ai_provider",
            "ai_api_key",
            "ai_model",
            "ollama_url",
            "auto_fetch_artwork",
            "preserve_version_tags",
            "artist_aliases",
        }
        for key in allowed_keys:
            if key in cfg:
                if key == "artist_aliases" and isinstance(cfg[key], dict):
                    current[key] = _sanitize_aliases(cfg[key])
                else:
                    current[key] = cfg[key]

        raw_ready = str(current.get("spotify_ready_dir") or "").strip()
        current["spotify_ready_dir"] = normalize_path(raw_ready) if raw_ready else ""
        watched_in = list(current.get("watched_dirs", []) or [])
        if current["spotify_ready_dir"]:
            watched_in.append(current["spotify_ready_dir"])
        current["download_dir"], current["watched_dirs"] = _normalize_watched_dirs(
            current.get("download_dir", ""),
            watched_in,
        )
        _sanitize_cookie_settings(current)

        ensure_dirs(current)
        # Atomic write so concurrent HTTP threads can never read a truncated config.json
        fd, tmp_name = tempfile.mkstemp(dir=str(CONFIG_DIR), prefix=".config.", suffix=".tmp")
        try:
            with os.fdopen(fd, "w", encoding="utf-8") as fh:
                fh.write(json.dumps(current, indent=2))
            atomic_replace(tmp_name, CONFIG_FILE)
        finally:
            if os.path.exists(tmp_name):
                try:
                    os.unlink(tmp_name)
                except OSError:
                    pass
        global _CONFIG_CACHE_KEY, _CONFIG_CACHE_VAL
        try:
            st = CONFIG_FILE.stat()
            _CONFIG_CACHE_KEY = (str(CONFIG_FILE), st.st_mtime_ns, st.st_size, str(DEFAULT_DOWNLOAD_DIR))
            _CONFIG_CACHE_VAL = _copy_config(current)
        except OSError:
            _CONFIG_CACHE_KEY = None
            _CONFIG_CACHE_VAL = None
        return current
