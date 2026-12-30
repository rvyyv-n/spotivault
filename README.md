<div align="center">

<img src="images/brand/logo.svg" alt="SpotiVault logo" width="84" height="84">

# SpotiVault

**Your local music vault, streaming-link downloader, AI metadata tagger, and live synced lyrics engine—built natively inside Spotify.**

<p>
  <img src="https://img.shields.io/badge/platform-Windows%20%C2%B7%20macOS%20%C2%B7%20Linux-181B18?style=flat-square" alt="Platform: Windows, macOS, Linux">
  <img src="https://img.shields.io/badge/Spicetify-2.46%2B-2EE671?style=flat-square&logoColor=0B0E0C" alt="Spicetify 2.46+">
  <img src="https://img.shields.io/badge/companion-Python%20stdlib%20only-30D158?style=flat-square" alt="Zero-Dependency Python Companion">
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-MIT-5E5CE6?style=flat-square" alt="MIT License"></a>
</p>

<p>
  <a href="#features">Features</a> ·
  <a href="#gallery">Gallery</a> ·
  <a href="#install">Install</a> ·
  <a href="#keyboard-shortcuts">Shortcuts</a> ·
  <a href="#architecture">Architecture</a>
</p>

<br>

<img src="images/local-vault-dark.png" alt="SpotiVault — Cross-platform local music manager inside Spotify" width="100%">

</div>

---

## Demo

<div align="center">
  <img src="images/demo.webp" alt="SpotiVault demo: paste a link, inspect formats, auto AI-tag album and cover art, download, and play natively in Spotify" width="100%">
  <br><sub>Paste a link or search inline → inspect formats &amp; auto AI-tag with cover art → download → play natively in Spotify</sub>
</div>

---

## Features

### Streaming-Link Downloader & Inline Search
- **Multi-platform link resolution:** Paste or drag-and-drop URLs from YouTube, Qobuz, Tidal, Apple Music, Deezer, Spotify, Amazon Music, Songlink, SoundCloud, or Bandcamp. Resolves full album tracklists and official cover art, then matches playable streams with duration-aware scoring.
- **Inline Add Music search & clipboard detection:** Type any song or album name directly in **Add** to search YouTube, SoundCloud, and catalog metadata inline—or click the subtle clipboard chip whenever a supported music URL is copied.
- **YouTube auth & loudness normalization:** Optional browser or Netscape `cookies.txt` YouTube auth with retry fallback, plus optional `-14 LUFS` `ffmpeg` loudness normalization preserving source sample rate, bit depth, and cover art.

### Local Library, Conversion & Spotify Integration
- **Native Spotify playback & ordered queues:** Plays local albums, artists, and tracks in exact order through Spotify's `LocalFilesAPI`, with clickable local artists across the bottom bar, right pane, and playlists, Back/Forward route history, and OS-aware media-key/skip recovery.
- **1-click Album / Bulk M4A conversion & lossless pairing:** Convert FLAC/WAV albums asynchronously into a separate Spotify-ready output folder (keeping archival lossless files untouched). Matching FLAC + M4A pairs collapse into one clean library entry that syncs tag and artwork edits to both files.
- **Spotify Local Files Sync Doctor & readiness column:** Compares your watched folders against Spotify's Local Files configuration and surfaces a dismissible setup banner with 1-click path copy when folders diverge.
- **Drag-and-drop import & album organization:** Drop local files or whole album folders (`MP3`, `M4A`, `WAV`, `FLAC`, `AIFF`, `OGG`, `OPUS`), drag-to-reorder album tracklists with multi-disc dividers (`Disc 1` / `Disc 2`), and keep the Artists tab focused on main/album artists with an optional `Features` toggle.

