/**
 * Copyright (c) 2026 JBC Software Development LLC & OpenPit Contributors
 * SPDX-License-Identifier: MIT
 */
import { randomUUID } from "node:crypto";
import type { DatabaseSync } from "node:sqlite";
import type { FastifyInstance } from "fastify";
import { HubOutboxEventSchema } from "@openpit/protocol";
import { readHeaderString, verifyHmacRequest } from "../auth.js";
import {
  isOfficialCombo,
  withTransaction,
  type GlobalLapRow,
  type GlobalLapTombstoneRow,
  type HubVenueRow,
} from "../db.js";
import { HubError } from "../errors.js";

const ALLOWED_ENVELOPE_KEYS = new Set([
  "id",
  "peerId",
  "eventId",
  "eventType",
  "payload",
  "status",
  "attempts",
  "nextAttemptAt",
  "lastError",
  "createdAt",
  "updatedAt",
]);

function assertNoUnknownEnvelopeKeys(body: unknown): void {
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    throw new HubError("INVALID_PAYLOAD", "Ingest body must be a JSON object", 400);
  }
  const unknownKeys = Object.keys(body).filter((key) => !ALLOWED_ENVELOPE_KEYS.has(key));
  if (unknownKeys.length > 0) {
    throw new HubError(
      "UNKNOWN_ENVELOPE_FIELDS",
      `Rejected unexpected envelope fields: ${unknownKeys.join(", ")}`,
      400,
    );
  }
}

function assertPassportLinkedForVenue(
  db: DatabaseSync,
  passportId: string,
  venueSlug: string,
): void {
  const passport = db
    .prepare("SELECT id FROM passports WHERE id = ?")
    .get(passportId) as { id: string } | undefined;
  if (!passport) {
    throw new HubError("UNKNOWN_PASSPORT", `Passport "${passportId}" does not exist`, 400);
  }

  const linkCountRow = db
    .prepare("SELECT COUNT(*) AS count FROM passport_venue_links WHERE passport_id = ?")
    .get(passportId) as { count: number };
  if (Number(linkCountRow.count) > 0) {
    const venueLink = db
      .prepare(
        "SELECT 1 FROM passport_venue_links WHERE passport_id = ? AND venue_slug = ?",
      )
      .get(passportId, venueSlug);
    if (!venueLink) {
      throw new HubError(
        "PASSPORT_NOT_LINKED",
        `Passport "${passportId}" has not been claimed for venue "${venueSlug}"`,
        403,
      );
    }
  }
}

