/**
 * Copyright (c) 2026 JBC Software Development LLC & OpenPit Contributors
 * SPDX-License-Identifier: MIT
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import WebSocket from "ws";
import { createVenueServer, type VenueServerInstance } from "../src/app.js";

let server: VenueServerInstance | null = null;

afterEach(async () => {
  if (server) {
    await server.close();
    server = null;
  }
});

async function setupAdmin(srv: VenueServerInstance): Promise<string> {
  const res = await srv.app.inject({
    method: "POST",
    url: "/api/v1/auth/setup",
    payload: { username: "admin", password: "TrackDayPassword!1" },
  });
  expect(res.statusCode).toBe(201);
  const raw = Array.isArray(res.headers["set-cookie"])
    ? res.headers["set-cookie"][0]!
    : String(res.headers["set-cookie"]);
  return raw.split(";")[0]!;
}

describe("Lap Editor & Leaderboards", () => {
  it("supports edit, invalidate, restore, driver reassign, bulk update, version bump, onLapUpdated hook, and formula-safe CSV export", async () => {
    const onLapUpdated = vi.fn();
    server = await createVenueServer({
      dbPath: ":memory:",
      hooks: { onLapUpdated },
    });
    const cookie = await setupAdmin(server);
    const rig = server.repos.rigs.createRig({ id: "rig-1", name: "Rig 1", zone: "main" });
    const session = server.repos.sessions.createSession({
      type: "solo",
      mode: "hotlap",
      status: "running",
      sim: "ac",
      trackSlug: "monza",
      carSlug: "ks_ferrari_488_gt3",
      durationMinutes: 15,
    });
    const d1 = server.repos.drivers.createDriver({
      displayName: "=SUM(A1:A2)",
      handle: "formula_driver",
      email: "d1@example.com",
    });
    const d2 = server.repos.drivers.createDriver({
      displayName: "Clean Driver",
      handle: "clean_driver",
      email: "d2@example.com",
    });

    const lap1 = server.repos.laps.createLap({
      sessionId: session.id,
      rigId: rig.id,
      driverId: d1.id,
      sim: "ac",
      trackSlug: "monza",
      carSlug: "ks_ferrari_488_gt3",
      lapNumber: 1,
      lapTimeMs: 109_000,
      isValid: true,
    });
    const lap2 = server.repos.laps.createLap({
      sessionId: session.id,
      rigId: rig.id,
      driverId: d1.id,
      sim: "ac",
      trackSlug: "monza",
      carSlug: "ks_ferrari_488_gt3",
      lapNumber: 2,
      lapTimeMs: 108_500,
      isValid: true,
    });

    // Pagination clamping & filtering
    const listRes = await server.app.inject({
      method: "GET",
      url: "/api/v1/laps?sim=ac&limit=1&offset=0",
      headers: { cookie },
    });
    expect(listRes.statusCode).toBe(200);
    expect(listRes.json().laps).toHaveLength(1);
    expect(listRes.json().total).toBe(2);

    // Negative offset or limit rejected or clamped cleanly
    const clampedRes = await server.app.inject({
      method: "GET",
      url: "/api/v1/laps?limit=9999&offset=-5",
      headers: { cookie },
    });
    expect(clampedRes.statusCode).toBe(200);
    expect(clampedRes.json().limit).toBeLessThanOrEqual(500);
    expect(clampedRes.json().offset).toBe(0);

    // Invalidate lap1 -> bumps version from 1 to 2 & fires onLapUpdated
    const invRes = await server.app.inject({
      method: "PATCH",
      url: `/api/v1/laps/${lap1.id}`,
      headers: { cookie },
      payload: { isValid: false, invalidReason: "cut_chicane" },
    });
    expect(invRes.statusCode).toBe(200);
    expect(invRes.json().lap.version).toBe(2);
    expect(invRes.json().lap.isValid).toBe(false);
    expect(invRes.json().lap.invalidReason).toBe("cut_chicane");
    expect(onLapUpdated).toHaveBeenCalledTimes(1);

    // Restore + reassign + car/track fix -> version 3
    const fixRes = await server.app.inject({
      method: "PATCH",
      url: `/api/v1/laps/${lap1.id}`,
      headers: { cookie },
      payload: {
        isValid: true,
        invalidReason: null,
        driverId: d2.id,
        carSlug: "ks_porsche_911_gt3_r",
        trackSlug: "spa",
      },
    });
    expect(fixRes.statusCode).toBe(200);
    expect(fixRes.json().lap.version).toBe(3);
    expect(fixRes.json().lap.driverId).toBe(d2.id);
    expect(fixRes.json().lap.carSlug).toBe("ks_porsche_911_gt3_r");
    expect(fixRes.json().lap.trackSlug).toBe("spa");
    expect(onLapUpdated).toHaveBeenCalledTimes(2);

    // Bulk invalidate both laps
    const bulkRes = await server.app.inject({
      method: "POST",
      url: "/api/v1/laps/bulk",
      headers: { cookie },
      payload: {
        ids: [lap1.id, lap2.id],
        action: "invalidate",
        invalidReason: "=HYPERLINK(\"http://bad.example\")",
      },
    });
    expect(bulkRes.statusCode).toBe(200);
    expect(bulkRes.json().updatedCount).toBe(2);
    expect(onLapUpdated).toHaveBeenCalledTimes(4);
    expect(server.repos.laps.getLapById(lap1.id)!.version).toBe(4);
    expect(server.repos.laps.getLapById(lap2.id)!.version).toBe(2);

    // Formula-safe RFC-4180 CSV export
    const csvRes = await server.app.inject({
      method: "GET",
      url: "/api/v1/laps/export.csv",
      headers: { cookie },
    });
    expect(csvRes.statusCode).toBe(200);
    expect(csvRes.headers["content-type"]).toContain("text/csv");
    expect(csvRes.body).toContain("'=SUM(A1:A2)");
    expect(csvRes.body).toContain("'=HYPERLINK");
    expect(csvRes.body).not.toContain("d1@example.com");
  });

  it("builds filtered leaderboards, merges hub_global_cache with isGlobal: true, strips PII, and broadcasts leaderboard.invalidated", async () => {
    server = await createVenueServer({ dbPath: ":memory:" });
    const address = await server.app.listen({ port: 0, host: "127.0.0.1" });
    const ws = new WebSocket(address.replace("http://", "ws://") + "/ws/live?channel=boards");
    await new Promise<void>((resolve) => ws.once("open", () => resolve()));

    try {
      const cookie = await setupAdmin(server);
      const rig = server.repos.rigs.createRig({ id: "rig-1", name: "Rig 1", zone: "main" });
      const session = server.repos.sessions.createSession({
        type: "solo",
        mode: "hotlap",
        status: "running",
        sim: "ac",
        trackSlug: "monza",
        carSlug: "ks_ferrari_488_gt3",
        durationMinutes: 15,
      });
      const localDriver = server.repos.drivers.createDriver({
        displayName: "Local Ace",
        handle: "local_ace",
        email: "local@secret.test",
        phone: "555-9999",
        waiverConsentText: "Secret waiver text",
        tags: ["vip-secret"],
      });

      server.repos.laps.createLap({
        sessionId: session.id,
        rigId: rig.id,
        driverId: localDriver.id,
        sim: "ac",
        trackSlug: "monza",
        carSlug: "ks_ferrari_488_gt3",
        lapNumber: 1,
        lapTimeMs: 108_200,
        isValid: true,
        verifiedContent: true,
        fixedSetup: true,
      });

      // Unverified lap (excluded by verifiedOnly)
      server.repos.laps.createLap({
        sessionId: session.id,
        rigId: rig.id,
        driverId: localDriver.id,
        sim: "ac",
        trackSlug: "monza",
        carSlug: "ks_ferrari_488_gt3",
        lapNumber: 2,
        lapTimeMs: 102_000,
        isValid: true,
        verifiedContent: false,
        fixedSetup: true,
      });

      // Global hub cache entry (faster!)
      server.repos.federation.upsertGlobalCacheEntry({
        id: "global-1",
        hubId: "hub-alpha",
        venueSlug: "miami-gp",
        venueName: "Miami GP",
        driverPublicId: "pub-remote-1",
        driverHandle: "global_alien",
        sim: "ac",
        trackSlug: "monza",
        carSlug: "ks_ferrari_488_gt3",
        lapTimeMs: 107_100,
        verifiedContent: true,
        fixedSetup: true,
        recordedAt: "2026-12-30T10:00:00.000Z",
      });

      const invalidationPromise = new Promise<Record<string, unknown>>((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error("timeout")), 2000);
        ws.on("message", (raw) => {
          const msg = JSON.parse(raw.toString("utf8")) as Record<string, unknown>;
          if (msg.type === "leaderboard.invalidated") {
            clearTimeout(timer);
            resolve(msg);
          }
        });
      });

      const createBoard = await server.app.inject({
        method: "POST",
        url: "/api/v1/leaderboards",
        headers: { cookie },
        payload: {
          slug: "monza-gt3-global",
          title: "Monza GT3 Global",
          mode: "laps",
          includeGlobalTimes: true,
          filters: {
            sim: "ac",
            trackSlug: "monza",
            verifiedOnly: true,
            fixedSetupOnly: true,
          },
        },
      });
      expect(createBoard.statusCode).toBe(201);
      const invalidation = await invalidationPromise;
      expect(invalidation.type).toBe("leaderboard.invalidated");

      const publicList = await server.app.inject({
        method: "GET",
        url: "/api/v1/public/leaderboards",
      });
      expect(publicList.statusCode).toBe(200);
      expect(publicList.json().leaderboards).toHaveLength(1);

      const boardView = await server.app.inject({
        method: "GET",
        url: "/api/v1/public/leaderboards/monza-gt3-global",
      });
      expect(boardView.statusCode).toBe(200);
      const body = boardView.body;
      expect(body).not.toContain("local@secret.test");
      expect(body).not.toContain("555-9999");
      expect(body).not.toContain("Secret waiver text");
      expect(body).not.toContain("vip-secret");

      const entries = boardView.json().entries as Array<{
        rank: number;
        driverHandle: string;
        lapTimeMs: number;
        isGlobal: boolean;
        gapMs: number;
      }>;
      expect(entries).toHaveLength(2);
      expect(entries[0]).toMatchObject({
        rank: 1,
        driverHandle: "global_alien",
        lapTimeMs: 107_100,
        isGlobal: true,
        gapMs: 0,
      });
      expect(entries[1]).toMatchObject({
        rank: 2,
        driverHandle: "local_ace",
        lapTimeMs: 108_200,
        isGlobal: false,
        gapMs: 1_100,
      });
    } finally {
      ws.close();
    }
  });

  it("preserves includeEventGuests: false when PATCH replaces filters without specifying it, and supports verifiedOnly=false / fixedSetupOnly=false query overrides", async () => {
    server = await createVenueServer({ dbPath: ":memory:" });
    const cookie = await setupAdmin(server);
    const rig = server.repos.rigs.createRig({ id: "rig-1", name: "Rig 1", zone: "main" });
    const session = server.repos.sessions.createSession({
      type: "open_track",
      mode: "hotlap",
      status: "running",
      sim: "ac",
      trackSlug: "monza",
      carSlug: "gt3",
      durationMinutes: 10,
    });
    const guest = server.repos.drivers.createDriver({
      displayName: "Guest Driver",
      handle: "guest_drv",
      isEventGuest: true,
    });
    const regular = server.repos.drivers.createDriver({
      displayName: "Regular Driver",
      handle: "reg_drv",
      isEventGuest: false,
    });
    server.repos.laps.createLap({
      sessionId: session.id,
      rigId: rig.id,
      driverId: guest.id,
      sim: "ac",
      trackSlug: "monza",
      carSlug: "gt3",
      lapNumber: 1,
      lapTimeMs: 105_000,
      isValid: true,
      isEventGuest: true,
    });
    server.repos.laps.createLap({
      sessionId: session.id,
      rigId: rig.id,
      driverId: regular.id,
      sim: "ac",
      trackSlug: "monza",
      carSlug: "gt3",
      lapNumber: 1,
      lapTimeMs: 110_000,
      isValid: true,
      verifiedContent: false,
      fixedSetup: false,
      isEventGuest: false,
    });

    const created = await server.app.inject({
      method: "POST",
      url: "/api/v1/leaderboards",
      headers: { cookie },
      payload: {
        slug: "strict-monza",
        title: "Strict Monza",
        mode: "laps",
        filters: { sim: "ac", trackSlug: "monza", verifiedOnly: true, fixedSetupOnly: true },
      },
    });
    const boardId = created.json().leaderboard.id as string;

    // PATCH filters without includeEventGuests -> must stay false!
    const patched = await server.app.inject({
      method: "PATCH",
      url: `/api/v1/leaderboards/${boardId}`,
      headers: { cookie },
      payload: {
        filters: { sim: "ac", trackSlug: "monza", verifiedOnly: true, fixedSetupOnly: true },
      },
    });
    expect(patched.statusCode).toBe(200);
    expect(patched.json().leaderboard.filters.includeEventGuests).toBe(false);

    // Default query still excludes unverified regular lap AND event guest
    const strictView = await server.app.inject({
      method: "GET",
      url: "/api/v1/public/leaderboards/strict-monza",
    });
    expect(strictView.json().entries).toHaveLength(0);

    // verifiedOnly=false&fixedSetupOnly=false reveals unverified regular lap while STILL hiding event guest!
    const overriddenView = await server.app.inject({
      method: "GET",
      url: "/api/v1/public/leaderboards/strict-monza?verifiedOnly=false&fixedSetupOnly=false",
    });
    expect(overriddenView.statusCode).toBe(200);
    expect(overriddenView.json().entries).toHaveLength(1);
    expect(overriddenView.json().entries[0].driverHandle).toBe("reg_drv");
  });
});
