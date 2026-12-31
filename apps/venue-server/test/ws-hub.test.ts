/**
 * Copyright (c) 2026 JBC Software Development LLC & OpenPit Contributors
 * SPDX-License-Identifier: MIT
 */
import { afterEach, describe, expect, it } from "vitest";
import WebSocket from "ws";
import { createVenueServer, type VenueServerInstance } from "../src/app.js";

let server: VenueServerInstance | null = null;

afterEach(async () => {
  if (server) {
    await server.close();
    server = null;
  }
});

function waitForMessage(ws: WebSocket, timeoutMs = 2000): Promise<Record<string, unknown>> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error("Timed out waiting for WS message")), timeoutMs);
    ws.once("message", (raw) => {
      clearTimeout(timer);
      resolve(JSON.parse(raw.toString("utf8")) as Record<string, unknown>);
    });
  });
}

function waitForOpen(ws: WebSocket, timeoutMs = 2000): Promise<void> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error("Timed out waiting for WS open")), timeoutMs);
    ws.once("open", () => {
      clearTimeout(timer);
      resolve();
    });
    ws.once("error", (err) => {
      clearTimeout(timer);
      reject(err);
    });
  });
}

function collectMessages(ws: WebSocket): Array<Record<string, unknown>> {
  const msgs: Array<Record<string, unknown>> = [];
  ws.on("message", (raw) => {
    msgs.push(JSON.parse(raw.toString("utf8")) as Record<string, unknown>);
  });
  return msgs;
}

