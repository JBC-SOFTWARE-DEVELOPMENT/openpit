/**
 * Copyright (c) 2026 JBC Software Development LLC & OpenPit Contributors
 * SPDX-License-Identifier: MIT
 */
import type { DatabaseSync, SQLInputValue } from "node:sqlite";
import {
  HubLapRetractionSchema,
  HubLapSubmissionSchema,
  type SimId,
} from "@openpit/protocol";
import {
  asRow,
  asRows,
  boolToInt,
  intToBool,
  newId,
  nowIso,
  parseJson,
  withTransaction,
  type SqlRow,
} from "../helpers.js";

export type OutboxStatus = "pending" | "delivered" | "dead";
export type OutboxEventType = "lap.upsert" | "lap.retract";

export interface FederationPeerRecord {
  id: string;
  hubName: string;
  hubUrl: string;
  venueSlug: string;
  sharedSecret: string;
  enabled: boolean;
  publishLaps: boolean;
  pullGlobal: boolean;
  lastSyncAt: string | null;
  lastError: string | null;
  createdAt: string;
}

export interface CreateFederationPeerInput {
  id?: string;
  hubName: string;
  hubUrl: string;
  venueSlug: string;
  sharedSecret: string;
  enabled?: boolean;
  publishLaps?: boolean;
  pullGlobal?: boolean;
  createdAt?: string;
}

export interface UpdateFederationPeerInput {
  hubName?: string;
  hubUrl?: string;
  venueSlug?: string;
  sharedSecret?: string;
  enabled?: boolean;
  publishLaps?: boolean;
  pullGlobal?: boolean;
  lastSyncAt?: string | null;
  lastError?: string | null;
}

export interface FederationOutboxRecord {
  id: string;
  peerId: string;
  eventId: string;
  eventType: OutboxEventType;
  entityId: string;
  payload: Record<string, unknown>;
  status: OutboxStatus;
  attempts: number;
  nextRetryAt: string;
  lastError: string | null;
  createdAt: string;
  deliveredAt: string | null;
}

export interface EnqueueOutboxInput {
  eventId?: string;
  eventType: OutboxEventType;
  entityId: string;
  payload: Record<string, unknown>;
  onlyPublishLaps?: boolean;
  nextRetryAt?: string;
}

export interface HubGlobalCacheRecord {
  id: string;
  hubId: string;
  venueSlug: string;
  venueName: string;
  driverPublicId: string;
  driverHandle: string;
  passportId: string | null;
  sim: SimId;
  trackSlug: string;
  carSlug: string;
  carClass: string | null;
  lapTimeMs: number;
  sectorTimesMs: number[];
  verifiedContent: boolean;
  fixedSetup: boolean;
  assistsUsed: string[];
  recordedAt: string;
  fetchedAt: string;
}

export interface UpsertGlobalCacheInput {
  id: string;
  hubId: string;
  venueSlug: string;
  venueName: string;
  driverPublicId: string;
  driverHandle: string;
  passportId?: string | null;
  sim: SimId;
  trackSlug: string;
  carSlug: string;
  carClass?: string | null;
  lapTimeMs: number;
  sectorTimesMs?: number[];
  verifiedContent?: boolean;
  fixedSetup?: boolean;
  assistsUsed?: string[];
  recordedAt: string;
  fetchedAt?: string;
}

export interface GlobalCacheFilter {
  hubId?: string;
  venueSlug?: string;
  sim?: SimId;
  trackSlug?: string;
  carSlug?: string;
  carClass?: string;
  limit?: number;
}

function mapPeer(row: SqlRow): FederationPeerRecord {
  return {
    id: String(row.id),
    hubName: String(row.hub_name),
    hubUrl: String(row.hub_url),
    venueSlug: String(row.venue_slug),
    sharedSecret: String(row.shared_secret),
    enabled: intToBool(row.enabled),
    publishLaps: intToBool(row.publish_laps),
    pullGlobal: intToBool(row.pull_global),
    lastSyncAt: (row.last_sync_at as string | null) ?? null,
    lastError: (row.last_error as string | null) ?? null,
    createdAt: String(row.created_at),
  };
}

