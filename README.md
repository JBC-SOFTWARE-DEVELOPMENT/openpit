# OpenPit

> Open-source, offline-first sim-racing venue control plane, live timing engine, and federated global leaderboard platform.

MIT Licensed — Copyright (c) 2026 JBC Software Development LLC & OpenPit Contributors.

## Highlights

- **Single-Origin Venue Server (`apps/venue-server`)**: Fastify API, WebSocket hub (`/ws/rig`, `/ws/live`), built-in SQLite WAL database via `node:sqlite`, OpenAPI 3.1 spec (`/api/v1/openapi.json`), and bundled React/Tailwind SPA.
- **Built-in Live Demo Simulator**: Spin up simulated rigs, telemetry, lap completions, and traffic runs with one click (**Live Demo Race** in `/admin`, or `POST /api/v1/simulator/start`) — zero physical rigs required.
- **Pure-Go Rig Agent (`apps/rig-agent`)**: Zero-CGO cross-platform agent for Windows/Linux rigs with shared-memory telemetry decoders, pre-flight rig health checks (`--check-only`), AC `race.ini` generation, kiosk focus supervision, and synthetic `--demo` mode.
- **7 Sim Adapters (`packages/sim-adapters`)**: Full Assetto Corsa support (server config generation, AC UDP protocol, traffic/near-miss scoring) plus starter adapters for ACC, iRacing, AMS2, rFactor 2, Le Mans Ultimate, and Assetto Corsa EVO.
- **Venue Surfaces (`apps/web`)**: Admin Control Room (`/admin`), Staff Kiosk (`/kiosk`), Live Pit Wall TV (`/tv/live`), 16:9 & 9:16 Leaderboard TV (`/tv/board/:slug`), Gamepad/Wheel Rig Launcher (`/rig/:rigId`), Public QR Waivers (`/register/:slug`), Driver Profiles (`/drivers/:id`), and Public Leaderboards (`/leaderboards`).
- **Competitions & Operations**: Open Track guest queues, synchronized group sessions, challenges, multi-round leagues, Lap Editor, webhooks & Discord embeds, and `VACUUM INTO` SQLite backups (`/api/v1/venue/backup`).
- **OpenLaps Federation Hub (`apps/hub`)**: Optional standalone hub server for HMAC-signed, zero-PII global leaderboards, driver passports, and inter-venue competitions.
- **MCP Server (`/mcp`)**: JSON-RPC 2.0 endpoint (`2024-11-05`) with scoped API keys, audit logging, PII redaction, and human-in-the-loop approvals for destructive actions.
- **Phase 2 Extension Contracts (`packages/extensions`)**: Clean typed interfaces and safe in-memory stubs for `MotionController` (Next Level Racing / D-BOX), `ContentSyncer`, `BroadcastDirector`, and `RecapRenderer`.

## Architecture

```mermaid
flowchart LR
  subgraph Rigs["Simulator Bays (LAN)"]
    Sim["Racing Sim<br/>(AC / ACC / iRacing / AMS2 / rF2 / LMU / AC EVO)"]
    Agent["openpit-agent<br/>(Pure Go, SHM / HTTP / Demo)"]
    Sim --> Agent
  end

  subgraph Venue["Venue Server (:4100)"]
    API["Fastify REST + Static SPA"]
    WS["WsHub<br/>(/ws/rig, /ws/live)"]
    DB[("SQLite WAL<br/>node:sqlite")]
    MCP["MCP Server (/mcp)"]
    FedClient["Federation Client<br/>(HMAC Outbox)"]
    API --> DB
    WS --> DB
    MCP --> API
    FedClient --> DB
  end

  subgraph Screens["Browser Surfaces"]
    Admin["/admin Control Room"]
    Kiosk["/kiosk Staff Tablet"]
    TV["/tv/live & /tv/board/:slug"]
    RigUI["/rig/:rigId Launcher"]
    Public["/register/:slug & /leaderboards"]
  end

  subgraph Hub["OpenLaps Hub (:4200, optional)"]
    HubAPI["Hub REST API<br/>(Zero-PII Strict Validation)"]
    HubDB[("Hub SQLite WAL")]
    HubAPI --> HubDB
  end

  Agent <-->|"WebSocket /ws/rig<br/>X-Rig-Token"| WS
  Screens <-->|"HTTPS/HTTP + /ws/live"| API
  Screens <--> WS
  FedClient -->|"POST /api/v1/ingest<br/>HMAC-SHA256"| HubAPI
  API -->|"GET /api/v1/leaderboards/pull"| HubAPI
```

## Workspace Layout

