# Roadmap — SpotiVault

Active backlog and handoff for standalone **SpotiVault**.

## Completed & Verified

- **Core SpotiVault Engine & Cross-Platform Baseline (Phase 1)**
  - Native Spotify Local Files playback & strict album/artist queue ordering, OS-aware media-key/skip handling, clickable local artists across bottom bar / right pane / playlists, Back/Forward sub-route history, Unicode `normKey` & Windows path helpers.
  - Hybrid AI metadata cleanup (Gemini, Groq, OpenRouter, local Ollama) + Genius/iTunes/Deezer/MusicBrainz lookup, multi-artist indexing, artist portraits, Singles separation, unified multi-artist albums & cover art, native RIFF ID3v2.3 `APIC` WAV embedding, drag-and-drop file/folder import, zero SQLite FD leaks.
  - Full Windows, macOS, and Linux companion backend (`platform_utils.py`, zero external Python deps), YouTube cookies (`none` | `browser` | `file`) + retry fallback, cross-platform streaming link resolver (Qobuz, Tidal, Apple Music, Deezer, Spotify, Amazon Music, Songlink) with duration-aware matching, cached WAV preview fallback for Windows CEF, fast Windows 11 Explorer picker + inline path entry, lightweight 3s stat-only background folder watcher + focus refresh, and cross-platform installers (`install.ps1` / `install.sh` / `revert.ps1` / `revert.sh`).

---

## Active & Queued Passes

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
