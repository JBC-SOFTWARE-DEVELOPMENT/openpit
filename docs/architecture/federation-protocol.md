# Federation Protocol (Venue ↔ OpenLaps Hub)

OpenPit venues run completely offline-first. Federation with an OpenLaps Hub (`apps/hub`) is optional, asynchronous, zero-PII, and protected by HMAC-SHA256 request signing plus strict Zod boundary schemas.

## Sequence Flow

```mermaid
sequenceDiagram
  participant Venue as Venue Server (apps/venue-server)
  participant Outbox as SQLite federation_outbox
  participant Hub as OpenLaps Hub (apps/hub)

  Venue->>Hub: POST /api/v1/venues/register (slug, name, ...)
  Hub-->>Venue: 201 { venue (pending|approved), sharedSecret (shown once) }
  Note over Hub: Admin approves venue if registrationMode = approval_required

  Venue->>Outbox: Enqueue lap.upsert or lap.retract (versioned, zero-PII)
  Venue->>Hub: POST /api/v1/ingest<br/>X-OpenPit-Venue, X-OpenPit-Timestamp, X-OpenPit-Signature
  Hub->>Hub: Verify HMAC-SHA256 & ±300s skew BEFORE checking approval status
  Hub->>Hub: Validate strict schema + monotonic version / tombstone
  Hub-->>Venue: 202 { ok, action: inserted|updated|retracted|retracted_unknown } or 200 ignored_stale

  Venue->>Hub: GET /api/v1/leaderboards/pull?sim=...&trackSlug=...
  Hub-->>Venue: { entries: HubPullEntryDto[] } (strict zero-PII DTO)
  Venue->>Venue: Re-validate with HubPullEntrySchema.strict() & cache locally
```

## HMAC-SHA256 Signing

Implemented in `packages/protocol/src/hmac.ts` (`@openpit/protocol/hmac`):

- **Signed string**: `` `${timestampSec}.${rawBody}` `` where `timestampSec` is a non-negative integer Unix timestamp in seconds and `rawBody` is the exact JSON request body string.
- **Digest**: Lowercase 64-char hex HMAC-SHA256 using the venue's `sharedSecret`.
- **Verification**: Validates hex shape, enforces `|nowSec - timestampSec| <= 300` seconds (replay protection), and compares raw bytes with `crypto.timingSafeEqual`.
- **HTTP Headers**:
  - `X-OpenPit-Venue`: lowercase venue slug
  - `X-OpenPit-Timestamp`: Unix epoch seconds
  - `X-OpenPit-Signature`: hex HMAC-SHA256 digest

On `POST /api/v1/ingest`, the Hub verifies the HMAC signature **before** checking whether `venue.status === "approved"` so callers cannot enumerate venue status without possessing the secret.

## Venue Registration & Lifecycle

| Endpoint | Auth | Purpose |
| --- | --- | --- |
| `POST /api/v1/venues/register` | Public | Registers a venue slug (`status`: `pending` or `approved` depending on `registrationMode`). Returns `sharedSecret` **once**. |
| `GET /api/v1/venues` | Public | Lists approved, visible venues and valid lap counts (never exposes `sharedSecret`). |
| `GET /api/v1/admin/venues` | Hub Admin | Lists all venues including `pending` and `revoked`. |
| `POST /api/v1/admin/venues/:slug/approve` | Hub Admin | Approves a venue and sets `verifiedBadge` / `visible`. |
| `POST /api/v1/admin/venues/:slug/revoke` | Hub Admin | Revokes a venue from submitting laps or managing inter-venue rooms. |
| `PATCH /api/v1/admin/settings` | Hub Admin | Updates hub `name` and `registrationMode` (`approval_required` or `open`). |

## Outbox Wire Schemas & Tombstones

`HubOutboxEventSchema` (`packages/protocol/src/federation.ts`) is a discriminated union on `eventType`:

- **`lap.upsert`** (`HubLapSubmissionSchema.strict()`): `eventId`, `version`, `venueSlug`, `lapId`, `driverPublicId`, `passportId?`, `driverHandle`, `sim`, `trackSlug`, `carSlug`, `carClass?`, `lapTimeMs`, `sectorTimesMs`, `isValid`, `verifiedContent`, `fixedSetup`, `assistsUsed`, `recordedAt`.
- **`lap.retract`** (`HubLapRetractionSchema.strict()`): `eventId`, `version`, `venueSlug`, `lapId`, `reason`, `retractedAt`.

Key invariants enforced by `apps/hub/src/routes/ingest.ts`:

- Rejects unexpected keys on both outer envelope (`ALLOWED_ENVELOPE_KEYS`) and inner payload (`.strict()`).
- Enforces `event.eventId === event.payload.eventId` and `event.payload.venueSlug === X-OpenPit-Venue`.
- Verifies `verifiedContent` server-side against the Hub's canonical `canonical_content` table (`isOfficialCombo`).
- Applies monotonic `version` checks so delayed duplicates return `200 { action: "ignored_stale" }`.
- Stores out-of-order retractions in `global_lap_tombstones` so late arriving older `lap.upsert` versions cannot resurrect retracted laps.

## Delivery, Retries & Global Pull

Venue `FederationClient` (`apps/venue-server/src/services/federation-client.ts`):

- **Batching**: `DEFAULT_BATCH_LIMIT = 25`, `DEFAULT_LEASE_MS = 60_000`, `DEFAULT_TIMEOUT_MS = 5_000`.
- **Backoff**: `computeBackoffSeconds(attempts) = min(3600, 15 * 2^(attempts - 1))`, up to `DEFAULT_MAX_ATTEMPTS = 12` before marking dead-letter.
- **Venue endpoints**: `GET/POST/PATCH/DELETE /api/v1/federation/peers`, `GET /api/v1/federation/outbox`, `POST /api/v1/federation/sync`, `POST /api/v1/federation/pull`.
- **Hub pull endpoint**: `GET /api/v1/leaderboards/pull` returns strict `HubPullEntryDto` objects (stripping UI-only fields like `position` and `venueColor`). Venue-server runs `findForbiddenPiiKey()` and `HubPullEntrySchema.strict()` before caching entries locally.

## Driver Passports & Inter-Venue Competitions

- **Passports** (`apps/hub/src/routes/passports.ts`):
  - `POST /api/v1/passports` creates a global `op_...` passport with an scrypt-hashed `OP-XXXX-XXXX-XXXX` claim code.
  - `POST /api/v1/passports/claim` verifies the claim code (rate-limited: 20 attempts / 60s) and links the passport to a venue in `passport_venue_links`.
  - If a passport has venue links, `POST /api/v1/ingest` rejects unlinked venues submitting laps under that `passportId` (`403 PASSPORT_NOT_LINKED`).
  - Public queries: `GET /api/v1/drivers/:handle` and `GET /api/v1/rankings`.
- **Inter-Venue Rooms** (`apps/hub/src/routes/inter-venue.ts`):
  - Mutations (`POST /api/v1/inter-venue`, `/join`, `/:id/rounds`, `/:id/rounds/:roundId/finalize`) require either a Hub admin session or valid HMAC headers from an approved venue.
  - Public reads: `GET /api/v1/inter-venue` and `GET /api/v1/inter-venue/:id`.