export function registerIngestRoutes(
  app: FastifyInstance,
  deps: {
    db: DatabaseSync;
    now: () => number;
  },
): void {
  const { db, now } = deps;

  app.post("/api/v1/ingest", async (request, reply) => {
    const venueSlug = readHeaderString(request, "x-openpit-venue")?.toLowerCase() ?? null;
    const timestampHeader = readHeaderString(request, "x-openpit-timestamp");
    const signatureHeader = readHeaderString(request, "x-openpit-signature");

    if (!venueSlug || !timestampHeader || !signatureHeader) {
      throw new HubError(
        "MISSING_AUTH_HEADERS",
        "Missing X-OpenPit-Venue, X-OpenPit-Timestamp, or X-OpenPit-Signature header",
        401,
      );
    }

    const venue = db
      .prepare("SELECT * FROM venues WHERE slug = ?")
      .get(venueSlug) as unknown as HubVenueRow | undefined;

    if (!venue) {
      throw new HubError("INVALID_SIGNATURE", "HMAC signature verification failed", 401);
    }

    // Verify HMAC signature BEFORE checking approval status to avoid leaking venue status oracle.
    if (!verifyHmacRequest(request, venue, now())) {
      throw new HubError("INVALID_SIGNATURE", "HMAC signature verification failed", 401);
    }

    if (venue.status !== "approved") {
      throw new HubError(
        "VENUE_NOT_APPROVED",
        `Venue "${venueSlug}" is ${venue.status} and cannot submit laps`,
        403,
      );
    }

    // Strict zero-PII enforcement: reject any unknown keys on both outer envelope and inner payload.
    assertNoUnknownEnvelopeKeys(request.body);
    const parsed = HubOutboxEventSchema.safeParse(request.body);
    if (!parsed.success) {
      throw new HubError(
        "VALIDATION_ERROR",
        "Inbound federation payload failed strict zero-PII validation",
        400,
        parsed.error.issues,
      );
    }

    const event = parsed.data;
    if (event.eventId !== event.payload.eventId) {
      throw new HubError(
        "EVENT_ID_MISMATCH",
        "Envelope eventId does not match payload eventId",
        400,
      );
    }

    if (event.payload.venueSlug.toLowerCase() !== venue.slug) {
      throw new HubError(
        "VENUE_SLUG_MISMATCH",
        "Payload venueSlug does not match authenticated X-OpenPit-Venue header",
        403,
      );
    }

    const receivedAt = new Date(now()).toISOString();

    if (event.eventType === "lap.upsert") {
      const payload = event.payload;
      if (payload.passportId) {
        assertPassportLinkedForVenue(db, payload.passportId, venue.slug);
      }

      const result = withTransaction(db, () => {
        const existing = db
          .prepare("SELECT id, version FROM global_laps WHERE venue_slug = ? AND lap_id = ?")
          .get(venue.slug, payload.lapId) as Pick<GlobalLapRow, "id" | "version"> | undefined;

        if (existing && payload.version <= existing.version) {
          return {
            statusCode: 200,
            body: {
              ok: true,
              action: "ignored_stale",
              lapId: payload.lapId,
              version: existing.version,
            },
          };
        }

        const tombstone = db
          .prepare(
            "SELECT version FROM global_lap_tombstones WHERE venue_slug = ? AND lap_id = ?",
          )
          .get(venue.slug, payload.lapId) as Pick<GlobalLapTombstoneRow, "version"> | undefined;

        if (!existing && tombstone && payload.version <= tombstone.version) {
          return {
            statusCode: 200,
            body: {
              ok: true,
              action: "ignored_stale",
              lapId: payload.lapId,
              version: tombstone.version,
            },
          };
        }

        const verifiedContent =
          payload.verifiedContent && isOfficialCombo(db, payload.sim, payload.trackSlug, payload.carSlug);

        if (existing) {
          db.prepare(
            `UPDATE global_laps SET
              version = ?,
              event_id = ?,
              driver_public_id = ?,
              passport_id = ?,
              driver_handle = ?,
              sim = ?,
              track_slug = ?,
              car_slug = ?,
              car_class = ?,
              lap_time_ms = ?,
              sector_times_json = ?,
              is_valid = ?,
              retracted = 0,
              retract_reason = NULL,
              verified_content = ?,
              fixed_setup = ?,
              assists_used_json = ?,
              recorded_at = ?,
              received_at = ?
             WHERE id = ?`,
          ).run(
            payload.version,
            event.eventId,
            payload.driverPublicId,
            payload.passportId ?? null,
            payload.driverHandle,
            payload.sim,
            payload.trackSlug,
            payload.carSlug,
            payload.carClass ?? null,
            payload.lapTimeMs,
            JSON.stringify(payload.sectorTimesMs),
            payload.isValid ? 1 : 0,
            verifiedContent ? 1 : 0,
            payload.fixedSetup ? 1 : 0,
            JSON.stringify(payload.assistsUsed),
            payload.recordedAt,
            receivedAt,
            existing.id,
          );
          if (tombstone) {
            db.prepare(
              "DELETE FROM global_lap_tombstones WHERE venue_slug = ? AND lap_id = ?",
            ).run(venue.slug, payload.lapId);
          }
          return {
            statusCode: 202,
            body: {
              ok: true,
              action: "updated",
              lapId: payload.lapId,
              version: payload.version,
              verifiedContent,
            },
          };
        }

        const id = randomUUID();
        db.prepare(
          `INSERT INTO global_laps (
            id, venue_slug, lap_id, version, event_id,
            driver_public_id, passport_id, driver_handle,
            sim, track_slug, car_slug, car_class,
            lap_time_ms, sector_times_json, is_valid,
            retracted, retract_reason, verified_content,
            fixed_setup, assists_used_json, recorded_at, received_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, NULL, ?, ?, ?, ?, ?)`,
        ).run(
          id,
          venue.slug,
          payload.lapId,
          payload.version,
          event.eventId,
          payload.driverPublicId,
          payload.passportId ?? null,
          payload.driverHandle,
          payload.sim,
          payload.trackSlug,
          payload.carSlug,
          payload.carClass ?? null,
          payload.lapTimeMs,
          JSON.stringify(payload.sectorTimesMs),
          payload.isValid ? 1 : 0,
          verifiedContent ? 1 : 0,
          payload.fixedSetup ? 1 : 0,
          JSON.stringify(payload.assistsUsed),
          payload.recordedAt,
          receivedAt,
        );
        if (tombstone) {
          db.prepare(
            "DELETE FROM global_lap_tombstones WHERE venue_slug = ? AND lap_id = ?",
          ).run(venue.slug, payload.lapId);
        }
        return {
          statusCode: 202,
          body: {
            ok: true,
            action: "inserted",
            lapId: payload.lapId,
            version: payload.version,
            verifiedContent,
          },
        };
      });

      return reply.code(result.statusCode).send(result.body);
    }

    // eventType === "lap.retract"
    const payload = event.payload;
    const result = withTransaction(db, () => {
      const existing = db
        .prepare("SELECT id, version FROM global_laps WHERE venue_slug = ? AND lap_id = ?")
        .get(venue.slug, payload.lapId) as Pick<GlobalLapRow, "id" | "version"> | undefined;

      if (!existing) {
        const tombstone = db
          .prepare(
            "SELECT version FROM global_lap_tombstones WHERE venue_slug = ? AND lap_id = ?",
          )
          .get(venue.slug, payload.lapId) as Pick<GlobalLapTombstoneRow, "version"> | undefined;

        if (tombstone && payload.version <= tombstone.version) {
          return {
            statusCode: 200,
            body: {
              ok: true,
              action: "ignored_stale",
              lapId: payload.lapId,
              version: tombstone.version,
            },
          };
        }

        db.prepare(
          `INSERT INTO global_lap_tombstones (venue_slug, lap_id, version, event_id, reason, retracted_at)
           VALUES (?, ?, ?, ?, ?, ?)
           ON CONFLICT (venue_slug, lap_id) DO UPDATE SET
             version = excluded.version,
             event_id = excluded.event_id,
             reason = excluded.reason,
             retracted_at = excluded.retracted_at`,
        ).run(
          venue.slug,
          payload.lapId,
          payload.version,
          event.eventId,
          payload.reason,
          payload.retractedAt,
        );

        return {
          statusCode: 202,
          body: {
            ok: true,
            action: "retracted_unknown",
            lapId: payload.lapId,
            version: payload.version,
          },
        };
      }

      if (payload.version <= existing.version) {
        return {
          statusCode: 200,
          body: {
            ok: true,
            action: "ignored_stale",
            lapId: payload.lapId,
            version: existing.version,
          },
        };
      }

      db.prepare(
        `UPDATE global_laps SET
          version = ?,
          event_id = ?,
          is_valid = 0,
          retracted = 1,
          retract_reason = ?,
          received_at = ?
         WHERE id = ?`,
      ).run(payload.version, event.eventId, payload.reason, receivedAt, existing.id);

      db.prepare(
        "DELETE FROM global_lap_tombstones WHERE venue_slug = ? AND lap_id = ?",
      ).run(venue.slug, payload.lapId);

      return {
        statusCode: 202,
        body: {
          ok: true,
          action: "retracted",
          lapId: payload.lapId,
          version: payload.version,
        },
      };
    });

    return reply.code(result.statusCode).send(result.body);
  });
}
