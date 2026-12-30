/**
 * Copyright (c) 2026 JBC Software Development LLC & OpenPit Contributors
 * SPDX-License-Identifier: MIT
 */
import { randomUUID } from "node:crypto";
import type { DatabaseSync } from "node:sqlite";
import { z } from "zod";
import type {
  DriverRecord,
  FederationOutboxRecord,
  HubGlobalCacheRecord,
  LapRecord,
} from "@openpit/database";
import {
  HubLapRetractionSchema,
  HubLapSubmissionSchema,
  HubOutboxEventSchema,
  SimId,
  toPublicDriver,
} from "@openpit/protocol";
import { signFederationPayload } from "@openpit/protocol/hmac";
import { AppError } from "../errors.js";
import type { VenueServerRepos } from "../types.js";
import { findForbiddenPiiKey, redactPiiText } from "./webhooks.js";

const DEFAULT_TIMEOUT_MS = 5_000;
const DEFAULT_BATCH_LIMIT = 25;
const DEFAULT_LEASE_MS = 60_000;
const DEFAULT_MAX_ATTEMPTS = 12;
const MAX_BACKOFF_SECONDS = 3_600;

export function computeBackoffSeconds(attempts: number): number {
  const exp = Math.max(0, Math.trunc(attempts) - 1);
  if (exp >= 9) return MAX_BACKOFF_SECONDS;
  return Math.min(MAX_BACKOFF_SECONDS, 15 * 2 ** exp);
}

const HubPullEntrySchema = z
  .object({
    id: z.string().min(1).optional(),
    lapId: z.string().min(1).optional(),
    venueSlug: z.string().min(1),
    venueName: z.string().min(1).optional(),
    driverPublicId: z.string().min(1),
    driverHandle: z.string().min(1),
    passportId: z.string().min(1).nullable().optional(),
    sim: SimId,
    trackSlug: z.string().min(1),
    carSlug: z.string().min(1),
    carClass: z.string().min(1).nullable().optional(),
    lapTimeMs: z.number().int().positive(),
    sectorTimesMs: z.array(z.number().int().positive()).default([]),
    verifiedContent: z.boolean().default(false),
    fixedSetup: z.boolean().default(false),
    assistsUsed: z.array(z.string()).default([]),
    recordedAt: z.string().min(1),
  })
  .strict();

export interface PullGlobalTimesFilter {
  sim?: SimId;
  trackSlug?: string;
  carSlug?: string;
  carClass?: string;
  officialOnly?: boolean;
  fixedSetupOnly?: boolean;
  limit?: number;
}

export interface FlushResult {
  attempted: number;
  delivered: number;
  failed: number;
  skipped: number;
  errors: Array<{ outboxId: string; peerId: string; error: string }>;
}

export interface PullGlobalTimesResult {
  peerId: string;
  fetched: number;
  cached: number;
  entries: HubGlobalCacheRecord[];
}

export interface FederationClientDeps {
  db?: DatabaseSync;
  repos: Pick<VenueServerRepos, "venue" | "federation" | "laps" | "drivers">;
  fetchFn?: typeof fetch;
  timeoutMs?: number;
  now?: () => number;
  batchLimit?: number;
  leaseMs?: number;
  maxAttempts?: number;
}

function normalizeBaseUrl(url: string): string {
  return url.replace(/\/+$/, "");
}

function parsePullEntries(raw: unknown): unknown[] {
  if (Array.isArray(raw)) return raw;
  if (raw && typeof raw === "object") {
    const obj = raw as Record<string, unknown>;
    if (Array.isArray(obj.entries)) return obj.entries;
    if (Array.isArray(obj.laps)) return obj.laps;
  }
  throw new AppError("INVALID_HUB_RESPONSE", "Hub pull response must contain an entries array", 502);
}