describe("WsHub /ws/rig and /ws/live", () => {
  it("authenticates /ws/rig, sends server.welcome, ingests telemetry/laps, and filters public vs staff /ws/live", async () => {
    server = await createVenueServer({
      dbPath: ":memory:",
      telemetryFlushMs: 25,
    });

    const address = await server.app.listen({ port: 0, host: "127.0.0.1" });
    const wsBase = address.replace("http://", "ws://");

    // First-run admin setup
    const setupRes = await server.app.inject({
      method: "POST",
      url: "/api/v1/auth/setup",
      payload: { username: "admin", password: "StrongPassword123!" },
    });
    const adminCookie = String(setupRes.headers["set-cookie"]).split(";")[0]!;

    // Create a driver so we have an internal driverId to ensure public socket strips it
    const driver = server.repos.drivers.createDriver({
      displayName: "Alex Driver",
      handle: "alexd",
      email: "alex@example.com",
    });

    // Create rig and obtain raw token once
    const rigRes = await server.app.inject({
      method: "POST",
      url: "/api/v1/rigs",
      headers: { cookie: adminCookie },
      payload: { id: "rig-1", name: "Rig 1", zone: "main" },
    });
    const { rigToken } = rigRes.json() as { rigToken: string };

    // Unauthorized /ws/rig must be rejected
    const badRigWs = new WebSocket(`${wsBase}/ws/rig`, {
      headers: { "x-rig-token": "invalid-token" },
    });
    await new Promise<void>((resolve) => {
      badRigWs.once("unexpected-response", (_req, res) => {
        expect(res.statusCode).toBe(401);
        res.resume();
        resolve();
      });
      badRigWs.once("close", () => resolve());
      badRigWs.once("error", () => resolve());
    });

    // Connect public display WS and authenticated staff WS
    const publicWs = new WebSocket(`${wsBase}/ws/live?channel=all`);
    const staffWs = new WebSocket(`${wsBase}/ws/live?channel=all`, {
      headers: { cookie: adminCookie },
    });
    await Promise.all([waitForOpen(publicWs), waitForOpen(staffWs)]);

    const publicMsgs = collectMessages(publicWs);
    const staffMsgs = collectMessages(staffWs);

    // Connect authenticated rig agent WS
    const rigWs = new WebSocket(`${wsBase}/ws/rig`, {
      headers: { "x-rig-token": rigToken },
    });
    const welcome = await waitForMessage(rigWs);
    expect(welcome).toMatchObject({
      type: "server.welcome",
      rigId: "rig-1",
    });

    // Send rig.hello with hardware metadata
    rigWs.send(
      JSON.stringify({
        type: "rig.hello",
        rigId: "rig-1",
        agentVersion: "0.1.0",
        hostname: "RIG-PC-1",
        os: "windows",
        simsAvailable: ["ac", "acc"],
      }),
    );

    await new Promise((r) => setTimeout(r, 80));

    // Launch session assigned to driver so driverId is attached
    const launch = server.coordinator.launchSession({
      mode: "hotlap",
      sim: "ac",
      trackSlug: "monza",
      carSlug: "ks_ferrari_488_gt3",
      durationMinutes: 10,
      source: "staff",
      rigAssignments: [{ rigId: "rig-1", driverId: driver.id }],
    });

    // Broadcast an AI approval event (must reach staff, NEVER public)
    server.wsHub.broadcastLive({
      type: "ai.approval_requested",
      approval: {
        id: "appr-1",
        toolName: "end_session",
        summary: "End Rig 1",
        args: { rigId: "rig-1" },
        status: "pending",
        requestedBy: "mcp-agent",
        createdAt: new Date().toISOString(),
        expiresAt: new Date(Date.now() + 60_000).toISOString(),
      },
    });

    // Send telemetry + lap from rig WS
    rigWs.send(
      JSON.stringify({
        type: "rig.telemetry",
        rigId: "rig-1",
        frame: {
          rigId: "rig-1",
          sim: "ac",
          timestampMs: 1200,
          trackSlug: "monza",
          carSlug: "ks_ferrari_488_gt3",
          speedKmh: 245.5,
          rpm: 7800,
          gear: 5,
          throttle: 1,
          brake: 0,
          steer: 0.05,
          lapNumber: 1,
          currentLapMs: 42000,
          sectorIndex: 1,
          normalizedSplinePos: 0.42,
          worldX: 10,
          worldZ: 20,
          isValidLap: true,
          inPit: false,
          flags: [],
        },
      }),
    );

    rigWs.send(
      JSON.stringify({
        type: "rig.lap_completed",
        rigId: "rig-1",
        sessionId: launch.session.id,
        lap: {
          id: "lap-ws-1",
          sessionId: launch.session.id,
          rigId: "rig-1",
          driverId: driver.id,
          sim: "ac",
          trackSlug: "monza",
          carSlug: "ks_ferrari_488_gt3",
          lapNumber: 1,
          lapTimeMs: 108450,
          sectorTimesMs: [34000, 39000, 35450],
          isValid: true,
          verifiedContent: true,
          fixedSetup: false,
          assistsUsed: [],
          version: 1,
          retracted: false,
          recordedAt: new Date().toISOString(),
        },
      }),
    );

    await new Promise((r) => setTimeout(r, 150));

    // Public socket must NEVER receive ai.approval_requested
    expect(publicMsgs.some((m) => m.type === "ai.approval_requested")).toBe(false);
    expect(staffMsgs.some((m) => m.type === "ai.approval_requested")).toBe(true);

    // Public rig.updated must strip ipAddress, hardwareProfile, driverId
    const publicRigUpdates = publicMsgs.filter((m) => m.type === "rig.updated");
    expect(publicRigUpdates.length).toBeGreaterThan(0);
    for (const msg of publicRigUpdates) {
      const rig = msg.rig as Record<string, unknown>;
      expect("ipAddress" in rig).toBe(false);
      expect("hardwareProfile" in rig).toBe(false);
      expect("driverId" in rig).toBe(false);
      expect("tokenHash" in rig).toBe(false);
    }

    // Staff rig.updated receives ipAddress and hardwareProfile
    const staffRigUpdates = staffMsgs.filter((m) => m.type === "rig.updated");
    expect(
      staffRigUpdates.some((m) => {
        const rig = m.rig as Record<string, unknown>;
        return typeof rig.ipAddress === "string" && rig.hardwareProfile !== undefined;
      }),
    ).toBe(true);

    // Public lap.completed must strip internal driverId (while keeping public driver info)
    const publicLap = publicMsgs.find((m) => m.type === "lap.completed");
    expect(publicLap).toBeDefined();
    expect("driverId" in (publicLap!.lap as Record<string, unknown>)).toBe(false);
    expect(JSON.stringify(publicLap)).not.toContain("alex@example.com");

    // Staff lap.completed includes internal driverId
    const staffLap = staffMsgs.find((m) => m.type === "lap.completed");
    expect(staffLap).toBeDefined();
    expect((staffLap!.lap as Record<string, unknown>).driverId).toBe(driver.id);

    // Both receive batched telemetry
    expect(publicMsgs.some((m) => m.type === "telemetry.batch")).toBe(true);
    expect(staffMsgs.some((m) => m.type === "telemetry.batch")).toBe(true);

    publicWs.close();
    staffWs.close();
    rigWs.close();
  });

  it("disconnects /ws/rig on token rotation and rig deletion, blocks spoofed frames/laps, suppresses duplicate laps, and filters telemetry by sessionId", async () => {
    server = await createVenueServer({
      dbPath: ":memory:",
      telemetryFlushMs: 20,
    });
    const address = await server.app.listen({ port: 0, host: "127.0.0.1" });
    const wsBase = address.replace("http://", "ws://");

    const setup = await server.app.inject({
      method: "POST",
      url: "/api/v1/auth/setup",
      payload: { username: "admin", password: "StrongPassword123!" },
    });
    const adminCookie = String(setup.headers["set-cookie"]).split(";")[0]!;

    const rig1Res = await server.app.inject({
      method: "POST",
      url: "/api/v1/rigs",
      headers: { cookie: adminCookie },
      payload: { id: "rig-1", name: "Rig 1" },
    });
    const { rigToken: rig1Token } = rig1Res.json() as { rigToken: string };

    const rig2Res = await server.app.inject({
      method: "POST",
      url: "/api/v1/rigs",
      headers: { cookie: adminCookie },
      payload: { id: "rig-2", name: "Rig 2" },
    });
    const { rigToken: rig2Token } = rig2Res.json() as { rigToken: string };

    const realDriver = server.repos.drivers.createDriver({ displayName: "Real", handle: "real" });
    const otherDriver = server.repos.drivers.createDriver({ displayName: "Other", handle: "other" });

    const s1 = server.coordinator.launchSession({
      mode: "hotlap",
      sim: "ac",
      trackSlug: "monza",
      carSlug: "ks_ferrari_488_gt3",
      durationMinutes: 10,
      rigAssignments: [{ rigId: "rig-1", driverId: realDriver.id }],
    });
    const s2 = server.coordinator.launchSession({
      mode: "hotlap",
      sim: "ac",
      trackSlug: "spa",
      carSlug: "ks_ferrari_488_gt3",
      durationMinutes: 10,
      rigAssignments: [{ rigId: "rig-2" }],
    });

    const rig1Ws = new WebSocket(`${wsBase}/ws/rig`, { headers: { "x-rig-token": rig1Token } });
    const rig2Ws = new WebSocket(`${wsBase}/ws/rig`, { headers: { "x-rig-token": rig2Token } });
    const s2LiveWs = new WebSocket(`${wsBase}/ws/live?channel=telemetry&sessionId=${s2.session.id}`, {
      headers: { cookie: adminCookie },
    });
    const allStaffWs = new WebSocket(`${wsBase}/ws/live?channel=all`, {
      headers: { cookie: adminCookie },
    });
    await Promise.all([
      waitForMessage(rig1Ws),
      waitForMessage(rig2Ws),
      waitForOpen(s2LiveWs),
      waitForOpen(allStaffWs),
    ]);

    const s2Msgs = collectMessages(s2LiveWs);
    const staffMsgs = collectMessages(allStaffWs);

    // rig-1 sends telemetry claiming frame.rigId === "rig-2" (must be rejected!)
    rig1Ws.send(
      JSON.stringify({
        type: "rig.telemetry",
        rigId: "rig-1",
        frame: {
          rigId: "rig-2",
          sim: "ac",
          timestampMs: 1000,
          trackSlug: "monza",
          carSlug: "ks_ferrari_488_gt3",
          speedKmh: 250,
          rpm: 7500,
          gear: 5,
          throttle: 1,
          brake: 0,
          steer: 0,
          lapNumber: 1,
          currentLapMs: 5000,
          sectorIndex: 0,
          normalizedSplinePos: 0.1,
          worldX: 0,
          worldZ: 0,
          isValidLap: true,
          inPit: false,
          flags: [],
        },
      }),
    );

    // rig-1 sends telemetry for its own session s1 (must NOT appear on s2LiveWs)
    rig1Ws.send(
      JSON.stringify({
        type: "rig.telemetry",
        rigId: "rig-1",
        frame: {
          rigId: "rig-1",
          sim: "ac",
          timestampMs: 1010,
          trackSlug: "monza",
          carSlug: "ks_ferrari_488_gt3",
          speedKmh: 210,
          rpm: 7000,
          gear: 4,
          throttle: 1,
          brake: 0,
          steer: 0,
          lapNumber: 1,
          currentLapMs: 6000,
          sectorIndex: 0,
          normalizedSplinePos: 0.2,
          worldX: 1,
          worldZ: 1,
          isValidLap: true,
          inPit: false,
          flags: [],
        },
      }),
    );

    // rig-1 tries to record a lap into rig-2's session s2 (must be rejected!)
    rig1Ws.send(
      JSON.stringify({
        type: "rig.lap_completed",
        rigId: "rig-1",
        sessionId: s2.session.id,
        lap: {
          id: "lap-spoofed-session",
          sessionId: s2.session.id,
          rigId: "rig-1",
          driverId: otherDriver.id,
          sim: "ac",
          trackSlug: "spa",
          carSlug: "ks_ferrari_488_gt3",
          lapNumber: 1,
          lapTimeMs: 120_000,
          sectorTimesMs: [40_000, 40_000, 40_000],
          isValid: true,
          verifiedContent: true,
          fixedSetup: false,
          assistsUsed: [],
          version: 1,
          retracted: false,
          recordedAt: new Date().toISOString(),
        },
      }),
    );

    // rig-1 sends valid lap for s1 claiming otherDriver.id twice -> stored with realDriver.id, broadcast once
    const validLapPayload = JSON.stringify({
      type: "rig.lap_completed",
      rigId: "rig-1",
      sessionId: s1.session.id,
      lap: {
        id: "lap-dedup-1",
        sessionId: s1.session.id,
        rigId: "rig-1",
        driverId: otherDriver.id,
        sim: "ac",
        trackSlug: "monza",
        carSlug: "ks_ferrari_488_gt3",
        lapNumber: 1,
        lapTimeMs: 109_000,
        sectorTimesMs: [35_000, 39_000, 35_000],
        isValid: true,
        verifiedContent: true,
        fixedSetup: false,
        assistsUsed: [],
        version: 1,
        retracted: false,
        recordedAt: new Date().toISOString(),
      },
    });
    rig1Ws.send(validLapPayload);
    rig1Ws.send(validLapPayload);

    await new Promise((r) => setTimeout(r, 120));

    expect(s2Msgs.length).toBe(0);
    const staffTelemetryFrames = staffMsgs
      .filter((m) => m.type === "telemetry.batch")
      .flatMap((m) => m.frames as Array<Record<string, unknown>>);
    expect(staffTelemetryFrames.some((f) => f.rigId === "rig-2")).toBe(false);
    expect(staffTelemetryFrames.some((f) => f.rigId === "rig-1")).toBe(true);
    expect(server.repos.laps.getLapById("lap-spoofed-session")).toBeNull();
    expect(server.repos.laps.getLapById("lap-dedup-1")?.driverId).toBe(realDriver.id);
    const dedupBroadcasts = staffMsgs.filter(
      (m) => m.type === "lap.completed" && (m.lap as Record<string, unknown>).id === "lap-dedup-1",
    );
    expect(dedupBroadcasts).toHaveLength(1);

    // Rotate rig-1 token -> active rig1Ws closes with 4401
    const rig1Closed = new Promise<number>((resolve) => {
      rig1Ws.once("close", (code) => resolve(code));
    });
    const rotateRes = await server.app.inject({
      method: "POST",
      url: "/api/v1/rigs/rig-1/rotate-token",
      headers: { cookie: adminCookie },
    });
    expect(rotateRes.statusCode).toBe(200);
    expect(await rig1Closed).toBe(4401);

    // Delete rig-2 (no laps recorded) -> active rig2Ws closes with 4401
    const rig2Closed = new Promise<number>((resolve) => {
      rig2Ws.once("close", (code) => resolve(code));
    });
    const deleteRes = await server.app.inject({
      method: "DELETE",
      url: "/api/v1/rigs/rig-2",
      headers: { cookie: adminCookie },
    });
    expect(deleteRes.statusCode).toBe(200);
    expect(await rig2Closed).toBe(4401);

    s2LiveWs.close();
    allStaffWs.close();
  });

  it("relays rig.input_nav from /ws/rig to owning rig and staff /ws/live sockets only", async () => {
    server = await createVenueServer({ dbPath: ":memory:" });
    const address = await server.app.listen({ port: 0, host: "127.0.0.1" });
    const wsBase = address.replace(/^http/, "ws");

    const setupRes = await server.app.inject({
      method: "POST",
      url: "/api/v1/auth/setup",
      payload: { username: "admin", password: "StrongPassword123!" },
    });
    const adminCookie = String(setupRes.headers["set-cookie"]).split(";")[0]!;

    const r1 = await server.app.inject({
      method: "POST",
      url: "/api/v1/rigs",
      headers: { cookie: adminCookie },
      payload: { id: "rig-1", name: "Rig 1", zone: "main" },
    });
    const rig1Token = (r1.json() as { rigToken: string }).rigToken;

    const r2 = await server.app.inject({
      method: "POST",
      url: "/api/v1/rigs",
      headers: { cookie: adminCookie },
      payload: { id: "rig-2", name: "Rig 2", zone: "main" },
    });
    const rig2Token = (r2.json() as { rigToken: string }).rigToken;

    const publicLiveWs = new WebSocket(`${wsBase}/ws/live?channel=all`);
    const rig1LiveWs = new WebSocket(`${wsBase}/ws/live?channel=all&token=${encodeURIComponent(rig1Token)}`);
    const rig2LiveWs = new WebSocket(`${wsBase}/ws/live?channel=all&token=${encodeURIComponent(rig2Token)}`);
    const staffLiveWs = new WebSocket(`${wsBase}/ws/live?channel=all`, {
      headers: { cookie: adminCookie },
    });
    const otherSessionStaffWs = new WebSocket(`${wsBase}/ws/live?channel=all&sessionId=other-session`, {
      headers: { cookie: adminCookie },
    });
    const rig1AgentWs = new WebSocket(`${wsBase}/ws/rig`, {
      headers: { "x-rig-token": rig1Token },
    });

    const publicMsgs: Array<Record<string, unknown>> = [];
    const rig1Msgs: Array<Record<string, unknown>> = [];
    const rig2Msgs: Array<Record<string, unknown>> = [];
    const staffMsgs: Array<Record<string, unknown>> = [];
    const otherSessionStaffMsgs: Array<Record<string, unknown>> = [];

    publicLiveWs.on("message", (d) => publicMsgs.push(JSON.parse(String(d)) as Record<string, unknown>));
    rig1LiveWs.on("message", (d) => rig1Msgs.push(JSON.parse(String(d)) as Record<string, unknown>));
    rig2LiveWs.on("message", (d) => rig2Msgs.push(JSON.parse(String(d)) as Record<string, unknown>));
    staffLiveWs.on("message", (d) => staffMsgs.push(JSON.parse(String(d)) as Record<string, unknown>));
    otherSessionStaffWs.on("message", (d) =>
      otherSessionStaffMsgs.push(JSON.parse(String(d)) as Record<string, unknown>),
    );

    await Promise.all([
      waitForOpen(publicLiveWs),
      waitForOpen(rig1LiveWs),
      waitForOpen(rig2LiveWs),
      waitForOpen(staffLiveWs),
      waitForOpen(otherSessionStaffWs),
      waitForOpen(rig1AgentWs),
    ]);

    rig1AgentWs.send(
      JSON.stringify({
        type: "rig.input_nav",
        rigId: "rig-1",
        action: "confirm",
        source: "wheel_dpad",
        timestampMs: 12345,
      }),
    );

    await new Promise((r) => setTimeout(r, 120));

    expect(rig1Msgs.some((m) => m.type === "rig.input_nav" && m.rigId === "rig-1" && m.action === "confirm")).toBe(true);
    expect(staffMsgs.some((m) => m.type === "rig.input_nav" && m.rigId === "rig-1" && m.action === "confirm")).toBe(true);
    expect(publicMsgs.some((m) => m.type === "rig.input_nav")).toBe(false);
    expect(rig2Msgs.some((m) => m.type === "rig.input_nav")).toBe(false);
    expect(otherSessionStaffMsgs.some((m) => m.type === "rig.input_nav")).toBe(false);

    // Rotating rig-1's token must ALSO close its authenticated /ws/live socket with 4401
    const rig1LiveClosed = new Promise<number>((resolve) => {
      rig1LiveWs.once("close", (code) => resolve(code));
    });
    const rotateRes = await server.app.inject({
      method: "POST",
      url: "/api/v1/rigs/rig-1/rotate-token",
      headers: { cookie: adminCookie },
    });
    expect(rotateRes.statusCode).toBe(200);
    expect(await rig1LiveClosed).toBe(4401);

    publicLiveWs.close();
    rig2LiveWs.close();
    staffLiveWs.close();
    otherSessionStaffWs.close();
    rig1AgentWs.close();
  });
});
