# Contributing to OpenPit

Thank you for contributing to OpenPit! This repository is MIT licensed (`Copyright (c) 2026 JBC Software Development LLC & OpenPit Contributors`) and built around clean-room implementations, strict TypeScript/Go types, zero-PII public contracts, and test-driven development.

## Prerequisites & Verification Commands

- Node.js 22+ (uses built-in `node:sqlite`)
- pnpm `12.21.0` (`corepack enable`)
- Go 1.24+ (for `apps/rig-agent`)

Run verification before opening a PR:

```bash
pnpm typecheck
pnpm build
pnpm test
go test ./...   # run inside apps/rig-agent
```

## Adding a New `SimAdapter`

1. **Register the Sim ID**: Add the identifier to `SIM_IDS` in `packages/protocol/src/sims.ts` (and mirror it in `AllSimIDs` inside `apps/rig-agent/internal/protocol/types.go`).
2. **Implement the adapter**: Create `packages/sim-adapters/src/adapters/<sim>.ts` implementing `SimAdapter` (`id`, `displayName`, `tier`, `capabilities`, `buildLaunchUri`, optional `generateClientConfig` / `generateServerBundle`, `getDefaultTracks`, `getDefaultCars`).
3. **Export & register**:
   - Export the adapter from `packages/sim-adapters/src/index.ts`.
   - Add it to `DEFAULT_ADAPTERS` in `packages/sim-adapters/src/registry.ts`.
4. **Update catalogs**: Add canonical tracks/cars in `packages/sim-adapters/src/catalog/` if applicable.
5. **Write unit tests**: Add tests in `packages/sim-adapters/test/` verifying capability flags, launch URI generation, config generation, and registry lookup. Keep any server/client INI/JSON generators sanitized against injection.

See [docs/architecture/sim-adapters.md](docs/architecture/sim-adapters.md) for the full contract and capability matrix.

## Adding a New Go Telemetry Decoder

1. **Create package**: Add `apps/rig-agent/internal/decoders/<sim>/decoder.go` implementing `decoders.TelemetryDecoder`:
   - `SimID() protocol.SimID`
   - `Decode(rigID string, nowMs int64) (*protocol.TelemetryFrame, error)`
   - `Experimental() bool`
   - `OfflineCapable() bool`
2. **Use `shm.MemorySource` and `common` helpers**: Decode binary layouts through `apps/rig-agent/internal/decoders/common/bytes.go` and keep the decoder pure Go (no CGO).
3. **Register**: Add `<sim>.NewDecoder(...)` to `NewRegistry` in `apps/rig-agent/internal/decoders/registry.go`.
4. **Test**: Add `decoder_test.go` using synthetic byte buffers and verify `go test ./internal/decoders/...` passes on Linux and Windows cross-builds (`GOOS=windows GOARCH=amd64 go build ./cmd/openpit-agent`).

## Adding or Customizing a TV Theme

TV displays read color tokens from two layers:

1. **Base CSS tokens**: `apps/web/src/styles/index.css` defines `--op-primary`, `--op-accent`, `--op-canvas`, `--op-surface`, `--op-raised`, `--op-border`, `--op-text`, and `--op-muted`.
2. **Venue & board theme overrides**:
   - Venue defaults (`primaryColor`, `accentColor`, `logoUrl`, `theme`) are saved via `PATCH /api/v1/venue/settings` or `/admin/settings`.
   - Per-leaderboard `theme` objects (`primaryColor`, `accentColor`) are consumed by `apps/web/src/pages/tv/LeaderboardTvPage.tsx` and validated through `isHexColor()` and `safeAssetUrl()`.
3. **Adding a named theme preset**:
   - Define the preset palette tokens in `apps/web/src/styles/index.css` (e.g., `[data-theme="night-enduro"]`).
   - Add the preset option in `/admin/settings` and apply `data-theme={venue.theme}` / board theme selection in `LeaderboardTvPage.tsx` and `LiveTrackTvPage.tsx`.
   - Always test both `landscape` (16:9) and `portrait` (`?orientation=portrait`, 9:16) layouts and verify WCAG contrast on broadcast displays.

## Adding a Phase 2 Extension

All Phase 2 plugin interfaces live in `packages/extensions/src/`:

- `MotionController` (`motion.ts`) — hardware motion platform cues (`NextLevelRacingStub`, `DBoxStub`)
- `ContentSyncer` (`content-sync.ts`) — deterministic manifest diffing & delta chunk sync (`LocalContentSyncStub`)
- `BroadcastDirector` (`broadcast.ts`) — camera presets, scheduled cycling, lead/battle focus (`AutoDirectorStub`)
- `RecapRenderer` (`recap.ts`) — highlight window validation, sponsor metadata, render job queue (`FfmpegRecapQueueStub`)

When implementing a concrete provider:

1. Keep the existing interface unchanged or extend it additively.
2. Put real hardware/network/FFmpeg integrations behind explicit dependency injection or separate adapter packages so unit tests run offline without side effects.
3. Validate external URLs (`http:`/`https:` only), numeric finiteness, and state transitions.
4. Export new types/classes from `packages/extensions/src/index.ts` and cover them in `packages/extensions/test/`.

## TDD & Pull Request Guidelines

- **Strict Red-Green-Refactor**: Write a failing test first, verify it fails for the expected reason, implement the minimal change to pass, and refactor cleanly.
- **License headers**: Include the MIT copyright notice on new source files:
  `Copyright (c) 2026 JBC Software Development LLC & OpenPit Contributors` / `SPDX-License-Identifier: MIT`.
- **Zero PII & zero secrets**: Never commit `.env` files, tokens, emails, phone numbers, or real driver data. Route public responses through `toPublicDriver()` and use `.strict()` Zod schemas at trust boundaries.
- **Scoped commits**: Keep PRs focused on one logical area with Conventional Commit messages (e.g., `feat(sim-adapters): ...`, `fix(hub): ...`, `docs: ...`).
- **Update docs**: If you change API routes, CLI flags, env vars, or wire schemas, update `README.md` or the corresponding `docs/architecture/*.md` file in the same PR.
