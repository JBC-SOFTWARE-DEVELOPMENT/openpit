# Sim Adapters & Telemetry Decoders Architecture

OpenPit isolates simulator-specific logic in two parallel layers:

1. **TypeScript Sim Adapters (`packages/sim-adapters`)** — launch URIs, server/client config generation, capability flags, canonical track/car catalogs, spline sampling, AC UDP protocol, traffic scoring, and the `LiveVenueSimulator`.
2. **Pure-Go Telemetry Decoders (`apps/rig-agent/internal/decoders`)** — zero-CGO memory/HTTP readers that normalize live sim telemetry into `protocol.TelemetryFrame` messages over `/ws/rig`.

## Capability Matrix

Verified directly against `packages/sim-adapters/src/adapters/*.ts`:

| Sim ID | Tier | Offline | SHM | UDP | HTTP | Dedicated Server | Config Gen | Traffic Mode | Experimental SHM |
| --- | --- | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: |
| `ac` | `full` | Yes | Yes | Yes | No | Yes | Yes | Yes | No |
| `acc` | `starter` | Yes | Yes | Yes | No | Yes | Yes | No | No |
| `iracing` | `starter` | No | Yes | No | No | No | No | No | No |
| `ams2` | `starter` | Yes | Yes | Yes | No | Yes | No | No | No |
| `rf2` | `starter` | Yes | Yes | No | No | Yes | No | No | No |
| `lmu` | `starter` | Yes | Yes | No | Yes | Yes | No | No | No |
| `ac-evo` | `starter` | Yes | Yes | No | No | No | No | No | Yes |

## TypeScript `SimAdapter` Contract

Defined in `packages/sim-adapters/src/types.ts`:

```ts
export interface SimAdapter {
  readonly id: SimId;
  readonly displayName: string;
  readonly tier: "full" | "starter";
  readonly capabilities: SimCapabilities;
  buildLaunchUri(req: LaunchRequest): string;
  generateClientConfig?(req: LaunchRequest): GeneratedFile[];
  generateServerBundle?(req: ServerBundleConfig): GeneratedFile[];
  getDefaultTracks(): TrackInfo[];
  getDefaultCars(): CarInfo[];
}
```

### Registry & Track Splines

`SimAdapterRegistry` (`packages/sim-adapters/src/registry.ts`) holds all registered adapters keyed by `SimId` (`defaultSimAdapterRegistry` registers all 7 built-ins).

- `listCapabilities()` exposes the live matrix used by the control plane and UI.
- `findTrack(slug)` resolves canonical track metadata and spline coordinates from `CANONICAL_TRACKS`.
- `sampleTrackPoint(slug, normalizedPos)` projects normalized lap progress (`[0, 1]`) onto `{ x, y, tangentRad }` for live SVG pit wall maps, falling back to a deterministic generated spline with a bounded LRU cache (`MAX_FALLBACK_CACHE_ENTRIES = 256`, `MAX_CACHED_SLUG_LENGTH = 128`).

### Assetto Corsa Full-Tier Extras

- **INI/YAML generators** (`src/adapters/ac.ts`): `buildContentManagerJoinUri`, `generateAcRaceIni`, `generateAcServerCfgIni`, `generateAcEntryListIni`, `generateAssettoServerExtraCfgYml`, with `sanitizeIniValue` preventing newline/INI injection.
- **AC UDP binary protocol** (`src/ac-udp/protocol.ts`): encodes/decodes `ACS_CAR_UPDATE`, `ACS_CAR_INFO`, `ACS_LAP_COMPLETED`, `ACS_NEW_SESSION`, `ACS_NEW_CONNECTION`, `ACS_CONNECTION_CLOSED`, `ACS_CLIENT_EVENT`, chat, and kick packets. Default plugin local UDP pool starts at `9996` in `ServerSupervisor` (`pluginPortPoolStart`).
- **Traffic Scoring Engine** (`src/traffic/scoring-engine.ts`): tracks near misses, combo decay, speed bonuses, crashes, and remaining lives for traffic/No-Hesi modes.
- **Live Venue Simulator** (`src/simulator/live-demo-simulator.ts`): powers the 1-click **Live Demo Race** in `race_group`, `hotlap`, and `traffic` modes with zero physical hardware.

## Pure-Go Telemetry Decoder Contract

Defined in `apps/rig-agent/internal/decoders/registry.go`:

```go
type TelemetryDecoder interface {
    SimID() protocol.SimID
    Decode(rigID string, nowMs int64) (*protocol.TelemetryFrame, error)
    Experimental() bool
    OfflineCapable() bool
}
```

- All 7 decoders (`ac`, `acc`, `iracing`, `ams2`, `rf2`, `lmu`, `ac-evo`) are registered via `decoders.NewRegistry(memReader, lmuBaseURL)`.
- Platform shared-memory access is abstracted behind `shm.MemorySource` (`apps/rig-agent/internal/shm`), so decoders can be unit-tested on Linux with in-memory byte fixtures while targeting Windows named shared memory at runtime.
- `openpit-agent` polls the active decoder (or `internal/demo` generator in `--demo` mode) at `--hz` (`1..60`, default `10`) and forwards JSON frames over `/ws/rig`.
- The Venue Server verifies `X-Rig-Token` (or Bearer / `?token=`) on upgrade and pins every incoming WebSocket message's `rigId` to the authenticated rig token to prevent spoofing.
