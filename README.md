# Toruvio

Toruvio is a GPLv3 fork of [Nuvio TV](https://github.com/NuvioMedia/NuvioTVSmart) for **LG webOS 6+** televisions. It adds built-in torrent search through [Torrentio](https://torrentio.strem.fun), a **Downloads** screen, and the ability to send a torrent stream straight to a local **qBittorrent** server by holding **OK** on the stream.

- App id: `space.toruvio.webos`
- Companion service id: `space.toruvio.webos.service`
- Target platform: LG webOS 6 and newer only

## Features

- **Torrentio streams** — Torrentio is added as a built-in stream source for movies and series. The base URL, configuration path (for example `sort=seeders|qualityfilter=480p`) and a result limit can be configured in Settings → Integrations → Torrentio.
- **qBittorrent downloads** — Configure the qBittorrent Web UI address, credentials, category, save path and options in Settings → Integrations → qBittorrent. When qBittorrent is enabled and configured, holding **OK** (about 0.7 s) on a torrent stream opens a dialog with **Play** and **Download in qBittorrent**. Sending a download also adds the title to the profile library so it is easy to find again.
- **Downloads screen** — A dedicated Downloads entry in the sidebar lists torrents from qBittorrent with progress, speeds and ETA. Torrents can be paused, resumed or deleted (with confirmation). By default it shows the configured category; enable _Show all transfers_ to see every torrent in qBittorrent.
- **Automatic series organization** — After a series or anime torrent downloaded through Toruvio completes, it is renamed (via the qBittorrent API) into `Series name/Season N/SxxEyy.mkv` inside the qBittorrent save path, including sidecar subtitles. This can be turned off with _Organize series downloads_ in Settings → Integrations → qBittorrent.
- **qBittorrent source tab** — When qBittorrent is configured and a completed torrent matches the current title, the source picker shows a **qBittorrent** tab next to Torrentio. It lists the episodes that are already downloaded (one card per episode, with the file name and size). Selecting an episode plays its `infoHash`/`fileIdx` through the existing P2P/EngineFS player; Toruvio never streams files directly from qBittorrent. Matching covers any completed torrent in qBittorrent, including titles added outside Toruvio. The exact file is selected from the torrent's file list, with support for season packs, interleaved subtitles and season-less anime numbering. If P2P is disabled for the active profile, Toruvio asks for consent before starting playback.

## qBittorrent setup

1. In qBittorrent, enable the **Web UI** (Tools → Options → Web UI) and set a username/password. Do not expose it to the public internet; Toruvio is meant to talk to it on your local network.
2. In Toruvio, open **Settings → Integrations → qBittorrent**.
3. Set the **Web UI address**, for example `http://192.168.1.10:8080`, then the username and password. On qBittorrent 5.2+ you can instead generate an API key in qBittorrent (Web UI → API Key) and paste it into the **API key** field; when set, it is sent as a Bearer token and the username/password are ignored.
4. Optionally adjust the category (default `toruvio`), save path, _Add paused_, _Sequential download_, _Allow self-signed certificates_ and _Show all transfers_.
5. Use **Test connection** to verify sign-in and read the qBittorrent version.

qBittorrent credentials and settings are stored **only on this TV** (per profile) and are never sent to cloud sync. On webOS the TV app cannot call arbitrary LAN addresses directly, so requests go through the bundled companion service on a loopback-only HTTP proxy (`POST /qbittorrent`):

- only `http://` and `https://` targets, only `/api/v2/*` methods (GET/POST);
- link-local and metadata addresses (`169.254.*`, `fe80::/10`, `metadata.google.internal`, etc.) are blocked;
- no redirects are followed, requests time out after 15 s, responses are limited to 2 MiB;
- TLS certificates are verified unless _Allow self-signed certificates_ is explicitly enabled.

The client talks to qBittorrent 4.x and 5.x (pause/resume automatically falls back to the 5.x `stop`/`start` endpoints).

## Torrentio setup

Torrentio works out of the box with `https://torrentio.strem.fun`. Use **Settings → Integrations → Torrentio** to disable it, point it at a compatible mirror, set configuration segments or cap the number of returned results. It is a synthetic built-in add-on (`toruvio.torrentio`); it is not installed as a regular add-on URL and is hidden from the add-on reorder/remote screens.

### Tizen updates

On Tizen, updates follow the Android TV flow. When a new release is available, a banner appears at the top of the app with the release size, a release-notes dialog and manual **Download** / **Install** actions. `Settings > About` has the same update controls: **Automatic update banner** (on by default), **Install updates automatically** (off by default, so updates stay manual unless enabled), **Notify after automatic updates** (shown when automatic installs are on) and **Check for updates**. The update channel row and the Android-only install optimization toggle are not shown.

TVs that still have the current version without the shell 2 updater need one manual update with Nuvio TV Installer to activate in-app updates; after that, ordinary releases install from the TV and the installer is needed again only for structural updates or downgrades. When installing an older version, turn off automatic updates in `Settings > About > Install updates automatically` first; the installer asks for confirmation and the new loader turns automatic installs off on the first start after a downgrade.

### webOS updates

On webOS 5+, the app checks GitHub releases and updates itself without Homebrew Channel or any other third-party app. The packaged companion service downloads the release IPK into the developer staging area, verifies its SHA-256 against the GitHub release digest, and installs it through LG's own `com.webos.appInstallService/dev/install` service via `luna-send-pub`. The app closes during the install and the detached updater reopens it when the new version is ready. A Developer Mode or rooted setup is still required to have installed the app in the first place.

The update banner and `Settings > About` expose the same controls as Tizen: **Automatic update banner** (on by default), **Install updates automatically** (off by default), **Notify after automatic updates** and **Check for updates**. After an automatic install, the next launch shows the release notes only when the notice option is enabled. On webOS 3/4, where the companion service is unavailable, the app uses Homebrew Channel when it is present and otherwise keeps the manual installer prompt and the IPK from GitHub Releases. Updating once from an older build to a build with the direct updater still uses the previous Homebrew/manual route; later updates work directly on the TV.

See [`docs/webos-updates.md`](docs/webos-updates.md) for the API compatibility notes and sources checked on GitHub and LG documentation.

On webOS 5+, the Developer Mode session is renewed automatically, with no setting (Android TV has none). The packaged companion service schedules an hourly system activity and, through LG's official Developer Mode endpoint, renews the session when less than 40 days of its 1000 hours remain. Every app launch also checks it right away, without opening other apps; a session renewed in the last 12 hours is left alone. The session token is read locally from `/var/luna/preferences/devmode_enabled`, is only sent to `developer.lge.com`, and is never stored in app state, logs or third-party services. Rooted TVs without a Developer Mode session token are left untouched. Renewal cannot revive an already expired session or a TV that stays offline.

## Build from source

Requires Node.js (see `engines` in `package.json`). For release metadata (TMDB, Trakt, Supabase, etc.) copy `local.example.properties` to `local.properties` and fill in the keys you use; without it the build falls back to the empty example values.

```bash
npm install
npm test
npm run build
```

Build and package the webOS IPK:

```bash
npm run package:webos
npm run package:webos:720   # optional 1280x720 package
```

Install/inspect on a TV or emulator with the webOS CLI (`ares`):

```bash
npm run install:webos
npm run inspect:webos
```

## Local PC testing

Run the dev server and open `http://127.0.0.1:4173/`:

```bash
npm run serve
```

Besides static files, the dev server starts/probes the bundled EngineFS media runtime and exposes loopback-only proxies so the same flows work in a PC browser:

- `/qbittorrent` — same-origin qBittorrent proxy (see above);
- `/<40-character-info-hash>/...`, `/settings` and `/tracks/...` — EngineFS torrent create/stats/stream/remove endpoints with Range streaming.

Torrent playback in the browser uses P2P (enable it from the consent dialog or Settings → Playback → P2P). Browser tests must be on `127.0.0.1` or `localhost` because these proxies reject non-loopback clients.

## License

Toruvio is free software licensed under the [GNU General Public License v3.0](./LICENSE), the same license as the upstream Nuvio TV project it is based on.