function mapOutbox(row: SqlRow): FederationOutboxRecord {
  return {
    id: String(row.id),
    peerId: String(row.peer_id),
    eventId: String(row.event_id),
    eventType: row.event_type as OutboxEventType,
    entityId: String(row.entity_id),
    payload: parseJson<Record<string, unknown>>(row.payload_json as string | null, {}),
    status: row.status as OutboxStatus,
    attempts: Number(row.attempts),
    nextRetryAt: String(row.next_retry_at),
    lastError: (row.last_error as string | null) ?? null,
    createdAt: String(row.created_at),
    deliveredAt: (row.delivered_at as string | null) ?? null,
  };
}

function mapGlobalCache(row: SqlRow): HubGlobalCacheRecord {
  return {
    id: String(row.id),
    hubId: String(row.hub_id),
    venueSlug: String(row.venue_slug),
    venueName: String(row.venue_name),
    driverPublicId: String(row.driver_public_id),
    driverHandle: String(row.driver_handle),
    passportId: (row.passport_id as string | null) ?? null,
    sim: row.sim as SimId,
    trackSlug: String(row.track_slug),
    carSlug: String(row.car_slug),
    carClass: (row.car_class as string | null) ?? null,
    lapTimeMs: Number(row.lap_time_ms),
    sectorTimesMs: parseJson<number[]>(row.sector_times_json as string | null, []),
    verifiedContent: intToBool(row.verified_content),
    fixedSetup: intToBool(row.fixed_setup),
    assistsUsed: parseJson<string[]>(row.assists_used as string | null, []),
    recordedAt: String(row.recorded_at),
    fetchedAt: String(row.fetched_at),
  };
}

function validateOutboxPayload(
  eventType: OutboxEventType,
  payload: Record<string, unknown>,
): Record<string, unknown> {
  if (eventType === "lap.upsert") {
    return HubLapSubmissionSchema.parse(payload) as Record<string, unknown>;
  }
  if (eventType === "lap.retract") {
    return HubLapRetractionSchema.parse(payload) as Record<string, unknown>;
  }
  throw new Error(`Unsupported federation outbox eventType: ${String(eventType)}`);
}

export class FederationRepository {
  constructor(private readonly db: DatabaseSync) {}