async function fetchWithTimeout(
  fetchFn: typeof fetch,
  url: string,
  init: RequestInit,
  timeoutMs: number,
): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetchFn(url, { ...init, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

export class FederationClient {
  private readonly db?: DatabaseSync;
  private readonly repos: FederationClientDeps["repos"];
  private readonly fetchFn: typeof fetch;
  private readonly timeoutMs: number;
  private readonly now: () => number;
  private readonly batchLimit: number;
  private readonly leaseMs: number;
  private readonly maxAttempts: number;

  constructor(deps: FederationClientDeps) {
    this.db = deps.db;
    this.repos = deps.repos;
    this.fetchFn = deps.fetchFn ?? globalThis.fetch;
    this.timeoutMs = deps.timeoutMs ?? DEFAULT_TIMEOUT_MS;
    this.now = deps.now ?? Date.now;
    this.batchLimit = deps.batchLimit ?? DEFAULT_BATCH_LIMIT;
    this.leaseMs = deps.leaseMs ?? DEFAULT_LEASE_MS;
    this.maxAttempts = deps.maxAttempts ?? DEFAULT_MAX_ATTEMPTS;
  }

  private nowIso(): string {
    return new Date(this.now()).toISOString();
  }

  private getLatestOutboxEventForLap(lapId: string): FederationOutboxRecord | null {
    if (this.db) {
      const row = this.db
        .prepare(
          "SELECT id FROM federation_outbox WHERE entity_id = ? ORDER BY rowid DESC LIMIT 1",
        )
        .get(lapId) as { id?: string } | undefined;
      return row?.id ? this.repos.federation.getOutboxById(String(row.id)) : null;
    }
    const matching = this.repos.federation.listOutbox().filter((item) => item.entityId === lapId);
    if (matching.length === 0) return null;
    matching.sort((a, b) => Number(b.payload.version ?? 0) - Number(a.payload.version ?? 0));
    return matching[0]!;
  }

  private enqueueEventForPeers(
    eventType: "lap.upsert" | "lap.retract",
    entityId: string,
    eventId: string,
    buildPayload: (venueSlug: string) => Record<string, unknown>,
  ): FederationOutboxRecord[] {
    const peers = this.repos.federation.listPeers(true).filter((peer) => peer.publishLaps);
    if (peers.length === 0) return [];

    const distinctSlugs = new Set(peers.map((p) => p.venueSlug));
    if (distinctSlugs.size === 1 || !this.db) {
      const venueSlug =
        distinctSlugs.size === 1 ? peers[0]!.venueSlug : this.repos.venue.getSettings().slug;
      const payload = buildPayload(venueSlug);
      return this.repos.federation.enqueueForAllPeers({
        eventId,
        eventType,
        entityId,
        payload,
        onlyPublishLaps: true,
        nextRetryAt: this.nowIso(),
      });
    }

    const createdAt = this.nowIso();
    const enqueued: FederationOutboxRecord[] = [];
    this.db.exec("BEGIN IMMEDIATE");
    try {
      const insertStmt = this.db.prepare(
        `INSERT OR IGNORE INTO federation_outbox (
          id, peer_id, event_id, event_type, entity_id, payload_json,
          status, attempts, next_retry_at, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, 'pending', 0, ?, ?)`,
      );
      const selectStmt = this.db.prepare(
        "SELECT id FROM federation_outbox WHERE peer_id = ? AND event_id = ?",
      );
      for (const peer of peers) {
        const payload = buildPayload(peer.venueSlug);
        const res = insertStmt.run(
          randomUUID(),
          peer.id,
          eventId,
          eventType,
          entityId,
          JSON.stringify(payload),
          createdAt,
          createdAt,
        );
        if (res.changes > 0) {
          const row = selectStmt.get(peer.id, eventId) as { id?: string } | undefined;
          if (row?.id) {
            const mapped = this.repos.federation.getOutboxById(String(row.id));
            if (mapped) enqueued.push(mapped);
          }
        }
      }
      this.db.exec("COMMIT");
    } catch (err) {
      this.db.exec("ROLLBACK");
      throw err;
    }
    return enqueued;
  }

  enqueueLapUpsert(
    lap: LapRecord,
    driver?: Pick<
      DriverRecord,
      "publicId" | "displayName" | "handle" | "passportId" | "organizationName" | "isEventGuest"
    > | null,
  ): FederationOutboxRecord[] {
    const resolvedDriver =
      driver !== undefined
        ? driver
        : lap.driverId
          ? this.repos.drivers.getDriverById(lap.driverId)
          : null;

    const isEventGuest = Boolean(lap.isEventGuest || resolvedDriver?.isEventGuest);
    const latestEvent = this.getLatestOutboxEventForLap(lap.id);
    const currentlyPublished = latestEvent?.eventType === "lap.upsert";

    if (isEventGuest) {
      if (currentlyPublished) {
        return this.enqueueLapRetract(lap, "marked_event_guest");
      }
      return [];
    }

    if (!lap.isValid) {
      if (currentlyPublished) {
        return this.enqueueLapRetract(lap, lap.invalidReason ?? "invalidated");
      }
      return [];
    }

    if (!resolvedDriver) {
      if (currentlyPublished) {
        return this.enqueueLapRetract(lap, "driver_unassigned");
      }
      return [];
    }

    const pub = toPublicDriver({
      publicId: resolvedDriver.publicId,
      displayName: resolvedDriver.displayName,
      handle: resolvedDriver.handle,
      passportId: resolvedDriver.passportId ?? null,
      organizationName: resolvedDriver.organizationName ?? null,
    });

    const eventId = `lap.upsert:${lap.id}:v${lap.version}`;
    return this.enqueueEventForPeers("lap.upsert", lap.id, eventId, (venueSlug) =>
      HubLapSubmissionSchema.parse({
        eventId,
        version: lap.version,
        venueSlug,
        lapId: lap.id,
        driverPublicId: pub.publicId,
        passportId: pub.passportId ?? null,
        driverHandle: pub.handle,
        sim: lap.sim,
        trackSlug: lap.trackSlug,
        carSlug: lap.carSlug,
        carClass: lap.carClass ?? null,
        lapTimeMs: lap.lapTimeMs,
        sectorTimesMs: lap.sectorTimesMs,
        isValid: lap.isValid,
        verifiedContent: lap.verifiedContent,
        fixedSetup: lap.fixedSetup,
        assistsUsed: lap.assistsUsed,
        recordedAt: lap.recordedAt,
      }) as Record<string, unknown>,
    );
  }

  enqueueLapRetract(lap: LapRecord, reason: string): FederationOutboxRecord[] {
    const cleanReason = redactPiiText(reason.trim()) || "retracted";
    const eventId = `lap.retract:${lap.id}:v${lap.version}`;
    const retractedAt = this.nowIso();
    return this.enqueueEventForPeers("lap.retract", lap.id, eventId, (venueSlug) =>
      HubLapRetractionSchema.parse({
        eventId,
        version: lap.version,
        venueSlug,
        lapId: lap.id,
        reason: cleanReason,
        retractedAt,
      }) as Record<string, unknown>,
    );
  }

  private claimBatch(peerId?: string): FederationOutboxRecord[] {
    const referenceIso = this.nowIso();
    if (!peerId || !this.db) {
      return this.repos.federation.claimPendingBatch(
        this.batchLimit,
        referenceIso,
        this.leaseMs,
      );
    }

    const leaseUntilIso = new Date(this.now() + this.leaseMs).toISOString();
    this.db.exec("BEGIN IMMEDIATE");
    try {
      const rows = this.db
        .prepare(
          `SELECT id FROM federation_outbox
           WHERE status = 'pending' AND peer_id = ? AND next_retry_at <= ?
           ORDER BY next_retry_at ASC, created_at ASC
           LIMIT ?`,
        )
        .all(peerId, referenceIso, this.batchLimit) as Array<{ id: string }>;

      const leaseStmt = this.db.prepare(
        `UPDATE federation_outbox
         SET next_retry_at = ?
         WHERE id = ? AND status = 'pending'`,
      );
      const claimed: FederationOutboxRecord[] = [];
      for (const row of rows) {
        const res = leaseStmt.run(leaseUntilIso, row.id);
        if (res.changes > 0) {
          const item = this.repos.federation.getOutboxById(row.id);
          if (item) claimed.push(item);
        }
      }
      this.db.exec("COMMIT");
      return claimed;
    } catch (err) {
      this.db.exec("ROLLBACK");
      throw err;
    }
  }

  private releaseLease(id: string): void {
    if (!this.db) return;
    this.db
      .prepare("UPDATE federation_outbox SET next_retry_at = ? WHERE id = ? AND status = 'pending'")
      .run(this.nowIso(), id);
  }

  async flushPending(peerId?: string): Promise<FlushResult> {
    const batch = this.claimBatch(peerId);
    const result: FlushResult = {
      attempted: 0,
      delivered: 0,
      failed: 0,
      skipped: 0,
      errors: [],
    };

    for (const item of batch) {
      if (peerId && item.peerId !== peerId) {
        this.releaseLease(item.id);
        continue;
      }

      const peer = this.repos.federation.getPeerById(item.peerId);
      if (!peer || !peer.enabled) {
        this.releaseLease(item.id);
        result.skipped += 1;
        continue;
      }

      result.attempted += 1;
      const nowMs = this.now();
      const nowIso = new Date(nowMs).toISOString();

      try {
        // Defense-in-depth strict zero-PII re-validation before outbound delivery.
        const validatedPayload =
          item.eventType === "lap.upsert"
            ? HubLapSubmissionSchema.parse(item.payload)
            : HubLapRetractionSchema.parse(item.payload);

        const envelope = HubOutboxEventSchema.parse({
          id: item.id,
          peerId: item.peerId,
          eventId: item.eventId,
          eventType: item.eventType,
          payload: validatedPayload,
          status: "in_flight",
          attempts: item.attempts,
          nextAttemptAt: item.nextRetryAt,
          lastError: item.lastError ?? null,
          createdAt: item.createdAt,
          updatedAt: nowIso,
        });

        const body = JSON.stringify(envelope);
        const timestampSec = Math.floor(nowMs / 1000);
        const signature = signFederationPayload(peer.sharedSecret, timestampSec, body);
        const url = `${normalizeBaseUrl(peer.hubUrl)}/api/v1/ingest`;

        const response = await fetchWithTimeout(
          this.fetchFn,
          url,
          {
            method: "POST",
            headers: {
              "Content-Type": "application/json",
              "X-OpenPit-Venue": peer.venueSlug,
              "X-OpenPit-Timestamp": String(timestampSec),
              "X-OpenPit-Signature": signature,
            },
            body,
          },
          this.timeoutMs,
        );

        if (response.ok) {
          this.repos.federation.markDelivered(item.id, nowIso);
          this.repos.federation.updatePeer(peer.id, {
            lastSyncAt: nowIso,
            lastError: null,
          });
          result.delivered += 1;
        } else {
          const errorMsg = `HTTP ${response.status}`;
          this.recordFailure(item, peer.id, errorMsg, nowIso);
          result.failed += 1;
          result.errors.push({ outboxId: item.id, peerId: peer.id, error: errorMsg });
        }
      } catch (err) {
        const errorMsg = err instanceof Error ? err.message : String(err);
        this.recordFailure(item, peer.id, errorMsg, nowIso);
        result.failed += 1;
        result.errors.push({ outboxId: item.id, peerId: peer.id, error: errorMsg });
      }
    }

    return result;
  }

  private recordFailure(
    item: FederationOutboxRecord,
    peerId: string,
    errorMsg: string,
    nowIso: string,
  ): void {
    const nextAttempts = item.attempts + 1;
    const backoffSec = computeBackoffSeconds(nextAttempts);
    // Compute retryDelayMs such that FederationRepository's retryDelayMs * 2^(attempts - 1)
    // equals the exact capped backoffSec * 1000 (max 3600s).
    const retryDelayMs = (backoffSec * 1000) / 2 ** Math.max(0, nextAttempts - 1);

    this.repos.federation.markFailed(item.id, errorMsg, {
      maxAttempts: this.maxAttempts,
      retryDelayMs,
      nowIso,
    });
    this.repos.federation.updatePeer(peerId, { lastError: errorMsg });
  }

  async pullGlobalTimes(
    peerId: string,
    filters: PullGlobalTimesFilter = {},
  ): Promise<PullGlobalTimesResult> {
    const peer = this.repos.federation.getPeerById(peerId);
    if (!peer) {
      throw new AppError("PEER_NOT_FOUND", `Federation peer ${peerId} not found`, 404);
    }
    if (!peer.enabled || !peer.pullGlobal) {
      throw new AppError(
        "PEER_PULL_DISABLED",
        `Global leaderboard pull is disabled for peer ${peerId}`,
        409,
      );
    }

    const url = new URL(`${normalizeBaseUrl(peer.hubUrl)}/api/v1/leaderboards/pull`);
    if (filters.sim) url.searchParams.set("sim", filters.sim);
    if (filters.trackSlug) url.searchParams.set("trackSlug", filters.trackSlug);
    if (filters.carSlug) url.searchParams.set("carSlug", filters.carSlug);
    if (filters.carClass) url.searchParams.set("carClass", filters.carClass);
    if (filters.officialOnly !== undefined) {
      url.searchParams.set("officialOnly", String(filters.officialOnly));
    }
    if (filters.fixedSetupOnly !== undefined) {
      url.searchParams.set("fixedSetupOnly", String(filters.fixedSetupOnly));
    }
    if (filters.limit !== undefined) {
      url.searchParams.set("limit", String(Math.min(500, Math.max(1, Math.trunc(filters.limit)))));
    }

    let response: Response;
    try {
      response = await fetchWithTimeout(
        this.fetchFn,
        url.toString(),
        {
          method: "GET",
          headers: {
            Accept: "application/json",
            "X-OpenPit-Venue": peer.venueSlug,
          },
        },
        this.timeoutMs,
      );
    } catch (err) {
      const errorMsg = err instanceof Error ? err.message : String(err);
      this.repos.federation.updatePeer(peer.id, { lastError: errorMsg });
      throw new AppError("HUB_UNREACHABLE", `Failed to reach hub: ${errorMsg}`, 502);
    }

    if (!response.ok) {
      const errorMsg = `Hub pull returned HTTP ${response.status}`;
      this.repos.federation.updatePeer(peer.id, { lastError: errorMsg });
      throw new AppError("HUB_PULL_FAILED", errorMsg, 502);
    }

    let json: unknown;
    try {
      json = await response.json();
    } catch {
      throw new AppError("INVALID_HUB_RESPONSE", "Hub pull response was not valid JSON", 502);
    }

    const rawEntries = parsePullEntries(json);
    const forbiddenKey = findForbiddenPiiKey(rawEntries);
    if (forbiddenKey) {
      const errorMsg = `Rejected hub pull payload containing forbidden field ${forbiddenKey}`;
      this.repos.federation.updatePeer(peer.id, { lastError: errorMsg });
      throw new AppError("HUB_PII_REJECTED", errorMsg, 502);
    }

    const parsedEntries = rawEntries.map((entry) => {
      const parsed = HubPullEntrySchema.safeParse(entry);
      if (!parsed.success) {
        throw new AppError(
          "INVALID_HUB_ENTRY",
          "Hub pull entry failed strict zero-PII validation",
          502,
          parsed.error.issues,
        );
      }
      return parsed.data;
    });

    const fetchedAt = this.nowIso();
    const cached: HubGlobalCacheRecord[] = [];
    for (const entry of parsedEntries) {
      const entryKey =
        entry.id ??
        entry.lapId ??
        `${entry.venueSlug}:${entry.driverPublicId}:${entry.sim}:${entry.trackSlug}:${entry.carSlug}:${entry.lapTimeMs}:${entry.recordedAt}`;
      cached.push(
        this.repos.federation.upsertGlobalCacheEntry({
          id: `${peer.id}:${entryKey}`,
          hubId: peer.id,
          venueSlug: entry.venueSlug,
          venueName: entry.venueName ?? entry.venueSlug,
          driverPublicId: entry.driverPublicId,
          driverHandle: entry.driverHandle,
          passportId: entry.passportId ?? null,
          sim: entry.sim,
          trackSlug: entry.trackSlug,
          carSlug: entry.carSlug,
          carClass: entry.carClass ?? null,
          lapTimeMs: entry.lapTimeMs,
          sectorTimesMs: entry.sectorTimesMs,
          verifiedContent: entry.verifiedContent,
          fixedSetup: entry.fixedSetup,
          assistsUsed: entry.assistsUsed,
          recordedAt: entry.recordedAt,
          fetchedAt,
        }),
      );
    }

    this.repos.federation.updatePeer(peer.id, {
      lastSyncAt: fetchedAt,
      lastError: null,
    });

    return {
      peerId: peer.id,
      fetched: rawEntries.length,
      cached: cached.length,
      entries: cached,
    };
  }
}
