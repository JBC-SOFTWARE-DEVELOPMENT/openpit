/**
 * Copyright (c) 2026 JBC Software Development LLC & OpenPit Contributors
 * SPDX-License-Identifier: MIT
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import WebSocket from "ws";
import { createVenueServer, type VenueServerInstance } from "../src/app.js";
import { parseGuestCsv } from "../src/services/open-track.js";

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

function waitForMessage(
  ws: WebSocket,
  predicate: (msg: Record<string, unknown>) => boolean,
  timeoutMs = 2000,
): Promise<Record<string, unknown>> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      ws.off("message", onMessage);
      reject(new Error("Timed out waiting for WS message"));
    }, timeoutMs);
    const onMessage = (raw: WebSocket.RawData) => {
      const parsed = JSON.parse(raw.toString("utf8")) as Record<string, unknown>;
      if (predicate(parsed)) {
        clearTimeout(timer);
        ws.off("message", onMessage);
        resolve(parsed);
      }
    };
    ws.on("message", onMessage);
  });
}

describe("parseGuestCsv", () => {
  it("parses quoted names with commas, escaped quotes, CRLF, blanks, and optional headers", () => {
    const csv = [
      "guest_name,notes",
      '"Doe, John",VIP',
      "",
      "   ",
      '"Alice ""Ace"" Smith",group-a',
      "Bob Jones,",
      '"   "',
    ].join("\r\n");

    expect(parseGuestCsv(csv)).toEqual([
      "Doe, John",
      'Alice "Ace" Smith',
      "Bob Jones",
    ]);
  });

  it("parses single-column guest lists without headers", () => {
    expect(parseGuestCsv('Alice\n\n"Smith, Bob"\n  \nCharlie')).toEqual([
      "Alice",
      "Smith, Bob",
      "Charlie",
    ]);
  });
});

describe("OpenTrackService & routes", () => {
  it("creates event with dedicated TV board, imports CSV, rotates, extends, pauses, moves preserving exact remainingMs, and sends again", async () => {
    let nowMs = Date.parse("2026-12-30T14:00:00.000Z");
    server = await createVenueServer({
      dbPath: ":memory:",
      now: () => nowMs,
    });
    const cookie = await setupAdmin(server);
    await createRig(server, cookie, "rig-1", "Rig 1");
    await createRig(server, cookie, "rig-2", "Rig 2");

    // Auth guard: staff required for management routes
    const unauthRes = await server.app.inject({
      method: "POST",
      url: "/api/v1/open-track",
      payload: {
        name: "Friday Night Open Track",
        mode: "traffic",
        sim: "ac",
        trackSlug: "shuto_revival",
        carSlug: "ks_nissan_gtr",
        rigIds: ["rig-1", "rig-2"],
        minutesPerGuest: 5,
        setupGapSeconds: 30,
        autoAdvance: true,
        lives: 4,
      },
    });
    expect(unauthRes.statusCode).toBe(401);

    // Invalid lives rejected (must be 1..9)
    const badLives = await server.app.inject({
      method: "POST",
      url: "/api/v1/open-track",
      headers: { cookie },
      payload: {
        name: "Bad Lives",
        mode: "traffic",
        sim: "ac",
        trackSlug: "shuto_revival",
        carSlug: "ks_nissan_gtr",
        rigIds: ["rig-1"],
        minutesPerGuest: 5,
        lives: 12,
      },
    });
    expect(badLives.statusCode).toBe(400);

    // 5-step event creation auto-creates dedicated TV leaderboard slug
    const createRes = await server.app.inject({
      method: "POST",
      url: "/api/v1/open-track",
      headers: { cookie },
      payload: {
        name: "Friday Night Open Track",
        mode: "traffic",
        sim: "ac",
        trackSlug: "shuto_revival",
        carSlug: "ks_nissan_gtr",
        rigIds: ["rig-1", "rig-2"],
        minutesPerGuest: 5,
        setupGapSeconds: 30,
        autoAdvance: true,
        lives: 4,
      },
    });
    expect(createRes.statusCode).toBe(201);
    const { event } = createRes.json() as {
      event: { id: string; leaderboardSlug: string; lives: number; mode: string };
    };
    expect(event.leaderboardSlug).toBeTruthy();
    expect(event.lives).toBe(4);
    expect(server.repos.leaderboards.getBoardBySlug(event.leaderboardSlug)).not.toBeNull();

    // Bulk CSV import creates guests with isEventGuest = true
    const importRes = await server.app.inject({
      method: "POST",
      url: `/api/v1/open-track/${event.id}/guests/import`,
      headers: { cookie },
      payload: {
        csv: 'name\n"Doe, Alice"\n\nBob\n',
      },
    });
    expect(importRes.statusCode).toBe(201);
    const { guests } = importRes.json() as {
      guests: Array<{ id: string; driverId: string; guestName: string; status: string }>;
    };
    expect(guests).toHaveLength(2);
    expect(guests[0]!.guestName).toBe("Doe, Alice");
    expect(guests[1]!.guestName).toBe("Bob");
    const aliceDriver = server.repos.drivers.getDriverById(guests[0]!.driverId);
    expect(aliceDriver?.isEventGuest).toBe(true);

    // Assign next guest to rig-1 and start
    const assignRes = await server.app.inject({
      method: "POST",
      url: `/api/v1/open-track/${event.id}/assign-next`,
      headers: { cookie },
      payload: { rigId: "rig-1" },
    });
    expect(assignRes.statusCode).toBe(200);
    expect(assignRes.json().assigned.id).toBe(guests[0]!.id);

    const startRes = await server.app.inject({
      method: "POST",
      url: `/api/v1/open-track/${event.id}/guests/${guests[0]!.id}/start`,
      headers: { cookie },
      payload: {},
    });
    expect(startRes.statusCode).toBe(200);

    // Advance 90.250 seconds -> remaining should be 209750ms
    nowMs += 90_250;

    // Add 30 seconds -> remaining should be 239750ms
    const addTimeRes = await server.app.inject({
      method: "POST",
      url: `/api/v1/open-track/${event.id}/rigs/rig-1/add-time`,
      headers: { cookie },
      payload: { addSeconds: 30 },
    });
    expect(addTimeRes.statusCode).toBe(200);
    expect(Date.parse(server.repos.rigs.getRigById("rig-1")!.clockEndsAt!) - nowMs).toBe(239_750);

    // Advance 12.345s -> exact remaining 227405ms
    nowMs += 12_345;

    // Move Alice from rig-1 to rig-2 preserving EXACT remaining milliseconds!
    const moveRes = await server.app.inject({
      method: "POST",
      url: `/api/v1/open-track/${event.id}/guests/${guests[0]!.id}/move-rig`,
      headers: { cookie },
      payload: { targetRigId: "rig-2" },
    });
    expect(moveRes.statusCode).toBe(200);
    expect(moveRes.json().remainingMs).toBe(227_405);
    const rig1AfterMove = server.repos.rigs.getRigById("rig-1")!;
    const rig2AfterMove = server.repos.rigs.getRigById("rig-2")!;
    expect(rig1AfterMove.activeSessionId).toBeNull();
    expect(rig2AfterMove.activeSessionId).not.toBeNull();
    expect(Date.parse(rig2AfterMove.clockEndsAt!) - nowMs).toBe(227_405);

    // Pause rig-2 after 7.405s -> exact remaining 220000ms
    nowMs += 7_405;
    const pauseRes = await server.app.inject({
      method: "POST",
      url: `/api/v1/open-track/${event.id}/rigs/rig-2/pause`,
      headers: { cookie },
    });
    expect(pauseRes.statusCode).toBe(200);
    expect(server.repos.rigs.getRigById("rig-2")!.status).toBe("paused");
    expect(server.repos.rigs.getRigById("rig-2")!.remainingMsOnPause).toBe(220_000);

    // While paused, move back to rig-1 preserves paused state and exact remainingMsOnPause
    const movePausedRes = await server.app.inject({
      method: "POST",
      url: `/api/v1/open-track/${event.id}/guests/${guests[0]!.id}/move-rig`,
      headers: { cookie },
      payload: { targetRigId: "rig-1" },
    });
    expect(movePausedRes.statusCode).toBe(200);
    expect(server.repos.rigs.getRigById("rig-1")!.status).toBe("paused");
    expect(server.repos.rigs.getRigById("rig-1")!.remainingMsOnPause).toBe(220_000);

    // Resume rig-1
    const resumeRes = await server.app.inject({
      method: "POST",
      url: `/api/v1/open-track/${event.id}/rigs/rig-1/resume`,
      headers: { cookie },
    });
    expect(resumeRes.statusCode).toBe(200);
    expect(server.repos.rigs.getRigById("rig-1")!.status).toBe("running");

    // Assign next rotates Alice to done & assigns Bob
    const rotateRes = await server.app.inject({
      method: "POST",
      url: `/api/v1/open-track/${event.id}/assign-next`,
      headers: { cookie },
      payload: { rigId: "rig-1" },
    });
    expect(rotateRes.statusCode).toBe(200);
    expect(rotateRes.json().completed.id).toBe(guests[0]!.id);
    expect(rotateRes.json().completed.runsCompleted).toBe(1);
    expect(rotateRes.json().assigned.id).toBe(guests[1]!.id);

    // Send Alice again -> re-queued behind Bob
    const sendAgainRes = await server.app.inject({
      method: "POST",
      url: `/api/v1/open-track/${event.id}/guests/${guests[0]!.id}/send-again`,
      headers: { cookie },
    });
    expect(sendAgainRes.statusCode).toBe(200);
    expect(sendAgainRes.json().guest.status).toBe("queued");
    expect(sendAgainRes.json().guest.runsCompleted).toBe(1);

    // Public TV endpoint has zero PII and no internal driverId
    const tvRes = await server.app.inject({
      method: "GET",
      url: `/api/v1/public/open-track/${event.id}`,
    });
    expect(tvRes.statusCode).toBe(200);
    const tvBody = tvRes.body;
    expect(tvBody).not.toContain("email");
    expect(tvBody).not.toContain("phone");
    expect(tvBody).not.toContain("waiverConsentText");
    expect(tvBody).not.toContain("tags");
    expect(tvBody).not.toContain('"driverId"');
    expect(tvRes.json().guests).toHaveLength(2);
  });

  it("isolates event guests from onLapCompleted hook while updating guest bests and broadcasting queue_updated and leaderboard.invalidated", async () => {
    const onLapCompleted = vi.fn();
    server = await createVenueServer({
      dbPath: ":memory:",
      hooks: { onLapCompleted },
    });
    const address = await server.app.listen({ port: 0, host: "127.0.0.1" });
    const wsUrl = address.replace("http://", "ws://") + "/ws/live?channel=all";

    const cookie = await setupAdmin(server);
    await createRig(server, cookie, "rig-1", "Rig 1");

    const createRes = await server.app.inject({
      method: "POST",
      url: "/api/v1/open-track",
      headers: { cookie },
      payload: {
        name: "Lap Open Track",
        mode: "laps",
        sim: "ac",
        trackSlug: "monza",
        carSlug: "ks_ferrari_488_gt3",
        rigIds: ["rig-1"],
        minutesPerGuest: 5,
      },
    });
    expect(createRes.statusCode).toBe(201);
    const event = createRes.json().event as { id: string; leaderboardSlug: string };

    const addGuestRes = await server.app.inject({
      method: "POST",
      url: `/api/v1/open-track/${event.id}/guests`,
      headers: { cookie },
      payload: { guestName: "Guest Speed" },
    });
    const guest = addGuestRes.json().guest as { id: string; driverId: string };

    await server.app.inject({
      method: "POST",
      url: `/api/v1/open-track/${event.id}/assign-next`,
      headers: { cookie },
      payload: { rigId: "rig-1" },
    });
    await server.app.inject({
      method: "POST",
      url: `/api/v1/open-track/${event.id}/guests/${guest.id}/start`,
      headers: { cookie },
    });

    const rig = server.repos.rigs.getRigById("rig-1")!;
    const ws = new WebSocket(wsUrl);
    await new Promise<void>((resolve) => ws.once("open", () => resolve()));

    try {
      const queuePromise = waitForMessage(
        ws,
        (m) => m.type === "open_track.queue_updated" && m.eventId === event.id,
      );
      const boardPromise = waitForMessage(ws, (m) => m.type === "leaderboard.invalidated");

      const lap = server.coordinator.persistAndBroadcastLap({
        sessionId: rig.activeSessionId!,
        rigId: "rig-1",
        driverId: guest.driverId,
        sim: "ac",
        trackSlug: "monza",
        carSlug: "ks_ferrari_488_gt3",
        lapNumber: 1,
        lapTimeMs: 108_450,
        isValid: true,
      });

      expect(lap.isEventGuest).toBe(true);
      // MUST NEVER fire Federation/Discord onLapCompleted hook!
      expect(onLapCompleted).not.toHaveBeenCalled();

      const [queueMsg, boardMsg] = await Promise.all([queuePromise, boardPromise]);
      expect(queueMsg.type).toBe("open_track.queue_updated");
      expect(JSON.stringify(queueMsg)).not.toContain('"driverId"');
      expect(boardMsg.type).toBe("leaderboard.invalidated");

      const updatedGuest = server.repos.openTrack.getGuestById(guest.id)!;
      expect(updatedGuest.bestLapMs).toBe(108_450);

      // Event's dedicated leaderboard shows the guest lap
      const eventBoardRes = await server.app.inject({
        method: "GET",
        url: `/api/v1/public/leaderboards/${event.leaderboardSlug}`,
      });
      expect(eventBoardRes.statusCode).toBe(200);
      expect(eventBoardRes.json().entries).toHaveLength(1);
      expect(eventBoardRes.json().entries[0].lapTimeMs).toBe(108_450);

      // Regular non-event-guest leaderboard excludes it by default
      const mainBoardRes = await server.app.inject({
        method: "POST",
        url: "/api/v1/leaderboards",
        headers: { cookie },
        payload: {
          slug: "main-monza",
          title: "Main Monza",
          mode: "laps",
          filters: { sim: "ac", trackSlug: "monza" },
        },
      });
      expect(mainBoardRes.statusCode).toBe(201);
      const mainPublic = await server.app.inject({
        method: "GET",
        url: "/api/v1/public/leaderboards/main-monza",
      });
      expect(mainPublic.json().entries).toHaveLength(0);
    } finally {
      ws.close();
    }
  });

  it("does not steal paused guests from another rig during assignNextGuest, cleans up displaced guests in startGuest, rejects mismatched eventId with 404, and updates bestTrafficScore on handleTrafficEvent", async () => {
    let nowMs = Date.parse("2026-12-30T15:00:00.000Z");
    server = await createVenueServer({
      dbPath: ":memory:",
      now: () => nowMs,
    });
    const cookie = await setupAdmin(server);
    await createRig(server, cookie, "rig-1", "Rig 1");
    await createRig(server, cookie, "rig-2", "Rig 2");

    const ev1 = server.openTrack.createEvent({
      name: "Event One",
      mode: "traffic",
      sim: "ac",
      trackSlug: "shuto",
      carSlug: "gtr",
      rigIds: ["rig-1", "rig-2"],
      minutesPerGuest: 5,
      lives: 3,
    });
    const ev2 = server.openTrack.createEvent({
      name: "Event Two",
      mode: "laps",
      sim: "ac",
      trackSlug: "monza",
      carSlug: "gt3",
      rigIds: ["rig-1"],
      minutesPerGuest: 5,
    });

    const gA = server.openTrack.addGuest(ev1.id, "Guest A");
    const gB = server.openTrack.addGuest(ev1.id, "Guest B");
    const gC = server.openTrack.addGuest(ev1.id, "Guest C");

    // Cross-event guestId mismatch returns 404
    const mismatchStart = await server.app.inject({
      method: "POST",
      url: `/api/v1/open-track/${ev2.id}/guests/${gA.id}/start`,
      headers: { cookie },
    });
    expect(mismatchStart.statusCode).toBe(404);
    const mismatchMove = await server.app.inject({
      method: "POST",
      url: `/api/v1/open-track/${ev2.id}/guests/${gA.id}/move-rig`,
      headers: { cookie },
      payload: { targetRigId: "rig-2" },
    });
    expect(mismatchMove.statusCode).toBe(404);
    const mismatchSend = await server.app.inject({
      method: "POST",
      url: `/api/v1/open-track/${ev2.id}/guests/${gA.id}/send-again`,
      headers: { cookie },
    });
    expect(mismatchSend.statusCode).toBe(404);

    // Start A on rig-1, start B on rig-2, pause rig-2 (B stays paused WITH assignedRigId = "rig-2")
    const startedA = server.openTrack.startGuest(gA.id, "rig-1");
    server.openTrack.startGuest(gB.id, "rig-2");
    nowMs += 30_000;
    server.openTrack.pauseRig("rig-2", ev1.id);

    // handleTrafficEvent updates Guest A's bestTrafficScore
    server.openTrack.handleTrafficEvent({
      sessionId: startedA.sessionId,
      rigId: "rig-1",
      type: "near_miss",
      pointsDelta: 500,
      totalScore: 1_250,
      combo: 3,
      livesRemaining: 3,
      speedKmh: 215,
      timestampMs: nowMs,
    });
    expect(server.repos.openTrack.getGuestById(gA.id)!.bestTrafficScore).toBe(1_250);

    // Rotating rig-1 must NOT steal paused Guest B from rig-2; it must assign Guest C
    const rot = server.openTrack.assignNextGuest("rig-1", ev1.id);
    expect(rot.completed?.id).toBe(gA.id);
    expect(rot.assigned?.id).toBe(gC.id);
    const bAfterRot = server.repos.openTrack.getGuestById(gB.id)!;
    expect(bAfterRot.status).toBe("paused");
    expect(bAfterRot.assignedRigId).toBe("rig-2");

    // Starting C on rig-1, then starting gA on rig-1 displaces C cleanly
    server.openTrack.startGuest(gC.id, "rig-1");
    nowMs += 45_000;
    server.openTrack.startGuest(gA.id, "rig-1");
    const cAfterDisplace = server.repos.openTrack.getGuestById(gC.id)!;
    expect(cAfterDisplace.status).toBe("queued");
    expect(cAfterDisplace.assignedRigId).toBeNull();
    expect(cAfterDisplace.remainingMs).toBe(255_000);
  });
});
