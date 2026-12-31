# Roadmap — SpotiVault

Active backlog and handoff for standalone **SpotiVault**.

## Completed & Verified

- **Core SpotiVault Engine & Cross-Platform Baseline (Phase 1)**
  - Native Spotify Local Files playback & strict album/artist queue ordering, OS-aware media-key/skip handling, clickable local artists across bottom bar / right pane / playlists, Back/Forward sub-route history, Unicode `normKey` & Windows path helpers.
  - Hybrid AI metadata cleanup (Gemini, Groq, OpenRouter, local Ollama) + Genius/iTunes/Deezer/MusicBrainz lookup, multi-artist indexing, artist portraits, Singles separation, unified multi-artist albums & cover art, native RIFF ID3v2.3 `APIC` WAV embedding, drag-and-drop file/folder import, zero SQLite FD leaks.
  - Full Windows, macOS, and Linux companion backend (`platform_utils.py`, zero external Python deps), YouTube cookies (`none` | `browser` | `file`) + retry fallback, cross-platform streaming link resolver (Qobuz, Tidal, Apple Music, Deezer, Spotify, Amazon Music, Songlink) with duration-aware matching, cached WAV preview fallback for Windows CEF, fast Windows 11 Explorer picker + inline path entry, lightweight 3s stat-only background folder watcher + focus refresh, and cross-platform installers (`install.ps1` / `install.sh` / `revert.ps1` / `revert.sh`).

---

## Completed Passes (v1)

### Pass 1 — SpotiVault UI & QoL Improvements

#### Bundle 1 — Playback & Conversion Friction (Do First)
- [x] **1-click Convert Album & Bulk Selection to M4A / MP3:** Convert an entire FLAC/lossless album from the album header/menu or multi-track selection asynchronously with live progress, plus an inline prompt banner on non-native/FLAC albums.
- [x] **Separate Spotify-ready M4A output folder:** Save converted M4A files into a dedicated Spotify-ready directory (default `<download_dir>/<Artist>/<Album>/`, with optional override in Settings) rather than next to archival FLACs, keeping lossless catalogs untouched.
- [x] **Smart FLAC + M4A pair deduplication:** When both a lossless archive folder and a Spotify-ready M4A folder are watched, collapse matching FLAC/M4A pairs into a single library entry (preferring Spotify-native playback while syncing tag/artwork edits to both files and surfacing lossless archive status).
- [x] **Spotify Local Files Sync Doctor:** Compare watched folders against Spotify's configured Local Files folders (parsed from Spotify `prefs`) and display a dismissible setup banner naming missing folders with a 1-click path copy when they diverge.
- [x] **Smart Spotify column when Cloud Import beta isn't rolled out:** When Spotify's `LibraryUserCustomization` rollout flags are off for the account, repurpose the column to show actual playback readiness (Ready in Spotify / Folder not in Spotify / Needs M4A conversion) instead of dead idle/hover Upload pills.

