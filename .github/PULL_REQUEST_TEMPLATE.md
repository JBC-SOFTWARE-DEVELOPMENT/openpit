## Summary

<!-- Briefly describe what this PR changes and why. -->

## Verification

- [ ] `pnpm build && pnpm typecheck && pnpm test` passes with 0 failures
- [ ] `go test -count=1 -race ./...` and Linux/Windows `go vet` pass inside `apps/rig-agent` (if Go files changed)
- [ ] New or updated unit/integration tests cover the change (TDD)

## OpenPit Invariants Checklist

- [ ] **Clean-room & MIT:** No proprietary third-party code, assets, or reverse-engineered binaries; new source files include the MIT SPDX header
- [ ] **Zero-PII:** No `email`, `phone`, `waiver_*`, or private CRM `tags` exposed in public endpoints, OpenLaps Hub federation, MCP tools/audit logs, or webhooks/Discord
- [ ] **LAN / Offline-First:** Core venue flows work without external internet access
- [ ] **Docs updated:** Updated `README.md` or `docs/` if CLI flags, env vars, routes, or schemas changed
