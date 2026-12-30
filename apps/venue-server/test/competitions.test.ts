/**
 * Copyright (c) 2026 JBC Software Development LLC & OpenPit Contributors
 * SPDX-License-Identifier: MIT
 */
import { afterEach, describe, expect, it } from "vitest";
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

async function createRig(srv: VenueServerInstance, cookie: string, id: string, name: string) {
  const res = await srv.app.inject({
    method: "POST",
    url: "/api/v1/rigs",
    headers: { cookie },
    payload: { id, name, zone: "main" },
  });
  expect(res.statusCode).toBe(201);
  return res.json() as { rig: { id: string }; rigToken: string };
}

describe("GroupSessionService & routes", () => {
  it("hosts group lobby with server bundle, generates acmanager:// Remote Join URI, joins, and rejoins a rig", async () => {
    server = await createVenueServer({
      dbPath: ":memory:",
      supervisorOptions: { externalHost: "203.0.113.50" },
    });
    const cookie = await setupAdmin(server);
    const rig1 = await createRig(server, cookie, "rig-1", "Rig 1");
    await createRig(server, cookie, "rig-2", "Rig 2");

    // Locked-to-staff policy denies customer self-host from rig token
    const deniedSelfHost = await server.app.inject({
      method: "POST",
      url: "/api/v1/groups",
      headers: { "x-rig-token": rig1.rigToken },
      payload: {
        title: "Self Host Blocked",
        mode: "race_group",
        sim: "ac",
        trackSlug: "spa",
        carSlug: "ks_ferrari_488_gt3",
        durationMinutes: 20,
        rigIds: ["rig-1"],
        selfHosted: true,
      },
    });
    expect(deniedSelfHost.statusCode).toBe(403);

    // Enable full_self_service policy -> self-host allowed
    await server.app.inject({
      method: "PATCH",
      url: "/api/v1/venue/settings",
      headers: { cookie },
      payload: { rigLauncherPolicy: "full_self_service" },
    });

    const hostRes = await server.app.inject({
      method: "POST",
      url: "/api/v1/groups",
      headers: { "x-rig-token": rig1.rigToken },
      payload: {
        title: "Spa GT3 Group",
        mode: "race_group",
        sim: "ac",
        trackSlug: "spa",
        carSlug: "ks_ferrari_488_gt3",
        durationMinutes: 20,
        rigIds: ["rig-1"],
        selfHosted: true,
        password: "secret",
      },
    });
    expect(hostRes.statusCode).toBe(201);
    const { session, serverBundle } = hostRes.json() as {
      session: { id: string; joinUri: string };
      serverBundle: { files: Array<{ path: string }> };
    };
    expect(serverBundle.files.some((f) => f.path === "server_cfg.ini")).toBe(true);
    expect(session.joinUri).toContain("acmanager://race/online/join");

    // Enable public remote join with AC Content Manager quick-join URI
    const remoteRes = await server.app.inject({
      method: "POST",
      url: `/api/v1/groups/${session.id}/remote-join`,
      headers: { cookie },
      payload: {
        enabled: true,
        remoteSeats: 6,
        serverHost: "198.51.100.10",
        httpPort: 8085,
        password: "secret",
      },
    });
    expect(remoteRes.statusCode).toBe(200);
    expect(remoteRes.json().session.joinUri).toBe(
      "acmanager://race/online/join?ip=198.51.100.10&httpPort=8085&password=secret",
    );

    // Public remote lobbies endpoint strips password
    const pubGroups = await server.app.inject({
      method: "GET",
      url: "/api/v1/public/groups",
    });
    expect(pubGroups.statusCode).toBe(200);
    expect(pubGroups.json().groups).toHaveLength(1);
    expect(pubGroups.json().groups[0].joinUri).toBe(
      "acmanager://race/online/join?ip=198.51.100.10&httpPort=8085",
    );
    expect(pubGroups.body).not.toContain("secret");

    // Join rig-2 into running group
    const joinRes = await server.app.inject({
      method: "POST",
      url: `/api/v1/groups/${session.id}/join`,
      headers: { cookie },
      payload: { rigId: "rig-2" },
    });
    expect(joinRes.statusCode).toBe(200);
    expect(server.repos.rigs.getRigById("rig-2")!.activeSessionId).toBe(session.id);

    // End rig-2 and then rejoin rig-2 cleanly
    server.coordinator.endSession("rig-2", "disconnect", false);
    expect(server.repos.rigs.getRigById("rig-2")!.activeSessionId).toBeNull();

    const rejoinRes = await server.app.inject({
      method: "POST",
      url: `/api/v1/groups/${session.id}/rejoin`,
      headers: { cookie },
      payload: { rigId: "rig-2" },
    });
    expect(rejoinRes.statusCode).toBe(200);
    expect(server.repos.rigs.getRigById("rig-2")!.activeSessionId).toBe(session.id);
    expect(server.repos.sessions.getSessionRig(session.id, "rig-2")?.leftAt).toBeNull();
  });
});