| Path | Package | Description |
| --- | --- | --- |
| `packages/protocol` | `@openpit/protocol` | Zod wire schemas, DTOs, `toPublicDriver`, and HMAC helpers (`@openpit/protocol/hmac`). |
| `packages/database` | `@openpit/database` | SQLite WAL connection, migrations, repositories, and CSV helpers. |
| `packages/sim-adapters` | `@openpit/sim-adapters` | 7 sim adapters, canonical track/car catalogs, AC UDP protocol, traffic scorer, `LiveVenueSimulator`. |
| `packages/extensions` | `@openpit/extensions` | Phase 2 plugin interfaces and safe stubs (motion, content sync, broadcast, recap). |
| `apps/venue-server` | `@openpit/venue-server` | Venue control plane API, WS hub, federation outbox, webhooks, MCP server, SPA static serving. |
| `apps/hub` | `@openpit/hub` | Optional OpenLaps federation hub server and web portal. |
| `apps/web` | `@openpit/web` | React 19 + Tailwind CSS v4 SPA for admin, kiosk, TV, rig launcher, and public routes. |
| `apps/rig-agent` | Go 1.24 module | Cross-platform `openpit-agent` binary with 7 telemetry decoders and kiosk supervisor. |

## Local Quickstart

Prerequisites: **Node.js 22+**, **pnpm 12.21.0** (`corepack enable`), and **Go 1.24+** (only needed for building `openpit-agent`).

```bash
pnpm install
pnpm build
pnpm --filter @openpit/venue-server start
```

1. Open `http://localhost:4100/admin` and complete first-run admin account setup.
2. Click **Live Demo Race** in the Control Room to launch simulated rigs immediately (or call `POST /api/v1/simulator/start` with staff credentials).
3. Open these views in separate tabs:
   - `http://localhost:4100/` — Portal launcher
   - `http://localhost:4100/tv/live` — Live SVG track map & timing tower
   - `http://localhost:4100/tv/board/<slug>?orientation=portrait` — Vertical 9:16 TV board
   - `http://localhost:4100/kiosk` — Paired front-desk staff tablet
   - `http://localhost:4100/rig/rig-1` — Gamepad/wheel cockpit launcher
   - `http://localhost:4100/leaderboards` — Public leaderboards
   - `http://localhost:4100/register/<slug>` — Public QR waiver form
   - `http://localhost:4100/drivers/<publicId>` — Public driver profile

For hot-reload development, run `pnpm dev:venue` and `pnpm dev:web` in separate terminals.

## Docker Compose Quickstart

```bash
cp .env.example .env
# Start Venue Server (:4100, optional AC UDP :9996/udp) with persistent volume `venue-data`
docker compose up -d --build

# Optionally start the OpenLaps Federation Hub (:4200) with persistent volume `hub-data`
docker compose --profile hub up -d --build
```

Verify service health:

```bash
curl http://localhost:4100/api/v1/health
curl http://localhost:4200/api/v1/health   # when hub profile is enabled
```

Both containers run as the non-root `node` user on `node:22-slim` and store SQLite WAL databases under `/data`.

## Go Rig Agent (`openpit-agent`)

Run a pre-flight check or synthetic demo rig directly against a running venue server:

```bash
# Build native & Windows binaries from apps/rig-agent
GOOS=linux GOARCH=amd64 go build -C apps/rig-agent -o bin/openpit-agent-linux-amd64 ./cmd/openpit-agent
GOOS=windows GOARCH=amd64 go build -C apps/rig-agent -o bin/openpit-agent-windows-amd64.exe ./cmd/openpit-agent

# Pre-flight health check (prints JSON and exits non-zero if not_ready)
./apps/rig-agent/bin/openpit-agent-linux-amd64 --server http://127.0.0.1:4100 --rig-id rig-1 --check-only

# Synthetic Monza telemetry stream (no physical sim required)
./apps/rig-agent/bin/openpit-agent-linux-amd64 \
  --server http://127.0.0.1:4100 \
  --rig-id rig-1 \
  --token "$OPENPIT_RIG_TOKEN" \
  --sim ac \
  --demo
```

Supported flags (see `apps/rig-agent/cmd/openpit-agent/main.go`):

