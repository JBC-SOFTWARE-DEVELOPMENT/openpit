# OpenPit — Design Specification (v1 Blueprint)

- **Project:** OpenPit (`openpit`)
- **Organization:** JBC Software Development LLC (private repo first; planned public MIT release)
- **License:** MIT License (`2026 JBC Software Development LLC & OpenPit Contributors`)
- **Architecture:** Clean-room, LAN/offline-first Sim Racing Venue Management Platform + OpenLaps Federated Global Leaderboard Hub

## 1. Goals, Non-Goals & Anti-Goals

### Goals
- **LAN / Offline-First Core:** Full venue operations (rigs, sessions, presets, Open Track, leagues, challenges, TV boards, live track map, waivers, local AC server/traffic) run on a single local server with zero internet requirement.
- **Zero-Friction Deployment:** Single pnpm TypeScript monorepo + Node 22 built-in SQLite (`node:sqlite` WAL mode) + single-binary Go Rig Agent (`openpit-agent.exe` cross-compiled for Windows x64 + Linux amd64) + Docker Compose.
- **Complete Floor Ops:** Web Admin Control Room (`/admin`), Touch Staff Kiosk (`/kiosk`), Wheel/Gamepad Rig Launcher (`/rig/:rigId`), Launch Presets, Start-clock-when-ready (15-minute auto-start failsafe + synchronized group start), Open Track party/event rotation queue (Laps or Traffic+Lives 1–9, CSV import, Add Time, Move Rig, Send Again, Pause Rig), Challenges, Leagues (Classic, Sprint+Feature, Double Header, Heats+A/B Mains, Custom), Lap Editor (invalidate/restore, driver reassign, car/track fix, bulk edit, CSV export), Driver CRM & QR Sign-Up/Waiver forms, Branding/Themes.
- **TV Display Suite:** Unlimited Leaderboard Builder (`/tv/board/:slug`) with portrait/landscape layouts, sponsor logos, colors, optional merged global OpenLaps times, plus Live Track Map & Timing TV (`/tv/live`) with normalized spline SVG map, moving car dots, gaps, incident/cut flags, podium & idle rotation.
- **Modular Multi-Sim Architecture:** Full Assetto Corsa tier + 6 protocol-grounded starter adapters (ACC, iRacing, AMS2, rF2, LMU, AC EVO) + built-in Multi-Rig Live Demo Simulator.
- **OpenLaps Federated Global Hub (`apps/hub`):** Self-hostable open global leaderboard server supporting opt-in multi-hub publishing via offline-tolerant outbox, HMAC-SHA256 signed ingestion/retraction, zero PII, canonical content tagging, pseudonymous Driver Passports, cross-venue rankings, and Inter-Venue invite-code competitions with frozen round snapshots.
- **Open Extensibility:** Versioned REST API + OpenAPI (`/api/v1/openapi.json`), Outbound Signed Webhooks, Discord Webhook notifier, Built-in MCP Server (`/mcp`) with out-of-band human approval for destructive actions, strict non-PII DTO allowlist, and immutable `ai_audit_logs`.
- **Phase 2 Extension Interfaces:** Clean interfaces & stub modules in `@openpit/extensions` for `MotionController` (Next Level Racing / D-BOX), `ContentSyncer`, `BroadcastDirector`, and `RecapRenderer`.

### Non-Goals (v1)
- Proprietary POS/payment processing (expose open webhooks/adapters instead).
- Real-time FFmpeg recap video rendering and hardware-specific motion drivers (scaffolded as Phase 2 extension stubs).
- Any proprietary binary reverse engineering, copied assets, or DRM/license circumvention.

### Anti-Goals
- Requiring internet to start a session, run a race, or display a venue TV board.
- Interrupting an active driver during admin/board edits or background syncs.
- Ever leaking driver `email`, `phone`, `waiver_*`, or private CRM tags outside the venue database (including to OpenLaps Hub or MCP AI tools).

## 2. Monorepo Layout

```text
openpit/
├── LICENSE                         # MIT
├── docker-compose.yml              # One-command Venue Server (+ optional OpenLaps Hub)
├── docs/                           # Spec, plans, architecture docs
├── packages/
│   ├── protocol/                   # @openpit/protocol — Zod schemas, WS contracts, Federation & MCP types, HMAC subpath
│   ├── sim-adapters/               # @openpit/sim-adapters — SimAdapter registry, AC configs/UDP 9996/Traffic engine, 6 starter adapters, Demo Simulator
│   ├── database/                   # @openpit/database — SQLite (WAL via Node 22 node:sqlite), migrations, repositories
│   └── extensions/                 # @openpit/extensions — Phase 2 plugin interfaces & stubs
└── apps/
    ├── venue-server/               # @openpit/venue-server — Fastify HTTP + WS hub, domain engines, Auth, Webhooks, Discord, MCP, Federation Outbox, serves Web UI
    ├── web/                        # @openpit/web — React 19 + Vite + Tailwind v4 SPA
    ├── hub/                        # @openpit/hub — Self-hostable OpenLaps Global Hub (API + SQLite + Public/Admin UI)
    └── rig-agent/                  # Go 1.24 zero-CGO cross-platform Rig Agent
```

## 3. Eleven Core Architectural Calls