describe("ChallengeService & routes", () => {
  it("enforces 90-day limit, auto-opens/closes via tickSchedule, and launches locked hotlap sessions via Send Rigs In", async () => {
    let nowMs = Date.parse("2026-12-01T00:00:00.000Z");
    server = await createVenueServer({
      dbPath: ":memory:",
      now: () => nowMs,
    });
    const cookie = await setupAdmin(server);
    await createRig(server, cookie, "rig-1", "Rig 1");
    await createRig(server, cookie, "rig-2", "Rig 2");

    // > 90 days rejected
    const tooLong = await server.app.inject({
      method: "POST",
      url: "/api/v1/challenges",
      headers: { cookie },
      payload: {
        title: "Too Long",
        sim: "ac",
        trackSlug: "monza",
        carSlug: "ks_ferrari_488_gt3",
        startsAt: "2026-12-02T00:00:00.000Z",
        endsAt: "2027-04-01T00:00:00.000Z",
      },
    });
    expect(tooLong.statusCode).toBe(400);

    // Valid future challenge starts as draft
    const createRes = await server.app.inject({
      method: "POST",
      url: "/api/v1/challenges",
      headers: { cookie },
      payload: {
        title: "December Monza Hotlap",
        sim: "ac",
        trackSlug: "monza",
        carSlug: "ks_ferrari_488_gt3",
        startsAt: "2026-12-05T00:00:00.000Z",
        endsAt: "2026-12-20T00:00:00.000Z",
        rules: { fixedSetup: true, assistsAllowed: false },
      },
    });
    expect(createRes.statusCode).toBe(201);
    const { challenge } = createRes.json() as {
      challenge: { id: string; status: string; leaderboardSlug: string };
    };
    expect(challenge.status).toBe("draft");
    expect(challenge.leaderboardSlug).toBeTruthy();

    // Sending rigs into draft challenge returns 409
    const earlySend = await server.app.inject({
      method: "POST",
      url: `/api/v1/challenges/${challenge.id}/send-rigs`,
      headers: { cookie },
      payload: { rigIds: ["rig-1"], durationMinutes: 15 },
    });
    expect(earlySend.statusCode).toBe(409);

    // Advance into active window -> tickSchedule opens it
    nowMs = Date.parse("2026-12-06T12:00:00.000Z");
    const openTick = server.challenges.tickSchedule(nowMs);
    expect(openTick.openedIds).toContain(challenge.id);
    expect(server.repos.competitions.getChallengeById(challenge.id)?.status).toBe("active");

    // Send rigs in launches locked hotlap session
    const sendRes = await server.app.inject({
      method: "POST",
      url: `/api/v1/challenges/${challenge.id}/send-rigs`,
      headers: { cookie },
      payload: { rigIds: ["rig-1", "rig-2"], durationMinutes: 15 },
    });
    expect(sendRes.statusCode).toBe(201);
    expect(sendRes.json().session.type).toBe("challenge");
    expect(sendRes.json().session.mode).toBe("hotlap");
    expect(server.repos.rigs.getRigById("rig-1")!.activeSessionId).toBe(sendRes.json().session.id);

    // Advance past endsAt (20 days exceeds the 7-day admin session TTL, so re-authenticate)
    nowMs = Date.parse("2026-12-21T00:00:00.000Z");
    const loginRes = await server.app.inject({
      method: "POST",
      url: "/api/v1/auth/login",
      payload: { username: "admin", password: "TrackDayPassword!1" },
    });
    expect(loginRes.statusCode).toBe(200);
    const rawCookie = Array.isArray(loginRes.headers["set-cookie"])
      ? loginRes.headers["set-cookie"][0]!
      : String(loginRes.headers["set-cookie"]);
    const freshCookie = rawCookie.split(";")[0]!;

    const closeTick = await server.app.inject({
      method: "POST",
      url: "/api/v1/challenges/tick",
      headers: { cookie: freshCookie },
    });
    expect(closeTick.statusCode).toBe(200);
    expect(closeTick.json().closedIds).toContain(challenge.id);
    expect(server.repos.competitions.getChallengeById(challenge.id)?.status).toBe("closed");
  });
});

