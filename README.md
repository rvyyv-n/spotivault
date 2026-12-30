<div align="center">

<img src="images/local-vault-dark.png" alt="SpotiVault — Cross-platform local music manager & link downloader inside Spotify" width="100%">

# SpotiVault

**Cross-platform local music manager, streaming-link downloader, and AI metadata/artwork tagger inside Spotify.**

<p>
  <img src="https://img.shields.io/badge/platform-Windows%20%C2%B7%20macOS%20%C2%B7%20Linux-1C1C1E?style=flat-square" alt="Platform: Windows, macOS, Linux">
  <img src="https://img.shields.io/badge/Spicetify-2.46%2B-FA2D48?style=flat-square" alt="Spicetify 2.46+">
  <img src="https://img.shields.io/badge/companion-Python%20stdlib%20only-30D158?style=flat-square" alt="Zero-Dependency Python Companion">
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-MIT-5E5CE6?style=flat-square" alt="MIT License"></a>
</p>

</div>

---

## Demo

<div align="center">
  <img src="images/demo.webp" alt="SpotiVault demo: paste a link, inspect formats, auto AI-tag album and cover art, download, and play natively in Spotify" width="100%">
  <br><sub>Paste a link → inspect formats &amp; auto AI-tag with cover art → download → play natively in Spotify</sub>
</div>

---

## Gallery

<table>
  <tr>
    <td width="50%" align="center">
      <img src="images/local-vault-dark.png" alt="SpotiVault Tracks view in dark mode showing Spotify status and audio quality" width="100%">
      <br><sub><b>Tracks · Dark Mode</b> — Audio quality, Spotify sync badges &amp; instant search</sub>
    </td>
    <td width="50%" align="center">
      <img src="images/local-vault-tracks.png" alt="SpotiVault Tracks view in light mode" width="100%">
      <br><sub><b>Tracks · Light Mode</b> — Adapts cleanly to both dark and light Spicetify themes</sub>
    </td>
  </tr>
  <tr>
    <td width="50%" align="center">
      <img src="images/local-vault-album-dark.png" alt="SpotiVault Album Detail view" width="100%">
      <br><sub><b>Albums</b> — Unified multi-artist albums &amp; synced cover art</sub>
    </td>
    <td width="50%" align="center">
      <img src="images/local-vault-artist.png" alt="SpotiVault Artist page showing portrait, unified albums, and tracks" width="100%">
      <br><sub><b>Artists</b> — Artist portraits, discography &amp; lossless tags</sub>
    </td>
  </tr>
</table>

---

## Features

- **Streaming Link & YouTube Downloader:** Paste or drag-and-drop URLs from YouTube, Qobuz, Tidal, Apple Music, Deezer, Spotify, Amazon Music, Songlink, SoundCloud, or Bandcamp. Resolves full album tracklists and official cover art, matches playable streams with duration-aware scoring, and supports optional browser or `cookies.txt` YouTube auth.
- **Local Audio Drop & Import:** Drag-and-drop local audio files or entire album folders (`MP3`, `M4A`, `WAV`, `FLAC`, `AIFF`, `OGG`, `OPUS`). Shows source audio quality and imports as original, Spotify-native `M4A`/`MP3`, or archival + `M4A`.
- **Automatic AI Tagging & Cover Art:** Auto-tags downloads and dropped files using free cloud AI (Gemini, Groq, OpenRouter), local Ollama, or zero-key music databases (Genius, iTunes, Deezer, MusicBrainz). Embeds lossless tags and high-res square artwork — including pure-Python RIFF ID3v2.3 artwork inside `.wav` files.
- **Native Spotify Playback & Background Watcher:** Plays tracks in exact album/artist order via Spotify's `LocalFilesAPI`, auto-detects new files added to watched folders within seconds, provides cached WAV fallback preview for non-Spotify formats on Windows CEF, supports Back/Forward navigation, clickable local artists across Spotify, and OS-aware media-key skipping.
- **Zero-Dependency Companion:** Runs strictly on Python's standard library (`yt-dlp`, `ffmpeg`, and `ffprobe` for media) with a tiny SQLite index (`~100 KB`), auto-pruned Retina thumbnails, and zero idle frontend polling. Works with any Spicetify theme (or stock Spotify).

---

## Install

### Windows (PowerShell)
Requires [Spicetify](https://spicetify.app), Python 3, `yt-dlp`, and `ffmpeg` (`winget install Python.Python.3.13 yt-dlp.yt-dlp Gyan.FFmpeg` or `scoop install python yt-dlp ffmpeg`).

```powershell
git clone https://github.com/rvyyv-n/spotivault.git
cd spotivault
powershell -ExecutionPolicy Bypass -File .\install.ps1
```

**Windows installer flags:**
- `.\install.ps1 -Link` (`--link`) — create directory junctions instead of copying (no admin required)
- `.\install.ps1 -NoAgent` (`--no-agent`) — skip creating the background logon task for the companion server
- `.\install.ps1 -InstallDeps` (`--install-deps`) — auto-install missing Python / `yt-dlp` / `ffmpeg` via `winget`

### macOS & Linux
Requires [Spicetify](https://spicetify.app), Python 3, `yt-dlp`, and `ffmpeg` (`brew install yt-dlp ffmpeg` on macOS, or your distro package manager on Linux).

```bash
git clone https://github.com/rvyyv-n/spotivault.git
cd spotivault
chmod +x install.sh
./install.sh
```

**macOS / Linux installer flags:**
- `./install.sh --link` — symlink files instead of copying (ideal for live edits)
- `./install.sh --no-agent` — skip installing the background service (macOS LaunchAgent / Linux `systemd --user` unit)

> **Setup tip:** In **Spotify → Settings → Your Library → Local Files**, add your SpotiVault folder (default: `~/Music/Spotify Local Files` on macOS/Linux, `%USERPROFILE%\Music\Spotify Local Files` on Windows — changeable in SpotiVault → Settings). Installing SpotiVault never modifies your active Spicetify theme.

### Uninstall / Revert
**Windows (PowerShell):**
```powershell
powershell -ExecutionPolicy Bypass -File .\revert.ps1
```

**macOS / Linux:**
```bash
./revert.sh
```

---

## Credits
- Originally forked and split from [mujtaba-jpj/spicetify-local-vault-liquid-glass](https://github.com/mujtaba-jpj/spicetify-local-vault-liquid-glass) under the MIT License.
- Powered by [Spicetify](https://spicetify.app), [yt-dlp](https://github.com/yt-dlp/yt-dlp), and [FFmpeg](https://ffmpeg.org).
