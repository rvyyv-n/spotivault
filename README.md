<div align="center">

<img src="images/brand/logo.svg" alt="SpotiVault logo" width="84" height="84">

# SpotiVault

**Make Spotify's Local Files actually good.**

Import folders or paste streaming links for clean tags, cover art, album pages, and live lyrics.

<p>
  <a href="https://github.com/rvyyv-n/spotivault/actions/workflows/ci.yml"><img src="https://github.com/rvyyv-n/spotivault/actions/workflows/ci.yml/badge.svg" alt="CI status"></a>
  <img src="https://img.shields.io/badge/platform-Windows%20%C2%B7%20macOS%20%C2%B7%20Linux-181B18?style=flat-square" alt="Platform: Windows, macOS, Linux">
  <img src="https://img.shields.io/badge/Spicetify-2.46%2B-2EE671?style=flat-square" alt="Spicetify 2.46+">
  <img src="https://img.shields.io/badge/companion-Python%20stdlib%20only-30D158?style=flat-square" alt="Zero-Dependency Python Companion">
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-MIT-5E5CE6?style=flat-square" alt="MIT License"></a>
</p>

<p>
  <a href="#quick-start">Quick Start</a> ·
  <a href="#gallery">Gallery</a> ·
  <a href="#features">Features</a> ·
  <a href="#troubleshooting">Troubleshooting</a>
</p>

<br>

<img src="images/demo.webp" alt="SpotiVault demo: paste a link or search inline, auto-tag with cover art, download, and play natively in Spotify" width="100%">
<br><sub>Paste a link or search inline → inspect formats &amp; auto-tag with cover art → download → play natively in Spotify</sub>

</div>

## Why SpotiVault

- **Get music in:** Paste a link from YouTube, Qobuz, Tidal, Apple Music, Deezer, Spotify, SoundCloud, or Bandcamp, search inline, or drop local folders.
- **Play natively in Spotify:** Ordered album and artist queues, clickable local artists across Spotify, and live synced lyrics right from the bottom player bar.
- **Keep your archive tidy:** Automatic AI or free-database tagging, embedded cover art (even in WAV), FLAC + M4A pairing, and Wi-Fi QR transfer to your phone.

## Quick Start

### Requirements