describe("LeagueService & routes", () => {
  it("splits heats when checked-in drivers exceed rigs, advances stages one button, and recalculates points on penalties/DSQ", async () => {
    server = await createVenueServer({ dbPath: ":memory:" });
    const cookie = await setupAdmin(server);
    await createRig(server, cookie, "rig-1", "Rig 1");
    await createRig(server, cookie, "rig-2", "Rig 2");

    // Create 5 drivers
    const drivers = Array.from({ length: 5 }, (_, i) =>
      server!.repos.drivers.createDriver({
        displayName: `Driver ${i + 1}`,
        handle: `driver_${i + 1}`,
        email: `driver${i + 1}@example.com`,
        phone: `555-010${i}`,
      }),
    );

    const createLeagueRes = await server.app.inject({
      method: "POST",
      url: "/api/v1/leagues",
      headers: { cookie },
      payload: {
        name: "Winter GT3 Championship",
        sim: "ac",
        format: "heats_mains",
        points: [25, 18, 15, 12, 10],
      },
    });
    expect(createLeagueRes.statusCode).toBe(201);
    const leagueId = createLeagueRes.json().league.id as string;

    // Register & check in all 5 drivers
    for (let i = 0; i < drivers.length; i++) {
      const entryRes = await server.app.inject({
        method: "POST",
        url: `/api/v1/leagues/${leagueId}/entries`,
        headers: { cookie },
        payload: {
          driverId: drivers[i]!.id,
          checkedIn: true,
          seedOrder: i + 1,
        },
      });
      expect(entryRes.statusCode).toBe(201);
    }

    // Split heats across 2 rigs -> ceil(5/2) = 3 balanced heats (max 2 per heat)
    const splitRes = await server.app.inject({
      method: "POST",
      url: `/api/v1/leagues/${leagueId}/split-heats`,
      headers: { cookie },
      payload: { availableRigCount: 2 },
    });
    expect(splitRes.statusCode).toBe(200);
    expect(splitRes.json().heatCount).toBe(3);
    const entries = server.repos.competitions.listLeagueEntries(leagueId);
    const countsByHeat = new Map<number, number>();
    for (const entry of entries) {
      expect(entry.heatNumber).toBeGreaterThanOrEqual(1);
      expect(entry.heatNumber).toBeLessThanOrEqual(3);
      countsByHeat.set(entry.heatNumber!, (countsByHeat.get(entry.heatNumber!) ?? 0) + 1);
    }
    for (const count of countsByHeat.values()) {
      expect(count).toBeLessThanOrEqual(2);
    }

    // Create round & advance through ALL stages one click at a time
    const roundRes = await server.app.inject({
      method: "POST",
      url: `/api/v1/leagues/${leagueId}/rounds`,
      headers: { cookie },
      payload: { roundNumber: 1, name: "Round 1 Monza", trackSlug: "monza" },
    });
    expect(roundRes.statusCode).toBe(201);
    const roundId = roundRes.json().round.id as string;
    expect(roundRes.json().round.stage).toBe("checkin");

    const expectedStages = ["practice", "qualifying", "heats", "mains", "feature", "complete"];
    for (const expectedStage of expectedStages) {
      const adv = await server.app.inject({
        method: "POST",
        url: `/api/v1/leagues/${leagueId}/rounds/${roundId}/advance`,
        headers: { cookie },
      });
      expect(adv.statusCode).toBe(200);
      expect(adv.json().round.stage).toBe(expectedStage);
    }

    // Already complete -> 409
    const pastEnd = await server.app.inject({
      method: "POST",
      url: `/api/v1/leagues/${leagueId}/rounds/${roundId}/advance`,
      headers: { cookie },
    });
    expect(pastEnd.statusCode).toBe(409);

    // Record results for 3 drivers
    await server.app.inject({
      method: "POST",
      url: `/api/v1/leagues/${leagueId}/rounds/${roundId}/results`,
      headers: { cookie },
      payload: { driverId: drivers[0]!.id, position: 1, totalTimeMs: 600_000, bestLapMs: 109_000 },
    });
    await server.app.inject({
      method: "POST",
      url: `/api/v1/leagues/${leagueId}/rounds/${roundId}/results`,
      headers: { cookie },
      payload: { driverId: drivers[1]!.id, position: 2, totalTimeMs: 602_000, bestLapMs: 109_200 },
    });
    const res3 = await server.app.inject({
      method: "POST",
      url: `/api/v1/leagues/${leagueId}/rounds/${roundId}/results`,
      headers: { cookie },
      payload: { driverId: drivers[2]!.id, position: 3, totalTimeMs: 604_000, bestLapMs: 109_500 },
    });
    expect(res3.statusCode).toBe(200);
    expect(res3.json().standings[0].driverPublicId).toBe(drivers[0]!.publicId);
    expect(res3.json().standings[0].points).toBe(25);

    // Apply 5-second penalty to Driver 1 -> effective 605_000ms -> drops to P3 (15 pts), Driver 2 promoted to P1 (25 pts)!
    const penaltyRes = await server.app.inject({
      method: "PATCH",
      url: `/api/v1/leagues/${leagueId}/rounds/${roundId}/results/${drivers[0]!.id}`,
      headers: { cookie },
      payload: { penaltySeconds: 5 },
    });
    expect(penaltyRes.statusCode).toBe(200);
    expect(penaltyRes.json().standings[0].driverPublicId).toBe(drivers[1]!.publicId);
    expect(penaltyRes.json().standings[0].points).toBe(25);
    expect(penaltyRes.json().standings[1].driverPublicId).toBe(drivers[2]!.publicId);
    expect(penaltyRes.json().standings[1].points).toBe(18);
    expect(penaltyRes.json().standings[2].driverPublicId).toBe(drivers[0]!.publicId);
    expect(penaltyRes.json().standings[2].points).toBe(15);

    // Disqualify Driver 2 -> 0 pts, Driver 3 promoted to P1 (25 pts)!
    const dsqRes = await server.app.inject({
      method: "PATCH",
      url: `/api/v1/leagues/${leagueId}/rounds/${roundId}/results/${drivers[1]!.id}`,
      headers: { cookie },
      payload: { disqualified: true },
    });
    expect(dsqRes.statusCode).toBe(200);
    const standingsAfterDsq = dsqRes.json().standings as Array<{
      driverPublicId: string;
      points: number;
    }>;
    expect(standingsAfterDsq[0]!.driverPublicId).toBe(drivers[2]!.publicId);
    expect(standingsAfterDsq[0]!.points).toBe(25);
    const dsqRow = standingsAfterDsq.find((s) => s.driverPublicId === drivers[1]!.publicId)!;
    expect(dsqRow.points).toBe(0);

    // Public standings strip ALL PII and internal driverId
    const pubRes = await server.app.inject({
      method: "GET",
      url: `/api/v1/public/leagues/${leagueId}`,
    });
    expect(pubRes.statusCode).toBe(200);
    expect(pubRes.body).not.toContain("email");
    expect(pubRes.body).not.toContain("555-010");
    expect(pubRes.body).not.toContain('"driverId"');
  });

  it("enforces policy on /rejoin, preserves password on /remote-join, syncs challenge updates to leaderboard, validates nested league IDs, clears unchecked-in heats, and ranks non-DSQ rows when DSQ lacks totalTimeMs", async () => {
    server = await createVenueServer({
      dbPath: ":memory:",
      supervisorOptions: { externalHost: "203.0.113.50" },
    });
    const cookie = await setupAdmin(server);
    const rig1 = await createRig(server, cookie, "rig-1", "Rig 1");

    // Host group with password via staff
    const hostRes = await server.app.inject({
      method: "POST",
      url: "/api/v1/groups",
      headers: { cookie },
      payload: {
        title: "Protected Group",
        mode: "race_group",
        sim: "ac",
        trackSlug: "spa",
        carSlug: "gt3",
        durationMinutes: 15,
        rigIds: ["rig-1"],
        password: "secret",
      },
    });
    const sessionId = hostRes.json().session.id as string;
    server.coordinator.endSession("rig-1", "disconnect", false);

    // /rejoin via rig token under locked_to_staff MUST return 403
    const deniedRejoin = await server.app.inject({
      method: "POST",
      url: `/api/v1/groups/${sessionId}/rejoin`,
      headers: { "x-rig-token": rig1.rigToken },
      payload: { rigId: "rig-1" },
    });
    expect(deniedRejoin.statusCode).toBe(403);

    // /remote-join without password preserves existing password; write API key gets redacted URI
    const remoteRes = await server.app.inject({
      method: "POST",
      url: `/api/v1/groups/${sessionId}/remote-join`,
      headers: { cookie },
      payload: {
        enabled: true,
        remoteSeats: 4,
        serverHost: "198.51.100.20",
        httpPort: 8090,
      },
    });
    expect(remoteRes.statusCode).toBe(200);
    expect(remoteRes.json().session.joinUri).toContain("password=secret");

    const apiKeyRes = await server.app.inject({
      method: "POST",
      url: "/api/v1/api-keys",
      headers: { cookie },
      payload: { label: "automation", scope: "write" },
    });
    expect(apiKeyRes.statusCode).toBe(201);
    const writeKey = apiKeyRes.json().key as string;
    const remoteKeyRes = await server.app.inject({
      method: "POST",
      url: `/api/v1/groups/${sessionId}/remote-join`,
      headers: { "x-api-key": writeKey },
      payload: { enabled: true, remoteSeats: 5 },
    });
    expect(remoteKeyRes.statusCode).toBe(200);
    expect(remoteKeyRes.body).not.toContain("secret");

    // Challenge update syncs title, startsAt, endsAt to linked leaderboard
    const chal = server.challenges.createChallenge({
      title: "Old Title",
      sim: "ac",
      trackSlug: "monza",
      carSlug: "gt3",
      startsAt: "2026-12-01T00:00:00.000Z",
      endsAt: "2026-12-10T00:00:00.000Z",
    });
    server.challenges.updateChallenge(chal.id, {
      title: "New Title",
      startsAt: "2026-12-02T00:00:00.000Z",
      endsAt: "2026-12-15T00:00:00.000Z",
    });
    const linkedBoard = server.repos.leaderboards.getBoardBySlug(chal.leaderboardSlug!)!;
    expect(linkedBoard.title).toBe("New Title");
    expect(linkedBoard.filters.from).toBe("2026-12-02T00:00:00.000Z");
    expect(linkedBoard.filters.to).toBe("2026-12-15T00:00:00.000Z");

    // Nested league ownership mismatch returns 404
    const l1 = server.leagues.createLeague({ name: "L1", sim: "ac", format: "classic" });
    const l2 = server.leagues.createLeague({ name: "L2", sim: "ac", format: "classic" });
    const d1 = server.repos.drivers.createDriver({ displayName: "One", handle: "one_drv" });
    const d2 = server.repos.drivers.createDriver({ displayName: "Two", handle: "two_drv" });
    const d3 = server.repos.drivers.createDriver({ displayName: "Three", handle: "three_drv" });
    const e1 = server.leagues.registerDriver(l1.id, { driverId: d1.id, checkedIn: true });
    const r1 = server.leagues.createRound(l1.id, { roundNumber: 1, name: "R1", trackSlug: "monza" });

    expect(
      (
        await server.app.inject({
          method: "PATCH",
          url: `/api/v1/leagues/${l2.id}/entries/${e1.id}`,
          headers: { cookie },
          payload: { checkedIn: false },
        })
      ).statusCode,
    ).toBe(404);
    expect(
      (
        await server.app.inject({
          method: "DELETE",
          url: `/api/v1/leagues/${l2.id}/entries/${e1.id}`,
          headers: { cookie },
        })
      ).statusCode,
    ).toBe(404);
    expect(
      (
        await server.app.inject({
          method: "POST",
          url: `/api/v1/leagues/${l2.id}/rounds/${r1.id}/advance`,
          headers: { cookie },
        })
      ).statusCode,
    ).toBe(404);

    // splitHeats clears heatNumber for unchecked-in entries
    server.leagues.splitHeats(l1.id, 1);
    expect(server.repos.competitions.listLeagueEntries(l1.id)[0]!.heatNumber).toBe(1);
    server.leagues.updateEntry(e1.id, { checkedIn: false }, l1.id);
    server.leagues.splitHeats(l1.id, 1);
    expect(server.repos.competitions.listLeagueEntries(l1.id)[0]!.heatNumber).toBeNull();

    // Non-DSQ rows still sorted by effective totalTimeMs even if a DSQ row has totalTimeMs: null
    server.leagues.recordResult(r1.id, { driverId: d1.id, position: 1, totalTimeMs: 600_000, penaltySeconds: 10 });
    server.leagues.recordResult(r1.id, { driverId: d2.id, position: 2, totalTimeMs: 605_000 });
    const resDsq = server.leagues.recordResult(r1.id, { driverId: d3.id, position: 3, disqualified: true, totalTimeMs: null });
    expect(resDsq.standings[0]!.driverPublicId).toBe(d2.publicId);
    expect(resDsq.standings[1]!.driverPublicId).toBe(d1.publicId);
    expect(resDsq.standings[2]!.driverPublicId).toBe(d3.publicId);
    expect(resDsq.standings[2]!.points).toBe(0);
  });

  it("rejects internal driverIds/driverId when rig tokens host or join groups", async () => {
    server = await createVenueServer({ dbPath: ":memory:" });
    const cookie = await setupAdmin(server);
    server.repos.venue.updateSettings({ rigLauncherPolicy: "full_self_service" });

    const rig1 = await server.app.inject({
      method: "POST",
      url: "/api/v1/rigs",
      headers: { cookie },
      payload: { id: "rig-1", name: "Rig 1", launcherPolicyOverride: "full_self_service" },
    });
    const rig1Token = (rig1.json() as { rigToken: string }).rigToken;

    const rig2 = await server.app.inject({
      method: "POST",
      url: "/api/v1/rigs",
      headers: { cookie },
      payload: { id: "rig-2", name: "Rig 2", launcherPolicyOverride: "full_self_service" },
    });
    const rig2Token = (rig2.json() as { rigToken: string }).rigToken;

    const driver = server.repos.drivers.createDriver({
      displayName: "Private Driver",
      handle: "priv_drv",
    });

    // Rig token attempting to assign driverIds on POST /api/v1/groups -> 403 POLICY_DENIED
    const badHost = await server.app.inject({
      method: "POST",
      url: "/api/v1/groups",
      headers: { authorization: `Bearer ${rig1Token}` },
      payload: {
        sim: "ac",
        trackSlug: "monza",
        carSlug: "ks_ferrari_488_gt3",
        durationMinutes: 15,
        rigIds: ["rig-1"],
        driverIds: { "rig-1": driver.id },
        serverMode: "external",
      },
    });
    expect(badHost.statusCode).toBe(403);
    expect(badHost.json().error).toMatch(/driverIds/i);

    // Valid rig self-host without driverIds succeeds
    const okHost = await server.app.inject({
      method: "POST",
      url: "/api/v1/groups",
      headers: { authorization: `Bearer ${rig1Token}` },
      payload: {
        sim: "ac",
        trackSlug: "monza",
        carSlug: "ks_ferrari_488_gt3",
        durationMinutes: 15,
        rigIds: ["rig-1"],
        serverMode: "external",
      },
    });
    expect(okHost.statusCode).toBe(201);
    const groupId = okHost.json().session.id as string;

    // Rig 2 token attempting to assign driverId on POST /api/v1/groups/:id/join -> 403 POLICY_DENIED
    const badJoin = await server.app.inject({
      method: "POST",
      url: `/api/v1/groups/${groupId}/join`,
      headers: { authorization: `Bearer ${rig2Token}` },
      payload: {
        rigId: "rig-2",
        driverId: driver.id,
      },
    });
    expect(badJoin.statusCode).toBe(403);
    expect(badJoin.json().error).toMatch(/driverId/i);
  });
});