#### Bundle 2 — Add Music Search & Liquid Glass Preview Player
- [x] **In-app search in Add Music:** When input isn't a URL, search YouTube, SoundCloud, and catalog metadata inline (displaying cover art, artist, duration, and single/album match) instead of failing with `not a valid URL`, plus a subtle clipboard-link chip when a supported music URL is copied.
- [x] **Custom Liquid Glass Local Preview mini-player:** Replace the raw Chromium `<audio controls>` widget with a custom floating mini-player (Play/Pause, Prev/Next across the preview queue, hover-swelling scrubber, volume control, mutual auto-pause with Spotify's main player, active equalizer highlight on the previewing track row, and 1-click Convert to M4A when previewing FLACs).

#### Bundle 3 — Visual & Layout Polish
- [x] **Tabbed Settings modal with sticky footer:** Fixed header + sticky Save/Cancel footer with segmented tabs (**Folders**, **Downloads & Cookies**, **AI & Tagging**, **Storage**) and auto-hidden scrollbars.
- [x] **Album & Artist page polish:** Hide the redundant Album column inside album detail views; add Shuffle, quick Edit/Playlist actions, and subtle cover-tinted hero gradients; show track count and format hint on album cards; optional folding of 1-track self-titled files into Singles; spring reveal animations on modals and context menus.
- [x] **Actionable empty states:** Distinguish an empty library (onboarding actions for Add Music and Watch Folder) from no filter/search matches (1-click Clear Filters).

#### Bundle 4 — Power QoL
- [x] **Wi-Fi Send to Phone (QR transfer):** Opt-in temporary LAN download link + QR code on any track or album (single file or album ZIP, ephemeral token expiring after transfer/timeout).
- [x] **Drag-to-reorder album tracklists & multi-disc dividers:** Reorder tracks inside an album page and batch-save `track_number` tags in one click, plus Disc 1 / Disc 2 section headers.
- [x] **Synced lyrics (`.lrc`) support:** Fetch via LRCLIB (free, no API key, stdlib HTTP) or attach local sidecar `.lrc` files for local/unreleased tracks.
- [x] **Optional loudness normalization (`-14 LUFS`):** Optional `ffmpeg` loudness normalization on download/convert so leaks and YouTube rips match Spotify's streaming catalog volume.
- [x] **Keyboard shortcuts, Track Technical Inspector, & side-by-side Duplicate Resolver:** `/` or `Ctrl+F` search, `Ctrl+V` quick-inspect URL, `Ctrl+A`, `Delete`, `Space` (preview); compact Track Details drawer (codec, bit depth/sample rate, path, cover resolution, Spotify match diagnostics); side-by-side duplicate comparison across folders/formats.

### Pass 2 — Modularize Frontend (`spicetify-apps/local-vault/index.js`)
- [x] **Goal:** Split `spicetify-apps/local-vault/index.js` (~8.5k lines) into clean, focused modules using Spicetify CustomApp native `manifest.json` `subfiles` (zero bundler/build step required):
  - `api-and-spotify.js` (companion API client, `LocalFilesAPI` / `LibraryUserCustomization` integration, playback & history helpers)
  - `ui-primitives.js` (Portal, icons, artwork helpers, GlassSelect, OverflowMenu, comboboxes, context menu, memoized `TrackRow`)
  - `modals.js` (`TagEditorModal`, `AiCleanupModal`, `ArtistPhotoModal`, `ArtistMergeModal`, `SettingsModal`)
  - `add-music.js` (`AddMusicView`: URL inspection, streaming link preview card, drag-and-drop import staging, download queue)
  - `index.js` (library views: Tracks, Albums, Artists, Folders, and main app shell)
- **Acceptance checks:** `node --check` on every module, `node tests/test_frontend_perf.mjs` passes (including exact Spicetify `manifest.json` `subfiles` concatenation check).

### Pass 3 — Backend Performance, Concurrency & Resilience
- [x] **Backend perf:** Run `ffprobe` scanning outside the SQLite write lock with batch upsert, reuse a shared SSL context, and eliminate Windows IPv6 fallback delay when probing local Ollama.
- [x] **Concurrency & Windows file-lock safety:** Remove duplicate metadata flush thread, guard cache/rate-limit state under one lock, add retry-with-backoff helper for locked files, and fix art-cache eviction when fast rewrites keep identical timestamps.
- [x] **Frontend perf & pagination:** Skip heavy backdrop blur on flat controls when Liquid Glass isn't active and paginate Spotify imported/synced library fetches past the 1,000-track cap.
- [x] **Cleanup & resilience:** Replace fragile hashed/English-only Quick-Drop selectors and replace native browser `confirm()` popups with in-app confirmation modals.

### Post-Pass Polish & Spotify-Native Live Synced Lyrics (Completed & Live)
- [x] **Spotify-native Live Synced Lyrics (`/local-vault/lyrics`):** Injects a native-identical Lyrics mic button into Spotify's Now Playing bar for local files, renders full-bleed synced lyrics with click-to-seek, intro dots, and smooth scrolling, and hands off seamlessly between `/lyrics` and `/local-vault/lyrics` on mixed playlists.
- [x] **Fast multi-source auto-fallback & 0ms pre-warm:** Background pre-warming on track start + next-track lookahead into an in-memory cache; parallelized fallback across LRCLIB (with community artist aliases like `Kanye West` ↔ `Ye` and relaxed leak-edit duration matching), NetEase Cloud Music, and `lyrics.ovh`, plus auto-saving `.lrc` sidecars and 1-click Search Genius links.
- [x] **Post-apply UI & ergonomics polish:** Main/album artists filter in Artists tab (`Features` toggle), borderless Album/Artist heroes, centered Track Inspector modal, calm plain `Ready` column text, native `Local Vault` UI branding, full-width responsive scaling at 90% zoom, and fix for blank player-bar clicks triggering the artist chooser.
- [x] **OS theme signal & branding:** Exposed OS `system_theme` in `/api/health` for companion theme integration, added the N2 Crate Stack vector logo (`images/brand/logo.svg`), and restructured `README.md` for quick-start flow and privacy clarity.

---

## Completed Passes (v1) (v2)

> **Suggested leads:** Build with Gemini Neon High; independent pre-PR review with Claude Opus 5.5 High or Gemini Neon XHigh. Keep companion strictly Python stdlib only and frontend zero-bundler (`manifest.json` `subfiles`).

### v2 Pass 1 — CI, Releases & Passive Update Notice
- [x] **GitHub Actions CI (`.github/workflows/ci.yml`):** Run `python -m py_compile` across `local-vault-companion/*.py`, `python -m unittest discover -s tests`, `node --check` on all `.js` files, and `node tests/test_frontend_perf.mjs` across a Windows, macOS, and Linux matrix on every push and PR.
- [x] **Passive GitHub Releases update notice:** Add a cached (24h TTL) `/api/update-check` endpoint queried only when opening Settings or on focus (zero idle polling) comparing the local version against the latest GitHub Release—needed because Spicetify Marketplace cannot update the Python companion service. Show a quiet update banner + copyable update command in Settings.
- [ ] **Release & media polish (`v1.0.0`):** Compress `images/demo.webp` under 2 MB for fast GitHub rendering and verify installers/manifest ahead of tagging `v1.0.0`; add a Live Lyrics screenshot to `images/` and `README.md` (pending user capture so live Spotify playback stays untouched).
- **Acceptance checks:** CI workflow YAML valid; unit tests cover update-check caching/offline fallback; zero idle network traffic; full backend + frontend suites green.

### v2 Pass 2 — Deep Performance & Scaling
- [x] **Windowed track-list & grid virtualization:** Virtualize `renderTrackTable()` (auto-enabled for >100 rows when not reordering/disc-grouped, covering Tracks, Singles, and large Artist pages) against Spotify CEF's actual scroll viewport (`overflowY` ancestor, not `window`) so only ~35–45 rows mount at once while preserving `React.memo` `TrackRow`, selection, keyboard shortcuts, and `O(1)` Spotify index lookups. Extract memoized `AlbumCard` / `ArtistCard` and row-window large Albums/Artists grids (>120 cards).
- [x] **Zero-payload library refresh (`ETag` / `304`), `gzip` cache & module-level frontend cache:**
  - Serve `ETag` backed by `library_version` on `GET /api/library` and honor `If-None-Match` (`304 Not Modified`), exposing `ETag` and allowing `If-None-Match` in CORS with `Cache-Control: no-cache`.
  - Pre-serialize compact JSON + `gzip` bytes alongside the snapshot cache (~6x–8x smaller 200 payloads) and stop lazy `GET /api/artist-artwork/<name>` auto-fetches from calling `INDEX._invalidate_cache()` (which would bust `ETag`s while browsing Artists).
  - Store the frontend library snapshot + `ETag` + `library_version` in module memory (surviving Spicetify route unmounts, fixing double `readCachedLibrary()` on mount) and make `sessionStorage` caching quota-safe & idle-deferred above ~4,000 tracks.
- [x] **Companion startup orphan cleanup & fast startup:**
  - Sweep stale leftover temp files in `staging/`, `preview-cache/` (handled explicitly since it lives inside `staging/`), and `%TEMP%/spotivault-qr-*` (`max_age_seconds=0` at boot) on startup without touching active downloads or recent staging batches.
  - Run `detect_tool_versions()` in parallel off the startup critical path so the HTTP server binds in `<200ms` instead of blocking 6–8s on Windows `yt-dlp.exe` cold unpack.
  - Cap `warm_artwork_cache(max_items=24)` properly (`targets[:max_items]`) and scan `art-cache/` once in `prune_art_cache()` before checking `custom-*.jpg`.
- [x] **Idle daemon CPU & watcher efficiency (`config.py`, `library_index.py`, `server.py`):**
  - Cache `load_config()` by `(path, mtime_ns, size)` and run Spotify `prefs` discovery + `ensure_dirs()` lazily (eliminating ~7 ms/call prefs-glob + `mkdir` work running every 3s while idle).
  - Switch folder watcher & directory discovery from `os.walk` + per-file `os.stat` to `os.scandir()` (reading NTFS metadata without extra `stat` syscalls), deduplicate nested watched roots, and add adaptive watcher backoff (3s active → 8–10s idle).
- [x] **Backend 5k–15k scaling, SQLite indexes & write-lock fixes (`library_index.py`, `metadata_ai.py`, `server.py`, `media_engine.py`):**
  - Speed up `get_library_snapshot()` ~10x–20x at 10k+ tracks: precompile regexes, O(1) memoized alias lookup + cached `split_artist_parts`, artist-inverted album merge (replacing O(A²) pairs), and single `os.scandir(ART_CACHE_DIR)` portrait stat pass.
  - Replace `GET /api/lyrics/lookup` full snapshot load + O(N) scan with an indexed SQLite lookup (`idx_tracks_title_nocase`), plus `idx_tracks_has_artwork`.
  - Fix O(K×N) pair-map rebuilds + repeated artwork fetches in `batch_update_tracks()` / `apply_metadata_edits()` and move `commit_staged_import()` `ffprobe` calls out of `self._lock` into `ThreadPoolExecutor`.
  - Bound long-running daemon caches (`_LockedDict`, `_LRCLIB_MISS_CACHE`, `_PREVIEW_KEY_LOCKS`), reuse shared SSL context in `_search_catalog_itunes()`, avoid double SQLite lookup + `.tmp.jpg` race in `/api/artwork/<id>`, and stop `stage_uploaded_audio()` from walking `staging/` on every uploaded file.
- [x] **Frontend hot paths, Live Lyrics CPU & Quick-Drop CEF polish (`ui-primitives.js`, `api-and-spotify.js`, `index.js`, `local-vault-quickdrop.js`, `style.css`):**
  - Cache static `Icon` SVG path trees once (eliminating ~65 wasted React element allocations per icon) and replace `SafeArt`'s `useEffect` reset with derived state.
  - Add an ASCII fast path to `normKey()`, precompute per-track search/norm metadata once per library load, sort with a cached `Intl.Collator`, gate inactive-tab memos & `resolvedByTrackId` deps, add a reverse `trackBySpotifyUri` map + cached missing-folder set, and reuse `resolvedByTrackId` in `playInSpotifyContext()` (eliminating 10k matches on play).
  - Fix `LiveLyricsView` to track `activeIdx` (~0.3Hz) instead of `posMs` (20Hz full re-renders) with pause-aware scheduling (zero 60Hz rAF spin while paused) and fix `__LV_LYRICS_CACHE__` eviction (`while` instead of `if`).
  - Decouple `checkConnection()` so `loadSpotifyLocalIndex()` does not head-of-line block initial render; scope Quick-Drop's global `:has()` playlist rule to `:hover`, guard click `getBoundingClientRect` sweeps to the Now Playing bar, debounce lyrics pre-warm on rapid skips, and fix `.lv-nav-chip` hardcoded blur + universal `* { font-family }`.
- **Acceptance checks:** Unit tests covering `ETag`/`304` + CORS headers + `gzip` + invalidation, `load_config()` mtime cache, `os.scandir()` watcher + nested root dedup, non-blocking startup & bounded `warm_artwork_cache`, indexed `/api/lyrics/lookup`, batch-edit pair-map & `commit_staged_import` lock safety, startup orphan cleanup safety, and frontend tests in `tests/test_frontend_perf.mjs` covering table/grid virtualization, module-level cache + `sessionStorage` cap, `normKey` ASCII parity, `Icon` path caching, and `LiveLyricsView` pause/index behavior.

### v2 Pass 3 — High-Leverage Local Library Features
- [x] **YouTube chapter auto-splitter:** Detect chaptered videos during Add Music URL inspection (`yt-dlp` chapter metadata) and allow 1-click splitting into individual tagged album tracks via `ffmpeg` (with editable chapter titles, track numbers, and shared album artwork before downloading).
- [x] **Bulk "Pre-fetch Missing Lyrics":** Rate-limited background lyrics job accessible from Album `⋯`, Artist `⋯`, and Library `⋯` menus (with live progress/cancel matching `ConversionManager`) that fills `.lrc` sidecars offline via the multi-source lyrics chain.
- [x] **Live Lyrics timing offset nudge (`±0.5s`):** Subtle inline `-0.5s / +0.5s` offset adjuster inside Live Lyrics to shift early/late leak/edit timestamps live during playback and persist the shifted `.lrc` sidecar in one click.
- **Acceptance checks:** Unit tests for chapter parsing/split command generation, bulk lyrics job lifecycle/cancel/rate-limiting, and LRC timestamp shifting (clamping at `00:00.00`); `node --check` + `tests/test_frontend_perf.mjs` green.
