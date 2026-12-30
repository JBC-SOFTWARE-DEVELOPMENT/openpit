# MCP Server Architecture

OpenPit's Venue Server includes a built-in Model Context Protocol (MCP) server at `POST /mcp` implementing JSON-RPC 2.0 (`protocolVersion: "2024-11-05"`, `serverInfo.name: "openpit-venue-mcp"`).

Implementation: `apps/venue-server/src/mcp/server.ts` and `apps/venue-server/src/routes/mcp.ts`.

## Authentication

`requireMcpAuth` allows:

- An API key with `scope === "mcp"` passed via `X-API-Key: <key>` or `Authorization: Bearer <key>`, created via `POST /api/v1/api-keys` (or `/admin/settings`).
- An active admin session cookie (`openpit_session`).

Read/write API keys without `scope: "mcp"`, kiosk tokens, and rig tokens are rejected with `401`.

## Tool Catalog

Verified against `MCP_TOOL_DEFINITIONS`:

| Tool | Approval Required | Description |
| --- | :---: | --- |
| `list_rigs` | No | List rigs with operational status (`McpPublicRigSchema` — no IPs, tokens, or hardware details). Optional `zone` filter. |
| `get_venue_summary` | No | Aggregate rig counts, active sessions, active leagues/challenges, and pending approvals. |
| `list_leaderboards` | No | List configured leaderboards or fetch zero-PII standings by `slug`, `sim`, `trackSlug`, `carSlug`, `maxRows`. |
| `list_drivers_public` | No | Search public non-PII driver profiles (`McpPublicDriverSchema`: `publicId`, `displayName`, `handle`, `passportId`, `organizationName`). |
| `start_session` | No | Launch a session on one or more `rigIds` (`sim`, `trackSlug`, `carSlug`, optional `mode`, `durationMinutes`, `driverPublicId`, `startClockWhenReady`). |
| `extend_session` | No | Extend the active session clock on `rigId` by `addSeconds` (`1..86400`). |
| `league_next_step` | No | Advance a league round to its next stage (`leagueId`, optional `roundId`). |
| `end_session` | **Yes** | End the active session on `rigId` (`reason`, `showScoreCard`, optional `confirmationToken` in `in_band` mode). |
| `stop_all_rigs` | **Yes** | Stop all active rigs venue-wide (`reason`, `showScoreCard`, optional `confirmationToken` in `in_band` mode). |

## Dual Approval Modes

Controlled by `mcpApprovalMode` in venue settings (`PATCH /api/v1/venue/settings`):

### 1. `out_of_band` (Default — Recommended)

- Calling `end_session` or `stop_all_rigs` creates a pending row in `ai_action_approvals` (`APPROVAL_TTL_MS = 15 minutes`), logs `pending_approval` to the audit trail, and broadcasts `ai.approval_requested` over `/ws/live` (`channel=ai`).
- Tool returns `{ status: "pending_approval", approvalId, impactSummary }`.
- Human staff approve or reject in `/admin` or `/kiosk` via:
  - `GET /api/v1/ai/approvals?status=pending`
  - `POST /api/v1/ai/approvals/:id/approve`
  - `POST /api/v1/ai/approvals/:id/reject`
- Approval resolution executes the action once, records the immutable audit entry, and emits `ai.approval_resolved`.

### 2. `in_band`

- Initial call returns `{ status: "confirmation_required", approvalId, confirmationToken, impactSummary }`.
- Only the SHA-256 hash of `confirmationToken` (`mcp_confirm_...`) is persisted; comparison uses `crypto.timingSafeEqual`.
- The MCP client confirms by re-calling the tool with the exact same arguments plus `confirmationToken`.

## Audit Logging & PII Redaction

- Every tool call, approval request, execution, rejection, and error writes an audit row queried via `GET /api/v1/ai/audit-logs` (staff auth).
- `redactAuditArgs()` recursively strips forbidden PII and secret keys (`email`, `phone`, `waiverConsentText`, `signatureName`, `password`, `token`, `secret`, `apiKey`, `confirmationToken`, etc.) and applies `redactPiiText()` to string values and error messages.
- Safe approval API responses (`toSafeApprovalResponse()`) omit `confirmationTokenHash`.

## Example JSON-RPC Requests

```bash
# 1. Initialize handshake
curl -s http://localhost:4100/mcp \
  -H "Content-Type: application/json" \
  -H "X-API-Key: <MCP_API_KEY>" \
  -d '{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2024-11-05","capabilities":{},"clientInfo":{"name":"example-client","version":"1.0.0"}}}'

# 2. List tools
curl -s http://localhost:4100/mcp \
  -H "Content-Type: application/json" \
  -H "X-API-Key: <MCP_API_KEY>" \
  -d '{"jsonrpc":"2.0","id":2,"method":"tools/list"}'

# 3. Call a read tool
curl -s http://localhost:4100/mcp \
  -H "Content-Type: application/json" \
  -H "X-API-Key: <MCP_API_KEY>" \
  -d '{"jsonrpc":"2.0","id":3,"method":"tools/call","params":{"name":"get_venue_summary","arguments":{}}}'
```

Notifications (messages without `id` or methods starting with `notifications/`) return HTTP `204` with no body.