| Flag | Env Fallback | Default | Description |
| --- | --- | --- | --- |
| `--server` | — | `http://127.0.0.1:4100` | Venue server base URL. |
| `--rig-id` | `OPENPIT_RIG_ID` | `rig-demo-1` (`--demo`), `rig-check` (`--check-only`) | Rig identifier pinned to the WS token. |
| `--token` | `OPENPIT_RIG_TOKEN` | — | Rig token sent in `X-Rig-Token`. |
| `--sim` | — | `ac` | Default sim ID (`ac`, `acc`, `iracing`, `ams2`, `rf2`, `lmu`, `ac-evo`). |
| `--kiosk-url` | — | — | Optional kiosk browser URL to open at startup. |
| `--ac-dir` | — | — | Assetto Corsa Documents directory for `race.ini` generation. |
| `--demo` | — | `false` | Emit synthetic Monza telemetry and laps without a sim. |
| `--check-only` | — | `false` | Run pre-flight health checks, print JSON, and exit. |
| `--version` | — | `false` | Print agent version and exit. |
| `--hz` | — | `10` | Telemetry publish rate (`1..60`). |

For production Windows cockpits (offline USB/LAN installs, ACL-protected `rig.env`, and logon auto-start), see [docs/windows-rig-setup.md](docs/windows-rig-setup.md) and [`scripts/install-rig-agent.ps1`](scripts/install-rig-agent.ps1).

## OpenLaps Hub Federation

1. Start the Hub (`pnpm --filter @openpit/hub start` or `docker compose --profile hub up -d`).
2. Complete Hub admin setup at `http://localhost:4200` (or `POST /api/v1/admin/setup`).
3. Register your venue via `POST /api/v1/venues/register` — save the returned one-time `sharedSecret`.
4. Approve the venue from the Hub admin UI or `POST /api/v1/admin/venues/:slug/approve` (if `registrationMode` is `approval_required`).
5. On the Venue Server, register the peer via `POST /api/v1/federation/peers` (admin auth).
6. Flush pending laps with `POST /api/v1/federation/sync` and pull global times with `POST /api/v1/federation/pull`.

See [docs/architecture/federation-protocol.md](docs/architecture/federation-protocol.md) for wire schemas, HMAC signing, tombstones, and retry backoff.

## MCP Server Setup

OpenPit exposes an authenticated JSON-RPC 2.0 MCP endpoint at `POST /mcp` (`protocolVersion: "2024-11-05"`):

1. Create a scoped API key in `/admin/settings` or via `POST /api/v1/api-keys` with `{ "label": "Assistant", "scope": "mcp" }`.
2. Send requests with `X-API-Key: <MCP_API_KEY>` (or `Authorization: Bearer <MCP_API_KEY>`).
3. Configure destructive-action approvals via `PATCH /api/v1/venue/settings` (`mcpApprovalMode`: `"out_of_band"` default for staff approval in `/admin` & `/kiosk`, or `"in_band"` for single-use confirmation tokens).

See [docs/architecture/mcp-server.md](docs/architecture/mcp-server.md) for the full tool catalog and example payloads.

## Privacy Guarantees

- **Local-First Storage**: Driver records, emails, phone numbers, and signed waiver consent text stay inside the venue's SQLite WAL database.
- **Zero-PII Public Projections**: Public routes, TV displays, and MCP driver listings project through `toPublicDriver()` (`publicId`, `displayName`, `handle`, `passportId`, `organizationName`).
- **Outbound Redaction**: Webhooks, Discord embeds, and MCP audit logs strip forbidden PII and secret keys (`email`, `phone`, `waiverConsentText`, `signatureName`, `tokens`, `secrets`, etc.) and redact text patterns.
- **Strict Federation Validation**: Both Hub ingest (`HubOutboxEventSchema` with `.strict()` payloads) and Venue global pull (`HubPullEntrySchema.strict()`) reject unexpected fields outright.

## Documentation

- [docs/windows-rig-setup.md](docs/windows-rig-setup.md) — Offline & online Windows cockpit installation, `--check-only`, token rotation, and uninstall
- [CONTRIBUTING.md](CONTRIBUTING.md) — Contributor workflows, TDD guidelines, and extension guides
- [SECURITY.md](SECURITY.md) — Vulnerability disclosure policy and security invariants
- [CODE_OF_CONDUCT.md](CODE_OF_CONDUCT.md) — Community standards (Contributor Covenant v2.1)
- [docs/architecture/sim-adapters.md](docs/architecture/sim-adapters.md) — Capability matrix, TS adapters, AC UDP, and Go decoders
- [docs/architecture/federation-protocol.md](docs/architecture/federation-protocol.md) — HMAC protocol, outbox/pull DTOs, passports, and inter-venue events
- [docs/architecture/mcp-server.md](docs/architecture/mcp-server.md) — MCP JSON-RPC contract, tools, approval modes, and audit logging

## License

MIT License — Copyright (c) 2026 JBC Software Development LLC & OpenPit Contributors. See [LICENSE](LICENSE).