### Spotify-Native Live Synced Lyrics
- **Bottom-bar Lyrics button for local files:** Restores a native-styled Lyrics microphone button right next to Queue whenever a local track plays, opening a full-bleed synced lyrics view with click-to-seek, intro dots, and instant verse snap.
- **0ms pre-warm & mixed-playlist handoff:** Silently pre-warms lyrics when a local track starts (plus next-track lookahead) so opening Lyrics is instantaneous, and hands off automatically between Spotify's `/lyrics` and Local Vault's `/local-vault/lyrics` on mixed playlists.
- **Multi-source fallback for releases & leaks:** Checks local sidecar `.lrc` files first, then falls back in parallel across **LRCLIB** (with community artist aliases and relaxed leak-edit matching), **NetEase Cloud Music**, and **lyrics.ovh**—auto-saving `.lrc` sidecars for instant offline reload, with a built-in `.lrc` editor and 1-click Genius search for rare demos.

### AI Metadata, Cover Art & Power Tools
- **Hybrid AI & zero-key tagging:** Auto-clean messy titles, artists, albums, track numbers, and high-res cover art using Gemini, Groq, OpenRouter, local Ollama, or free music databases (Genius, iTunes, Deezer, MusicBrainz).
- **Pure-Python native WAV artwork:** Writes standard RIFF `id3 ` chunks (ID3v2.3 UTF-16 tags + `APIC` JPEG) directly into `.wav` files bit-exact without touching PCM audio samples.
- **Custom Local Preview mini-player:** Floating mini-player with hover-swelling scrubber, queue Prev/Next, mutual auto-pause with Spotify's player, active equalizer row highlight, and cached WAV preview fallback for Windows CEF.
- **Wi-Fi Send to Phone (QR), Inspector & Duplicate Resolver:** Generate an ephemeral local-network QR code (pure stdlib SVG) to send any track or album ZIP straight to your phone, inspect technical audio/Spotify diagnostics, and compare duplicates side-by-side across folders and formats.

---

## Gallery

<table>
  <tr>
    <td width="50%" align="center">
      <img src="images/local-vault-dark.png" alt="SpotiVault Tracks view in dark mode" width="100%">
      <br><sub><b>Tracks · Dark Mode</b> — Audio quality, Spotify readiness &amp; instant search</sub>
    </td>
    <td width="50%" align="center">
      <img src="images/local-vault-tracks.png" alt="SpotiVault Tracks view in light mode" width="100%">
      <br><sub><b>Tracks · Light Mode</b> — Adapts cleanly to both stock Spotify and Liquid Glass</sub>
    </td>
  </tr>
  <tr>
    <td width="50%" align="center">
      <img src="images/local-vault-album-dark.png" alt="SpotiVault Album Detail view" width="100%">
      <br><sub><b>Albums</b> — Unified multi-artist albums, drag-to-reorder &amp; synced cover art</sub>
    </td>
    <td width="50%" align="center">
      <img src="images/local-vault-artist.png" alt="SpotiVault Artist page" width="100%">
      <br><sub><b>Artists</b> — Artist portraits, main-artist filtering &amp; lossless tags</sub>
    </td>
  </tr>
</table>

---

## Install

