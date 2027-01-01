# Security Policy

## Supported Versions

| Version | Supported |
| --- | --- |
| `main` (`0.1.x`) | Yes |

## Reporting a Vulnerability

Please **do not** open a public GitHub issue for security vulnerabilities.

Instead, report vulnerabilities privately using **GitHub Security Advisories** (`Security` → `Advisories` → `Report a vulnerability` on this repository). Include:

- A clear description of the issue and affected component (`venue-server`, `hub`, `web`, `rig-agent`, `protocol`, `database`, `sim-adapters`, or `extensions`).
- Reproduction steps or a minimal proof-of-concept.
- Potential impact (especially any PII leakage, auth bypass, or remote code execution).

We will acknowledge reports within 72 hours and work with you on a coordinated fix and disclosure.

## OpenPit Security Invariants

Contributors and reviewers should treat violations of any of the following as **Critical** bugs:

1. **Zero-PII Federation & Public Surfaces:** Driver `email`, `phone`, `waiver_*`, and private CRM `tags` must **never** leave the venue SQLite database — never in OpenLaps Hub outbox payloads, `/mcp` responses or `ai_audit_logs`, outbound webhooks/Discord embeds, WebSocket public broadcasts, or `/api/v1/public/*` routes.
2. **Strict Trust Boundaries:**
   - All inter-server federation payloads are HMAC-SHA256 signed with timestamp replay protection and validated with `.strict()` Zod schemas.
   - Rig tokens are strictly self-scoped (can read/launch/receive `rig.input_nav` only for their own `rigId`, never assign internal `driverId`s, and immediately disconnect both `/ws/rig` and `/ws/live` on rotation or deletion).
   - Destructive MCP actions require out-of-band human approval in Admin/Kiosk.
3. **Offline / LAN-First Operation:** Core venue operations must never require outbound internet calls, third-party CDN scripts, or external fonts.
4. **Hardening:**
   - Admin login and pairing/passport claim endpoints enforce per-IP sliding-window rate limits before `scrypt` verification.
   - Parameterized SQL only; no `innerHTML` / `dangerouslySetInnerHTML` sinks; CSV exports neutralize formula injection (`=`, `+`, `-`, `@`, tab, CR).
   - Run OpenPit behind TLS (`OPENPIT_SECURE_COOKIES=true`, `OPENPIT_TRUST_PROXY=true`) whenever exposed beyond a trusted venue LAN.