  createPeer(input: CreateFederationPeerInput): FederationPeerRecord {
    const id = input.id ?? newId();
    const createdAt = input.createdAt ?? nowIso();
    this.db
      .prepare(
        `INSERT INTO federation_peers (
          id, hub_name, hub_url, venue_slug, shared_secret,
          enabled, publish_laps, pull_global, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        id,
        input.hubName,
        input.hubUrl,
        input.venueSlug,
        input.sharedSecret,
        boolToInt(input.enabled ?? true),
        boolToInt(input.publishLaps ?? true),
        boolToInt(input.pullGlobal ?? true),
        createdAt,
      );
    return this.getPeerById(id)!;
  }

  getPeerById(id: string): FederationPeerRecord | null {
    const row = asRow(this.db.prepare("SELECT * FROM federation_peers WHERE id = ?").get(id));
    return row ? mapPeer(row) : null;
  }

  listPeers(enabledOnly = false): FederationPeerRecord[] {
    if (enabledOnly) {
      return asRows(
        this.db
          .prepare("SELECT * FROM federation_peers WHERE enabled = 1 ORDER BY created_at ASC")
          .all(),
      ).map(mapPeer);
    }
    return asRows(
      this.db.prepare("SELECT * FROM federation_peers ORDER BY created_at ASC").all(),
    ).map(mapPeer);
  }

  updatePeer(id: string, patch: UpdateFederationPeerInput): FederationPeerRecord | null {
    const current = this.getPeerById(id);
    if (!current) return null;
    this.db
      .prepare(
        `UPDATE federation_peers SET
          hub_name = ?,
          hub_url = ?,
          venue_slug = ?,
          shared_secret = ?,
          enabled = ?,
          publish_laps = ?,
          pull_global = ?,
          last_sync_at = ?,
          last_error = ?
        WHERE id = ?`,
      )
      .run(
        patch.hubName ?? current.hubName,
        patch.hubUrl ?? current.hubUrl,
        patch.venueSlug ?? current.venueSlug,
        patch.sharedSecret ?? current.sharedSecret,
        boolToInt(patch.enabled ?? current.enabled),
        boolToInt(patch.publishLaps ?? current.publishLaps),
        boolToInt(patch.pullGlobal ?? current.pullGlobal),
        patch.lastSyncAt !== undefined ? patch.lastSyncAt : current.lastSyncAt,
        patch.lastError !== undefined ? patch.lastError : current.lastError,
        id,
      );
    return this.getPeerById(id);
  }

  deletePeer(id: string): boolean {
    return this.db.prepare("DELETE FROM federation_peers WHERE id = ?").run(id).changes > 0;
  }

  enqueueForAllPeers(input: EnqueueOutboxInput): FederationOutboxRecord[] {
    const validatedPayload = validateOutboxPayload(input.eventType, input.payload);
    const eventId = input.eventId ?? newId();
    const createdAt = nowIso();
    const nextRetryAt = input.nextRetryAt ?? createdAt;
    const onlyPublishLaps = input.onlyPublishLaps ?? true;

    return withTransaction(this.db, () => {
      const peers = this.listPeers(true).filter((peer) =>
        onlyPublishLaps ? peer.publishLaps : true,
      );
      const insertStmt = this.db.prepare(
        `INSERT OR IGNORE INTO federation_outbox (
          id, peer_id, event_id, event_type, entity_id, payload_json,
          status, attempts, next_retry_at, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, 'pending', 0, ?, ?)`,
      );
      const selectStmt = this.db.prepare(
        "SELECT * FROM federation_outbox WHERE peer_id = ? AND event_id = ?",
      );

      const enqueued: FederationOutboxRecord[] = [];
      const payloadJson = JSON.stringify(validatedPayload);
      for (const peer of peers) {
        const result = insertStmt.run(
          newId(),
          peer.id,
          eventId,
          input.eventType,
          input.entityId,
          payloadJson,
          nextRetryAt,
          createdAt,
        );
        if (result.changes > 0) {
          const row = asRow(selectStmt.get(peer.id, eventId));
          if (row) enqueued.push(mapOutbox(row));
        }
      }
      return enqueued;
    });
  }

  getOutboxById(id: string): FederationOutboxRecord | null {
    const row = asRow(this.db.prepare("SELECT * FROM federation_outbox WHERE id = ?").get(id));
    return row ? mapOutbox(row) : null;
  }

  listOutbox(filter?: { peerId?: string; status?: OutboxStatus }): FederationOutboxRecord[] {
    const clauses: string[] = [];
    const params: SQLInputValue[] = [];
    if (filter?.peerId) {
      clauses.push("peer_id = ?");
      params.push(filter.peerId);
    }
    if (filter?.status) {
      clauses.push("status = ?");
      params.push(filter.status);
    }
    const where = clauses.length > 0 ? `WHERE ${clauses.join(" AND ")}` : "";
    return asRows(
      this.db
        .prepare(`SELECT * FROM federation_outbox ${where} ORDER BY created_at ASC`)
        .all(...params),
    ).map(mapOutbox);
  }

  claimPendingBatch(
    limit: number,
    referenceIso = nowIso(),
    leaseMs = 60_000,
  ): FederationOutboxRecord[] {
    if (limit <= 0) return [];
    const leaseUntilIso = new Date(Date.parse(referenceIso) + leaseMs).toISOString();

    return withTransaction(this.db, () => {
      const rows = asRows(
        this.db
          .prepare(
            `SELECT * FROM federation_outbox
             WHERE status = 'pending' AND next_retry_at <= ?
             ORDER BY next_retry_at ASC, created_at ASC
             LIMIT ?`,
          )
          .all(referenceIso, limit),
      );
      if (rows.length === 0) return [];

      const leaseStmt = this.db.prepare(
        `UPDATE federation_outbox
         SET next_retry_at = ?
         WHERE id = ? AND status = 'pending'`,
      );
      const claimed: FederationOutboxRecord[] = [];
      for (const row of rows) {
        const id = String(row.id);
        const res = leaseStmt.run(leaseUntilIso, id);
        if (res.changes > 0) {
          claimed.push(mapOutbox({ ...row, next_retry_at: leaseUntilIso }));
        }
      }
      return claimed;
    });
  }

  markDelivered(id: string, deliveredAt = nowIso()): FederationOutboxRecord | null {
    const result = this.db
      .prepare(
        `UPDATE federation_outbox
         SET status = 'delivered', delivered_at = ?, last_error = NULL
         WHERE id = ? AND status = 'pending'`,
      )
      .run(deliveredAt, id);
    if (result.changes === 0) return null;
    return this.getOutboxById(id);
  }

  markFailed(
    id: string,
    error: string,
    options?: { maxAttempts?: number; retryDelayMs?: number; nowIso?: string },
  ): FederationOutboxRecord | null {
    return withTransaction(this.db, () => {
      const current = this.getOutboxById(id);
      if (!current || current.status !== "pending") return null;

      const maxAttempts = options?.maxAttempts ?? 5;
      const baseDelayMs = options?.retryDelayMs ?? 5000;
      const baseTimeMs = Date.parse(options?.nowIso ?? nowIso());
      const attempts = current.attempts + 1;
      const isDead = attempts >= maxAttempts;
      const delayMs = baseDelayMs * Math.pow(2, attempts - 1);
      const nextRetryAt = new Date(baseTimeMs + delayMs).toISOString();

      const result = this.db
        .prepare(
          `UPDATE federation_outbox
           SET attempts = ?, last_error = ?, status = ?, next_retry_at = ?
           WHERE id = ? AND status = 'pending'`,
        )
        .run(attempts, error, isDead ? "dead" : "pending", nextRetryAt, id);
      if (result.changes === 0) return null;
      return this.getOutboxById(id);
    });
  }

  upsertGlobalCacheEntry(input: UpsertGlobalCacheInput): HubGlobalCacheRecord {
    const fetchedAt = input.fetchedAt ?? nowIso();
    this.db
      .prepare(
        `INSERT INTO hub_global_cache (
          id, hub_id, venue_slug, venue_name, driver_public_id, driver_handle,
          passport_id, sim, track_slug, car_slug, car_class, lap_time_ms,
          sector_times_json, verified_content, fixed_setup, assists_used,
          recorded_at, fetched_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(id) DO UPDATE SET
          hub_id = excluded.hub_id,
          venue_slug = excluded.venue_slug,
          venue_name = excluded.venue_name,
          driver_public_id = excluded.driver_public_id,
          driver_handle = excluded.driver_handle,
          passport_id = excluded.passport_id,
          sim = excluded.sim,
          track_slug = excluded.track_slug,
          car_slug = excluded.car_slug,
          car_class = excluded.car_class,
          lap_time_ms = excluded.lap_time_ms,
          sector_times_json = excluded.sector_times_json,
          verified_content = excluded.verified_content,
          fixed_setup = excluded.fixed_setup,
          assists_used = excluded.assists_used,
          recorded_at = excluded.recorded_at,
          fetched_at = excluded.fetched_at`,
      )
      .run(
        input.id,
        input.hubId,
        input.venueSlug,
        input.venueName,
        input.driverPublicId,
        input.driverHandle,
        input.passportId ?? null,
        input.sim,
        input.trackSlug,
        input.carSlug,
        input.carClass ?? null,
        input.lapTimeMs,
        JSON.stringify(input.sectorTimesMs ?? []),
        boolToInt(input.verifiedContent ?? false),
        boolToInt(input.fixedSetup ?? false),
        JSON.stringify(input.assistsUsed ?? []),
        input.recordedAt,
        fetchedAt,
      );
    const row = asRow(this.db.prepare("SELECT * FROM hub_global_cache WHERE id = ?").get(input.id));
    return mapGlobalCache(row!);
  }

  queryGlobalCache(filter?: GlobalCacheFilter): HubGlobalCacheRecord[] {
    const clauses: string[] = [];
    const params: SQLInputValue[] = [];
    if (filter?.hubId) {
      clauses.push("hub_id = ?");
      params.push(filter.hubId);
    }
    if (filter?.venueSlug) {
      clauses.push("venue_slug = ?");
      params.push(filter.venueSlug);
    }
    if (filter?.sim) {
      clauses.push("sim = ?");
      params.push(filter.sim);
    }
    if (filter?.trackSlug) {
      clauses.push("track_slug = ?");
      params.push(filter.trackSlug);
    }
    if (filter?.carSlug) {
      clauses.push("car_slug = ?");
      params.push(filter.carSlug);
    }
    if (filter?.carClass) {
      clauses.push("car_class = ?");
      params.push(filter.carClass);
    }
    const where = clauses.length > 0 ? `WHERE ${clauses.join(" AND ")}` : "";
    const limitSql = filter?.limit !== undefined ? "LIMIT ?" : "";
    if (filter?.limit !== undefined) params.push(filter.limit);
    return asRows(
      this.db
        .prepare(`SELECT * FROM hub_global_cache ${where} ORDER BY lap_time_ms ASC ${limitSql}`)
        .all(...params),
    ).map(mapGlobalCache);
  }

  retractGlobalCacheEntry(id: string): boolean {
    return this.db.prepare("DELETE FROM hub_global_cache WHERE id = ?").run(id).changes > 0;
  }
}
