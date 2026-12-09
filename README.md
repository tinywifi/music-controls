# music-controls

A [Sunbird](https://github.com/sunbird-tools/sunbird) plugin that puts music controls and synced lyrics above your account at the bottom of the channel list, for Spotify, Jellyfin or Cider. Ported from Equicord's MusicControls.

- the song, artists and album with its cover art (WASM build), a seek bar and the elapsed and total time
- shuffle, previous, play/pause, next and repeat (shuffle and repeat light up when they're on, and only show up when the player can change them, so not in Spotify's DJ for example)
- synced lyrics, the current line over the next one, from Cider or [LRCLIB](https://lrclib.net), above or below the player
- hides itself after you've been paused for a while (you pick how long)
- follows your Discord theme

## Not possible yet

These need things Sunbird doesn't give plugins yet, so they may come once it does:

- seeking by clicking the bar, and a volume slider (no clickable bars or sliders yet)
- controls that only show on hover (plugins can't tell when you're hovering)
- opening the song in the Spotify app (only web and Discord links can be opened)
- Tidal support (needs a connection type plugins don't have yet)
- phones (the panel only exists on desktop)

## Install

Needs Sunbird 0.6.8 or newer, on desktop (Windows, Linux or macOS). Older builds refuse to load it.

In Discord go to Settings → Sunbird, choose to install a plugin from a URL and paste:

```
https://raw.githubusercontent.com/verstummter/music-controls/main/music-controls.wasm
```

**On an older Sunbird** (`2026.11.29.2238` or newer), install the JS build instead. It's the same plugin without the cover art:

```
https://raw.githubusercontent.com/verstummter/music-controls/main/music-controls.js
```

If both are installed, the WASM one is used.

**Spotify:** connect it under User Settings → Connections first. Spotify only lets Premium accounts use the playback controls.

**Jellyfin:** pick Jellyfin as the music source in the plugin's settings, then fill in your server's address and an API key (Dashboard → API Keys on the server). The key can see everyone's sessions, so on a server you share, set your user name too and it'll only follow your music. It follows whichever of your players is playing music, and controls it if that player allows remote control.

**Cider (Apple Music):** it needs a Cider build with the [v2 playback API](https://taproom.cider.sh/docs/api/playback), running on the same computer. In Cider, go to Settings → Connectivity → API Tokens → Create New, give the token Playback access (and Lyrics access for Cider's own lyrics, otherwise they come from LRCLIB) and leave its Websites field blank. Then pick Cider as the music source in the plugin's settings, paste the token, and set the port if you changed it from 10767.

## Settings

Music source (Spotify, Jellyfin or Cider), Jellyfin server, API key and user, Cider port and API token, show music controls, show lyrics, scroll long titles (turn it off if Discord lags while a title scrolls), lyrics position, music note when a song has no lyrics, lyric delay, previous restarts the song, hide when idle, and purge the lyrics cache.

## Permissions

- `discord` (Spotify only): two read-only requests, your connections (to find the Spotify account) and its access token, the same ones Discord's own Spotify integration makes
- `http`: Spotify's player API, your Jellyfin server or Cider's local playback API, and LRCLIB for lyrics. LRCLIB only gets the song's title, artist, album and length.

## Building

The WASM build's source is in `wasm/`. It needs the nightly in `wasm/rust-toolchain.toml`, binaryen's `wasm-opt`, and Sunbird's `plugin-pack`:

```
plugin-pack wasm/music-controls --out .   # writes music-controls.wasm
```

The JS build's source is in `src/`:

```
npm install
npm run types   # fetches Sunbird's phoenix.d.ts
npm run check
npm run build   # writes music-controls.js
```

## License

GPL-3.0-or-later, like Equicord's original.