| Dependency | Notes |
| --- | --- |
| Spotify Desktop + [Spicetify](https://spicetify.app) | Tested on Spotify 1.3.14+ and Spicetify 2.46+ |
| Python 3.10+ | Standard library only—zero pip packages installed |
| `yt-dlp` & `ffmpeg` (`ffprobe`) | `winget install Python.Python.3.13 yt-dlp.yt-dlp Gyan.FFmpeg` · `brew install yt-dlp ffmpeg` |

### 1. Clone and install

**Windows (PowerShell):**
```powershell
git clone https://github.com/rvyyv-n/spotivault.git
cd spotivault
powershell -ExecutionPolicy Bypass -File .\install.ps1
```

**macOS & Linux:**
```bash
git clone https://github.com/rvyyv-n/spotivault.git
cd spotivault
chmod +x install.sh
./install.sh
```

### 2. Enable Local Files in Spotify (required)

Open **Spotify → Settings → Your Library → Local Files**, turn on **Show Local Files**, and add your Local Vault folder:
- **Windows default:** `%USERPROFILE%\Music\Spotify Local Files`
- **macOS / Linux default:** `~/Music/Spotify Local Files`

> [!NOTE]
> If lossless FLAC or WAV tracks don't play in your Spotify build, use **Convert to M4A** on any album or selection—converted copies go to a separate Spotify-ready folder while your lossless archive stays untouched.

### 3. Open Local Vault

Restart or hard-reload Spotify (`Ctrl+Shift+R` / `Cmd+Shift+R`) and click **Local Vault** in the sidebar. Installing SpotiVault never modifies your active Spicetify theme.

<details>
<summary>Installer flags &amp; uninstall</summary>

**Windows (`install.ps1`)** — also accepts GNU-style `--link`, `--no-agent`, `--install-deps`:
- `-Link` — create directory junctions instead of copying (ideal for live edits; no admin required)
- `-NoAgent` — skip registering the background logon task
- `-InstallDeps` — auto-install missing Python, `yt-dlp`, or `ffmpeg` via `winget`

**macOS / Linux (`install.sh`):**
- `--link` — symlink files instead of copying
- `--no-agent` — skip installing the background service (LaunchAgent / `systemd --user`)

**Uninstall / Revert:**
```powershell
# Windows
powershell -ExecutionPolicy Bypass -File .\revert.ps1
```
```bash
# macOS & Linux
./revert.sh
```

</details>

## Gallery

<table>
  <tr>
    <td width="50%" align="center">
      <img src="images/local-vault-dark.png" alt="SpotiVault Tracks view in dark mode" width="100%">
      <br><sub><b>Tracks · Dark Mode</b> — Audio quality, Spotify readiness &amp; instant search</sub>
    </td>
    <td width="50%" align="center">
      <img src="images/local-vault-tracks.png" alt="SpotiVault Tracks view in light mode" width="100%">
      <br><sub><b>Tracks · Light Mode</b> — Adapts cleanly to stock Spotify and Liquid Glass</sub>
    </td>
  </tr>
  <tr>
    <td width="50%" align="center">
      <img src="images/local-vault-album-dark.png" alt="SpotiVault Album Detail view" width="100%">
      <br><sub><b>Albums</b> — Unified multi-artist albums, drag-to-reorder &amp; synced cover art</sub>
    </td>
    <td width="50%" align="center">
      <img src="images/local-vault-artist.png" alt="SpotiVault Artist page" width="100%">
      <br><sub><b>Artists</b> — Artist portraits, main-artist filter &amp; lossless tags</sub>
    </td>
  </tr>
</table>

## Features

### Adding & Downloading Music
- Paste or drop URLs from YouTube, Qobuz, Tidal, Apple Music, Deezer, Spotify, Amazon Music, Songlink, SoundCloud, or Bandcamp.
- Search YouTube, SoundCloud, and catalog metadata inline when you type a song or album name instead of a link.
- Drop local audio files or whole album folders (MP3, M4A, WAV, FLAC, AIFF, OGG, OPUS).
- Optional `-14 LUFS` loudness normalization on download or conversion without downgrading sample rate, bit depth, or artwork.

### Playback, Lyrics & Library Management
- Full-bleed live synced lyrics from Spotify's bottom-bar Lyrics button, with click-to-seek and automatic handoff on mixed playlists.
- Multi-source lyrics lookup across local `.lrc` sidecars, LRCLIB (including artist aliases for leaks), NetEase, and lyrics.ovh, plus a built-in `.lrc` editor.
- Convert albums or selections to M4A/MP3 asynchronously while collapsing matching FLAC + M4A pairs into one library entry.
- Drag-to-reorder album tracklists with multi-disc dividers, main-artist filtering with a Features toggle, and clickable local artists across Spotify.

### Tagging & Power Tools
- Auto-tag messy tracks and pull high-resolution cover art using Gemini, Groq, OpenRouter, local Ollama, or free databases (Genius, iTunes, Deezer, MusicBrainz).
- Embed lossless tags and square cover art directly inside WAV files without touching the audio samples.
- Built-in Local Preview mini-player with mutual Spotify auto-pause, Track Technical Inspector, and side-by-side Duplicate Resolver.
- Opt-in Wi-Fi Send to Phone: generate a temporary local-network QR code to transfer any track or album ZIP straight to your phone.

## How It Works & Privacy

SpotiVault runs three lightweight pieces locally on your machine:

```text
Spotify Sidebar App & Quick-Drop Extension  <──>  Local Companion (127.0.0.1:48721)  <──>  Your Folders, yt-dlp & FFmpeg
```

- **Local-only background service:** The installer registers a background companion (`SpicetifyLocalVaultCompanion` on Windows, LaunchAgent on macOS, `systemd --user` on Linux) bound strictly to `127.0.0.1:48721`—never exposed to your network unless you explicitly open a temporary Wi-Fi QR transfer.
- **Zero telemetry:** Nothing phones home. Outbound requests happen only for URLs you download, lyrics lookups, free metadata/artwork searches, an AI provider API key you configure in Settings, or a cached (24h TTL) GitHub Releases version check when you open Settings or return to the app.

## Reference & Help

<details>
<summary>Configuration (AI tagging, YouTube cookies &amp; output folders)</summary>

Open **Local Vault → ⋯ → Settings** to configure:
- **Folders:** Watched music directories, download directory, and an optional separate Spotify-ready M4A output folder.
- **Downloads & Cookies:** Default audio format, optional `-14 LUFS` normalization, and YouTube authentication (`None`, browser cookies, or Netscape `cookies.txt`).
- **AI & Tagging:** Choose a free cloud provider (Gemini, Groq, OpenRouter), local Ollama, or zero-key music databases only. Config and SQLite index live in `~/.config/spicetify-local-vault/`.

</details>

<details id="troubleshooting">
<summary>Troubleshooting</summary>

- **Companion shows offline:** Check `http://127.0.0.1:48721/api/health` in your browser. On Windows, restart the `SpicetifyLocalVaultCompanion` scheduled task; on macOS/Linux, reload the LaunchAgent or `spicetify-local-vault.service`.
- **Tracks don't play in Spotify:** Confirm the folder is added under **Spotify → Settings → Local Files** (use the Sync Doctor banner if shown). If lossless FLAC/WAV files won't play on your Spotify build, click **Convert to M4A**.
- **YouTube downloads fail with sign-in / bot errors:** Enable YouTube cookies in **Settings → Downloads & Cookies**. On Windows, Chrome and Edge lock their cookie database—use **Firefox** or export a Netscape `cookies.txt` file.
- **Changes don't appear after updating:** Run `spicetify apply -n` and press `Ctrl+Shift+R` (`Cmd+Shift+R` on macOS) inside Spotify to clear cached custom-app files.

</details>

<details>
<summary>Keyboard shortcuts</summary>

| Shortcut | Action |
| --- | --- |
| `/` or `Ctrl+F` / `Cmd+F` | Focus library search |
| `Ctrl+V` / `Cmd+V` | Quick-inspect a copied music URL in Add Music |
| `Space` | Play or pause Local Preview |
| `Ctrl+A` / `Cmd+A` | Select all visible tracks |
| `Delete` | Move selected tracks to Recycle Bin / Trash |
| `Esc` | Close active modal, menu, or search |

</details>

<details>
<summary>Development &amp; architecture</summary>

SpotiVault has zero third-party Python dependencies and zero frontend build step:

```text
spotivault/
├── local-vault-companion/       # Python stdlib HTTP server, SQLite index, watcher, yt-dlp/ffmpeg, AI, lyrics & QR
├── spicetify-apps/local-vault/  # Modular Spicetify CustomApp (index, api-and-spotify, ui-primitives, modals, add-music)
├── spicetify-extensions/        # Global URL drop, clickable local artists, skip recovery & bottom-bar Lyrics button
├── images/                      # Brand logo SVG, demo WebP & gallery screenshots
├── docs/roadmap.md              # Completed passes & history
├── tests/                       # Python unit tests + Node frontend bundle & perf suite
└── install.{ps1,sh} / revert.{ps1,sh}
```

Run the test suites:
```bash
python -m unittest discover -s tests
node tests/test_frontend_perf.mjs
```

</details>

## Disclaimer & Credits

Use SpotiVault only with audio and content you have the right to download and store locally, and respect platform terms and copyright laws.

Originally forked and split from [mujtaba-jpj/spicetify-local-vault-liquid-glass](https://github.com/mujtaba-jpj/spicetify-local-vault-liquid-glass). Powered by [Spicetify](https://spicetify.app), [yt-dlp](https://github.com/yt-dlp/yt-dlp), [FFmpeg](https://ffmpeg.org), and [LRCLIB](https://lrclib.net). Licensed under the [MIT License](LICENSE).