1. **Single-Source Telemetry Decoding:** Go `apps/rig-agent` owns all client-side binary SHM / local UDP / HTTP telemetry decoding across all 7 sims (`ac`, `acc`, `iracing`, `ams2`, `rf2`, `lmu`, `ac-evo`) and streams one normalized `@openpit/protocol` event feed over WebSocket to `venue-server`. TS `@openpit/sim-adapters` owns server-side config generation, AC/AssettoServer UDP 9996 plugin protocol, Traffic+Lives scoring, and the Multi-Rig Live Demo Simulator.
2. **Hybrid Dedicated Server Orchestration:** `venue-server` supports both managed local process supervision (dynamic port pool for concurrent `acServer`/`AssettoServer` instances) and external/remote attach mode (emits `server_cfg.ini`, `entry_list.ini`, `extra_cfg.yml`, and listens on UDP 9996).
3. **Zero-PII Cross-Venue Identity (Driver Passport):** Driver `email`, `phone`, and signed waivers never leave the venue DB. Drivers may optionally claim a pseudonymous OpenLaps Driver Passport (`passportId`, handle + claim code managed on Hub). Unlinked registered drivers publish under venue-scoped pseudonymous IDs (`venueSlug:driverPublicId`). Event guests (`isEventGuest = true`) never publish to Hub or Discord.
4. **Multi-Zone Concurrency & Start-Clock Rules:** Subsets of rigs can run independent sessions simultaneously (League heat on Rigs 1–4, Open Track on Rigs 5–6, solo on Rig 7). `/tv/live` supports `?sessionId=` / `?zone=` routing and auto-follows the highest-priority active session. Walk-up launcher policy is configurable per venue (`locked_to_staff` | `walkup_presets` | `full_self_service`); staff actions always preempt. "Start clock when ready" starts per-rig with a 15-minute auto-start failsafe, plus a synchronized **Start Group Clock** trigger for group sessions.
5. **Multi-Hub Federation & Governance:** Venues connect to 0, 1, or multiple OpenLaps Hubs via per-peer offline-tolerant `federation_outbox` queues with exponential backoff. `apps/hub` serves its own Public + Admin UI and supports `approval_required` (default) or `open` venue registration with HMAC-SHA256 + timestamp-skew signed payloads.
6. **Full vs. Starter Adapter Capability Tiers:**
   - **Full Tier (v1):** Assetto Corsa — SHM + UDP 9996, `race.ini` / CM join URI, `acServer`/`AssettoServer` configs + orchestration, Traffic+Lives.
   - **Starter Tier (v1):** ACC (`UDP 9000` + SHM fallback), iRacing (`IRSDKMemMapFileName` + YAML + fixed setup flag, `offlineCapable: false`), AMS2 (`$pcars2$` SHM + UDP 5606), rF2 (`$rFactor2SMMP_*$`), LMU (`HTTP 6397` + rF2 SHM fallback), AC EVO (`acevo_pmf_*`, `experimentalShm: true`).
7. **AC Traffic + Lives (1–9) Engine:** Server-side near-miss proximity (`< 2.8m`, `>= 80 km/h`, per-target cooldown), speed multiplier, combo decay, and crash life deductions run on `CAR_UPDATE` + collision events from AssettoServer / AC Server UDP 9996. At 0 lives, `venue-server` ends scoring and dispatches `rig.end_session` to close the sim and show the score card.
8. **Global Content Normalization & Lap Edits:** Hub tracks canonical official `(sim, track, car)` tuples plus `verifiedContent`, `fixedSetup`, and `assistsUsed` flags. Modded tracks work out of the box and remain filterable. Lap Editor mutations enqueue versioned `lap.upsert` / `lap.retract` events; finalized Inter-Venue rounds store frozen snapshots.
9. **Safe Built-In MCP AI Server (`/mcp`):** Scoped admin bearer token, strict non-PII DTO allowlist, immutable `ai_audit_logs`, and out-of-band human approval (`ai_action_approvals`) surfaced in `/admin` and `/kiosk` by default for destructive/stop/broadcast actions (optional `in_band_confirm` setting for trusted local automation).
10. **Rig Launcher Hardware Input & Kiosk Shell:** `/rig/:rigId` supports keyboard, touch, and Web Gamepad API natively. Windows Go `rig-agent` supervises fullscreen kiosk window hide/restore around sim launches and exposes `InputBridge` for native DirectInput/XInput/HID wheel & button-box mappings.
11. **Phase 2 Extension Interfaces:** `@openpit/extensions` defines typed interfaces and safe stubs for `MotionController`, `ContentSyncer`, `BroadcastDirector`, and `RecapRenderer`.

## 4. Security & Auth Model
- **Venue Admin:** `scrypt` password hashing, HTTP-only session cookies, first-run setup flow.
- **Staff Kiosk:** 6-digit one-time pairing code exchanged for a scoped device bearer token.
- **Rig Agent:** Venue-generated rig bearer token (`X-Rig-Token` / Authorization header).
- **API Keys:** Scoped `read` / `write` hashed API keys.
- **MCP:** Scoped admin bearer token + out-of-band approval queue (default) + immutable audit log.
- **OpenLaps Hub:** Per-venue shared secret + HMAC-SHA256 signature (`X-OpenPit-Signature`, `X-OpenPit-Timestamp`) verified with `crypto.timingSafeEqual` and 300s skew window.
