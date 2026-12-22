# Gramps Web — Real Upstream Gramps Web Client

Gramps Web for Nimi Desktop packages the **real upstream Gramps Web Lit/WebComponents frontend** (`gramps-project/gramps-web`) as a native Electron companion connecting directly to your own self-hosted **Gramps Web API** server (`http://` on LAN/loopback or `https://` over the internet).

This app is a **companion client** — it does **not** bundle a Python Gramps/SQLite backend and ships **no** fake or simulated demo family tree. Every tree chart, person profile, family link, event timeline, map, source, citation, media thumbnail, and search result comes live from your own Gramps Web API server.

## First Steps

1. **Connect to Your Gramps Web API Server** — On first launch, enter the base URL of your self-hosted Gramps Web API server (for example `http://192.168.1.50:5555` or `https://tree.example.com`) and click **Test Connection** to verify `GET /api/metadata/`.
2. **Sign In Through Upstream Gramps Web** — Once connected, the real upstream Gramps Web interface loads immediately against `/_gramps_proxy` and signs in directly against your server (`POST /api/token/`). Browse ancestor/descendant/hourglass/relationship charts, people, families, events, places, maps, sources, citations, notes, reports, and search exactly as in upstream Gramps Web.
3. **Switch Server or Disconnect Anytime** — Open the **Genealogy Historian** drawer (`Alt+G`) or connection settings to switch to another Gramps Web API server or disconnect, clearing your saved server profile and revoking the proxy allowlist immediately.

## On-Demand Genealogy Historian Copilot (`Alt+G`)

Press **`Alt+G`** or click **Genealogy Historian** whenever you are connected to your Gramps Web API server to open the on-demand Nimi AI drawer powered by the `historian` (`text.generate`) model slot:

- **Biographical Narrative** — Drafts a historically grounded biographical summary from live people, families, and events read from your connected Gramps Web API (`/api/people/`, `/api/events/`, `/api/families/`, `/api/search/`).
- **Historical Era Context** — Places recorded vital dates, events, and places into historical timeline context while clearly separating verified archive facts from general background.
- **Research-Gap Checklist** — Identifies missing vital events, unverified dates or places, and concrete next archival steps based strictly on live Gramps records.

The Historian Copilot is strictly read-only: it never fabricates ancestors or dates absent from your tree and never mutates Gramps Web data automatically. Using upstream Gramps Web works without signing in to Nimi; Nimi Runtime is only prompted on demand when you invoke the Historian Copilot or share cross-app integrations.

## Cross-App Genealogy Integration

When connected to Nimi Runtime, Gramps Web registers the read-only integration `io.github.nimiplatform.gramps-web.genealogy.v1` backed live by your connected Gramps Web API server:

- `genealogy.get_metadata` — Reads tree and server metadata (`GET /api/metadata/`), including Gramps/Web API version, database name/type, locale, and object counts.
- `genealogy.search_records` — Queries `GET /api/search/` across people, families, events, places, sources, citations, repositories, notes, and media.

All operations fail closed when disconnected, unauthenticated, or given invalid arguments, and never expose raw JWT access or refresh tokens.

## Data Handling, Security & Storage

- **Scoped Main-Process Proxy** — All Gramps Web API traffic routes through `/_gramps_proxy/*` in the Electron main process, restricted strictly to your user-configured Gramps Web API origin and bound to the active connection ID for mutating requests. Unconfigured hosts, cloud metadata endpoints (`169.254.169.254`, `100.100.100.200`, `metadata.google.internal`, `fd00:ec2::254`), link-local addresses, and foreign origins are rejected with `403`. Bodyless cross-origin redirects strip credential headers and query parameters, and `307`/`308` redirects are rejected unconditionally (`403`, zero bytes forwarded).
- **Local App Storage** — Your configured server URL, metadata summary, allowlist, and Electron `safeStorage`-encrypted session tokens are stored only inside the Nimi Host Electron profile under `userData/gramps-companion/` (`connection.json` and `proxy-allowlist.json`) using serialized atomic `0600` writes. When OS `safeStorage` is unavailable, tokens fail closed to session-only main-process memory with zero plaintext token persistence on disk or in renderer `localStorage`, and any legacy plaintext secrets are purged immediately on load, save, or disconnect.
- **Zero Telemetry** — This companion sends no analytics or telemetry. Only explicit prompts you submit in **Genealogy Historian** send a compact read-only summary of live records to your configured Nimi Runtime `historian` model.

## Limitations

- Requires an already running self-hosted [Gramps Web API](https://www.grampsweb.org/) server reachable from this PC over HTTP (LAN/loopback) or HTTPS.
- Server administration tasks such as initial server installation, Python/SQLite hosting, backup storage provisioning, and OIDC identity provider configuration remain managed by your Gramps Web server deployment.
- **Genealogy Historian Copilot** requires a `text.generate` model configured for the `historian` slot in Nimi Center.

## Help & Upstream Project

- Gramps Web Nimi companion issues & support: https://github.com/nimiplatform/gramps-web/issues
- Upstream Gramps Web frontend (AGPL-3.0-or-later): https://github.com/gramps-project/gramps-web
- Official Gramps Web documentation: https://www.grampsweb.org/
- Gramps Desktop project: https://gramps-project.org/