### Windows (PowerShell)
Requires [Spicetify](https://spicetify.app), Python 3, `yt-dlp`, and `ffmpeg` (`winget install Python.Python.3.13 yt-dlp.yt-dlp Gyan.FFmpeg` or `scoop install python yt-dlp ffmpeg`).

```powershell
git clone https://github.com/rvyyv-n/spotivault.git
cd spotivault
powershell -ExecutionPolicy Bypass -File .\install.ps1
```

**Installer flags:**
- `.\install.ps1 -Link` (`--link`) — create directory junctions instead of copying (ideal for live edits; no admin required)
- `.\install.ps1 -NoAgent` (`--no-agent`) — skip registering the background logon Scheduled Task
- `.\install.ps1 -InstallDeps` (`--install-deps`) — auto-install missing Python / `yt-dlp` / `ffmpeg` via `winget`

### macOS & Linux
Requires [Spicetify](https://spicetify.app), Python 3, `yt-dlp`, and `ffmpeg` (`brew install yt-dlp ffmpeg` on macOS, or your distro package manager on Linux).

```bash
git clone https://github.com/rvyyv-n/spotivault.git
cd spotivault
chmod +x install.sh
./install.sh
```

**Installer flags:**
- `./install.sh --link` — symlink files instead of copying
- `./install.sh --no-agent` — skip installing the background service (macOS LaunchAgent / Linux `systemd --user` unit)

> [!TIP]
> In **Spotify → Settings → Your Library → Local Files**, add your Local Vault folder (default: `~/Music/Spotify Local Files` on macOS/Linux, `%USERPROFILE%\Music\Spotify Local Files` on Windows—configurable in **Local Vault → Settings**). Installing SpotiVault never modifies your active Spicetify theme.

### Uninstall / Revert

```powershell
# Windows (PowerShell)
powershell -ExecutionPolicy Bypass -File .\revert.ps1
```

```bash
# macOS & Linux
./revert.sh
```

---

## Keyboard Shortcuts

| Shortcut | Action |
| --- | --- |
| `/` or `Ctrl+F` / `Cmd+F` | Focus library search |
| `Ctrl+V` / `Cmd+V` | Quick-inspect a copied music URL in Add Music |
| `Space` | Play / pause Local Preview (scoped cleanly so it won't clash with Spotify playback) |
| `Ctrl+A` / `Cmd+A` | Select all visible tracks |
| `Delete` | Move selected tracks to Recycle Bin / Trash (with in-app confirmation) |
| `Esc` | Close active modal, menu, or search |

---

## Architecture

SpotiVault runs with **zero external Python packages** and **zero frontend bundler**:

```text
spotivault/
├── local-vault-companion/       # Python stdlib HTTP server (127.0.0.1:48721)
│   ├── server.py                # REST API, range audio streaming & 3s stat-only watcher
│   ├── library_index.py         # Non-blocking ffprobe scan, SQLite index & FLAC+M4A pairing
│   ├── media_engine.py          # yt-dlp downloads, async ffmpeg conversion, WAV ID3v2 art & preview cache
│   ├── link_resolver.py         # Cross-platform catalog link resolver (Qobuz, Tidal, Apple, Spotify, etc.)
│   ├── metadata_ai.py           # Hybrid AI (Gemini/Groq/OpenRouter/Ollama) & music DB lookup
│   ├── lyrics.py                # Parallel LRCLIB + NetEase + lyrics.ovh fetcher & sidecar .lrc engine
│   ├── qr_transfer.py           # Pure-stdlib ISO/IEC 18004 QR SVG encoder & ephemeral LAN file/ZIP server
│   ├── config.py                # Persistent config & Spotify Local Files Sync Doctor
│   └── platform_utils.py        # Windows/macOS/Linux tool resolution, locked-file retries & pickers
├── spicetify-apps/local-vault/  # Modular Spicetify CustomApp (native manifest.json subfiles)
│   ├── index.js                 # Main app shell & Library views (Tracks, Albums, Artists, Folders)
│   ├── api-and-spotify.js       # Companion client, paginated Spotify index & route history
│   ├── ui-primitives.js         # Memoized TrackRow, LiveLyricsView, PreviewMiniPlayer & menus
│   ├── modals.js                # Tabbed Settings, Tag Editor, AI Review, QR, Lyrics, Inspector & Dupes
│   ├── add-music.js             # Inline search, URL inspection, drag-drop staging & download queue
│   ├── style.css                # Adaptive dark/light styling (Liquid Glass & stock Spotify)
│   └── manifest.json            # Spicetify CustomApp manifest & subfiles order
├── spicetify-extensions/
│   └── local-vault-quickdrop.js # Global URL drop, clickable local artists, skip recovery & Lyrics button
├── images/                      # Brand logo SVG, demo WebP & gallery screenshots
├── docs/roadmap.md              # Completed passes & engineering history
├── tests/                       # 66 Python unit tests + Node frontend bundle & perf suite
└── install.{ps1,sh} / revert.{ps1,sh}
```

### Verification

```bash
python -m unittest discover -s tests
node tests/test_frontend_perf.mjs
```

---

## Credits
- Originally forked and split from [mujtaba-jpj/spicetify-local-vault-liquid-glass](https://github.com/mujtaba-jpj/spicetify-local-vault-liquid-glass) under the MIT License.
- Powered by [Spicetify](https://spicetify.app), [yt-dlp](https://github.com/yt-dlp/yt-dlp), [FFmpeg](https://ffmpeg.org), and [LRCLIB](https://lrclib.net).
