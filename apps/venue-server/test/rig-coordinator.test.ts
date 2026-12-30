/**
 * Copyright (c) 2026 JBC Software Development LLC & OpenPit Contributors
 * SPDX-License-Identifier: MIT
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import type { ServerToRigMessage } from "@openpit/protocol";
import { createVenueServer, type VenueServerInstance } from "../src/app.js";

let server: VenueServerInstance | null = null;

afterEach(async () => {
  if (server) {
    await server.close();
    server = null;
  }
});

describe("RigCoordinator state machine", () => {
  it("supports waiting_start, 15m auto-start timeout via tickAutoStart, and running expiry", async () => {
    let nowMs = Date.UTC(2026, 5, 1, 12, 0, 0);
    server = await createVenueServer({
      dbPath: ":memory:",
      now: () => nowMs,
      autoStartTimeoutMs: 15 * 60 * 1000,
    });

    server.repos.rigs.createRig({ id: "rig-1", name: "Rig 1", status: "idle", sortOrder: 1 });

    const sent: ServerToRigMessage[] = [];
    vi.spyOn(server.wsHub, "sendToRig").mockImplementation((_rigId, msg) => {
      sent.push(msg);
      return true;
    });

    const launch = server.coordinator.launchSession({
      mode: "hotlap",
      sim: "ac",
      trackSlug: "monza",
      carSlug: "ks_ferrari_488_gt3",
      durationMinutes: 10,
      startClockWhenReady: true,
      rigAssignments: [{ rigId: "rig-1" }],
    });

    expect(launch.rigs[0]?.status).toBe("waiting_start");
    expect(launch.autoStartDeadlineAt).toBe(new Date(nowMs + 15 * 60 * 1000).toISOString());
    expect(sent.some((m) => m.type === "rig.launch")).toBe(true);

    // 14m59s later: still waiting_start
    nowMs += 15 * 60 * 1000 - 1000;
    const beforeDeadline = server.coordinator.tickAutoStart(nowMs);
    expect(beforeDeadline.autoStartedRigIds).toEqual([]);
    expect(server.repos.rigs.getRigById("rig-1")?.status).toBe("waiting_start");

    // 15m00s: auto-starts!
    nowMs += 1000;
    const atDeadline = server.coordinator.tickAutoStart(nowMs);
    expect(atDeadline.autoStartedRigIds).toEqual(["rig-1"]);
    const runningRig = server.repos.rigs.getRigById("rig-1")!;
    expect(runningRig.status).toBe("running");
    expect(runningRig.clockEndsAt).toBe(new Date(nowMs + 10 * 60 * 1000).toISOString());
    expect(sent.some((m) => m.type === "rig.start_clock")).toBe(true);

    // Extend session by 120s
    const extended = server.coordinator.extendSession("rig-1", 120);
    expect(extended.clockEndsAt).toBe(new Date(nowMs + 12 * 60 * 1000).toISOString());
    expect(sent.some((m) => m.type === "rig.extend_time" && m.addSeconds === 120)).toBe(true);

    // Advance past clockEndsAt -> ends cleanly back to idle
    nowMs += 12 * 60 * 1000 + 500;
    const expired = server.coordinator.tickAutoStart(nowMs);
    expect(expired.endedRigIds).toEqual(["rig-1"]);
    expect(server.repos.rigs.getRigById("rig-1")?.status).toBe("idle");
    expect(server.repos.sessions.getSessionById(launch.session.id)?.status).toBe("completed");
    expect(sent.some((m) => m.type === "rig.end_session")).toBe(true);
  });

  it("synchronizes group start clocks across multiple rigs and preserves remaining ms across pause/resume", async () => {
    let nowMs = Date.UTC(2026, 5, 1, 14, 0, 0);
    server = await createVenueServer({
      dbPath: ":memory:",
      now: () => nowMs,
    });

    server.repos.rigs.createRig({ id: "rig-1", name: "Rig 1", status: "idle", sortOrder: 1 });
    server.repos.rigs.createRig({ id: "rig-2", name: "Rig 2", status: "idle", sortOrder: 2 });

    const sentByRig = new Map<string, ServerToRigMessage[]>();
    vi.spyOn(server.wsHub, "sendToRig").mockImplementation((rigId, msg) => {
      const list = sentByRig.get(rigId) ?? [];
      list.push(msg);
      sentByRig.set(rigId, list);
      return true;
    });

    const launch = server.coordinator.launchSession({
      mode: "race_group",
      sim: "ac",
      trackSlug: "spa",
      carSlug: "ks_porsche_911_gt3_r",
      durationMinutes: 15,
      startClockWhenReady: true,
      synchronizedGroupStart: true,
      rigAssignments: [{ rigId: "rig-1" }, { rigId: "rig-2" }],
    });

    expect(launch.session.type).toBe("group");
    expect(launch.rigs.every((r) => r.status === "waiting_start")).toBe(true);

    nowMs += 30_000;
    const started = server.coordinator.startGroupClock(launch.session.id);
    expect(started).toHaveLength(2);
    expect(started[0]!.clockStartedAt).toBe(started[1]!.clockStartedAt);
    expect(started[0]!.clockEndsAt).toBe(started[1]!.clockEndsAt);

    // Run for 3 minutes, then pause rig-1
    nowMs += 3 * 60 * 1000;
    const paused = server.coordinator.pauseRig("rig-1", "driver adjustment");
    expect(paused.status).toBe("paused");
    expect(paused.remainingMsOnPause).toBe(12 * 60 * 1000);
    expect(paused.clockEndsAt).toBeNull();

    // Wait 5 minutes while paused; remaining ms must be preserved on resume!
    nowMs += 5 * 60 * 1000;
    const resumed = server.coordinator.resumeRig("rig-1");
    expect(resumed.status).toBe("running");
    expect(resumed.remainingMsOnPause).toBeNull();
    expect(resumed.clockEndsAt).toBe(new Date(nowMs + 12 * 60 * 1000).toISOString());

    const rig1Msgs = sentByRig.get("rig-1") ?? [];
    expect(rig1Msgs.some((m) => m.type === "rig.pause")).toBe(true);
    expect(rig1Msgs.some((m) => m.type === "rig.resume")).toBe(true);
  });

  it("preempts demo mode and walk-up sessions for staff launches", async () => {
    server = await createVenueServer({ dbPath: ":memory:" });
    server.repos.rigs.createRig({ id: "rig-1", name: "Rig 1", status: "idle", sortOrder: 1 });
    server.repos.rigs.createRig({ id: "rig-2", name: "Rig 2", status: "idle", sortOrder: 2 });

    const sent: Array<{ rigId: string; msg: ServerToRigMessage }> = [];
    vi.spyOn(server.wsHub, "sendToRig").mockImplementation((rigId, msg) => {
      sent.push({ rigId, msg });
      return true;
    });

    // Put rig-1 into demo mode
    server.coordinator.startDemoMode(["rig-1"], "ac", "monza", "ks_ferrari_488_gt3");
    expect(server.repos.rigs.getRigById("rig-1")?.status).toBe("demo");

    // Staff launch preempts demo mode automatically
    const staffLaunch = server.coordinator.launchSession({
      mode: "hotlap",
      sim: "ac",
      trackSlug: "monza",
      carSlug: "ks_ferrari_488_gt3",
      durationMinutes: 10,
      source: "staff",
      rigAssignments: [{ rigId: "rig-1" }],
    });
    expect(staffLaunch.preemptedRigIds).toContain("rig-1");
    expect(server.repos.rigs.getRigById("rig-1")?.status).toBe("waiting_start");
    expect(sent.some((e) => e.rigId === "rig-1" && e.msg.type === "rig.demo_control" && e.msg.action === "stop")).toBe(true);

    // Put rig-2 into walk-up session
    server.repos.venue.updateSettings({ rigLauncherPolicy: "full_self_service" });
    const walkup = server.coordinator.launchSession({
      mode: "practice",
      sim: "ac",
      trackSlug: "imola",
      carSlug: "ks_porsche_911_gt3_r",
      durationMinutes: 10,
      source: "walkup",
      rigAssignments: [{ rigId: "rig-2" }],
    });
    expect(server.repos.rigs.getRigById("rig-2")?.activeSessionId).toBe(walkup.session.id);

    // Staff launch preempts walk-up session cleanly
    const staffOverWalkup = server.coordinator.launchSession({
      mode: "race_ai",
      sim: "ac",
      trackSlug: "spa",
      carSlug: "ks_ferrari_488_gt3",
      durationMinutes: 15,
      source: "staff",
      rigAssignments: [{ rigId: "rig-2" }],
    });
    expect(staffOverWalkup.preemptedRigIds).toContain("rig-2");
    expect(server.repos.sessions.getSessionById(walkup.session.id)?.status).toBe("completed");
    expect(server.repos.rigs.getRigById("rig-2")?.activeSessionId).toBe(staffOverWalkup.session.id);
  });

  it("enforces venue default and per-rig override launcher policies for walk-up launches", async () => {
    server = await createVenueServer({ dbPath: ":memory:" });
    server.repos.rigs.createRig({ id: "rig-1", name: "Rig 1", status: "idle", sortOrder: 1 });
    server.repos.rigs.createRig({
      id: "rig-2",
      name: "Rig 2",
      status: "idle",
      sortOrder: 2,
      launcherPolicyOverride: "walkup_presets",
    });
    server.repos.rigs.createRig({
      id: "rig-3",
      name: "Rig 3",
      status: "idle",
      sortOrder: 3,
      launcherPolicyOverride: "full_self_service",
    });

    const preset = server.repos.rigs.createLaunchPreset({
      name: "Monza GT3",
      sim: "ac",
      mode: "hotlap",
      trackSlug: "monza",
      carSlug: "ks_ferrari_488_gt3",
      durationMinutes: 10,
    });

    // Default venue policy is locked_to_staff
    expect(server.coordinator.getRigPolicy("rig-1")).toBe("locked_to_staff");
    expect(server.coordinator.getRigPolicy("rig-2")).toBe("walkup_presets");
    expect(server.coordinator.getRigPolicy("rig-3")).toBe("full_self_service");

    // locked_to_staff rejects walk-up
    expect(() =>
      server.coordinator.launchSession({
        mode: "hotlap",
        sim: "ac",
        trackSlug: "monza",
        carSlug: "ks_ferrari_488_gt3",
        durationMinutes: 10,
        presetId: preset.id,
        source: "walkup",
        rigAssignments: [{ rigId: "rig-1" }],
      }),
    ).toThrow(/locked/i);

    // walkup_presets rejects without presetId, allows with presetId
    expect(() =>
      server.coordinator.launchSession({
        mode: "hotlap",
        sim: "ac",
        trackSlug: "monza",
        carSlug: "ks_ferrari_488_gt3",
        durationMinutes: 10,
        source: "walkup",
        rigAssignments: [{ rigId: "rig-2" }],
      }),
    ).toThrow(/preset/i);

    const presetLaunch = server.coordinator.launchSession({
      mode: "hotlap",
      sim: "ac",
      trackSlug: "monza",
      carSlug: "ks_ferrari_488_gt3",
      durationMinutes: 10,
      presetId: preset.id,
      source: "walkup",
      rigAssignments: [{ rigId: "rig-2" }],
    });
    expect(presetLaunch.rigs[0]?.activeSessionId).toBe(presetLaunch.session.id);

    // full_self_service allows custom launch without preset
    const customLaunch = server.coordinator.launchSession({
      mode: "practice",
      sim: "ac",
      trackSlug: "spa",
      carSlug: "ks_porsche_911_gt3_r",
      durationMinutes: 15,
      source: "walkup",
      rigAssignments: [{ rigId: "rig-3" }],
    });
    expect(customLaunch.rigs[0]?.activeSessionId).toBe(customLaunch.session.id);
  });

  it("prepares external AC server bundles and handles missing local server binary cleanly", async () => {
    server = await createVenueServer({
      dbPath: ":memory:",
      supervisorOptions: {
        externalHost: "192.168.10.50",
        acServerBinaryPath: "/nonexistent/acServer-missing-binary",
      },
    });

    const bundle = server.supervisor.prepareExternalBundle({
      sim: "ac",
      serverName: "OpenPit Lobby 1",
      trackSlug: "shuto_revival_project",
      carSlugs: ["ks_ferrari_488_gt3"],
      maxClients: 8,
      trafficEnabled: true,
    });
    expect(bundle.mode).toBe("external");
    expect(bundle.files.map((f) => f.path)).toEqual(
      expect.arrayContaining(["server_cfg.ini", "entry_list.ini", "extra_cfg.yml"]),
    );
    expect(bundle.joinUri).toContain("acmanager://");

    const ports1 = server.supervisor.allocatePorts();
    const ports2 = server.supervisor.allocatePorts();
    expect(ports1.udpPort).not.toBe(ports2.udpPort);
    expect(ports1.httpPort).not.toBe(ports2.httpPort);
    expect(ports1.pluginLocalPort).not.toBe(ports2.pluginLocalPort);

    const localResult = server.supervisor.startLocalServer({
      sessionId: "sess-local-1",
      sim: "ac",
      serverName: "Local Test",
      trackSlug: "monza",
      carSlugs: ["ks_ferrari_488_gt3"],
      maxClients: 4,
    });
    expect(localResult.started).toBe(false);
    expect(localResult.error).toMatch(/binary/i);
    expect(localResult.instance.files.length).toBeGreaterThanOrEqual(2);
  });

  it("steps LiveVenueSimulator and persists laps + invokes onLapCompleted hook", async () => {
    const hookedLaps: string[] = [];
    server = await createVenueServer({
      dbPath: ":memory:",
      hooks: {
        onLapCompleted: (lap) => hookedLaps.push(lap.id),
      },
    });

    const started = server.simulator.start({
      rigCount: 2,
      sim: "ac",
      trackSlug: "monza",
      carSlug: "ks_ferrari_488_gt3",
      mode: "race_group",
      autoTick: false,
    });
    expect(started.active).toBe(true);
    expect(server.repos.rigs.getRigById("rig-1")?.status).toBe("demo");

    // Step enough time for cars to complete a full Monza lap (~110s at ~195 km/h)
    const stepResult = server.simulator.step(140_000);
    expect(stepResult.frames.length).toBe(2);
    expect(stepResult.laps.length).toBeGreaterThan(0);

    const persistedLaps = server.repos.laps.listLaps();
    expect(persistedLaps.length).toBe(stepResult.laps.length);
    expect(hookedLaps.length).toBe(stepResult.laps.length);

    const stopped = server.simulator.stop();
    expect(stopped.active).toBe(false);
    expect(server.repos.rigs.getRigById("rig-1")?.status).toBe("idle");
  });

  it("wires health, presets, session launch (external bundle), rig control, and simulator HTTP routes", async () => {
    server = await createVenueServer({
      dbPath: ":memory:",
      supervisorOptions: { externalHost: "10.0.0.10" },
    });

    const health = await server.app.inject({ method: "GET", url: "/api/v1/health" });
    expect(health.statusCode).toBe(200);
    expect(health.json()).toMatchObject({ status: "ok", simulatorActive: false });

    const setup = await server.app.inject({
      method: "POST",
      url: "/api/v1/auth/setup",
      payload: { username: "admin", password: "StrongPassword123!" },
    });
    const adminCookie = String(setup.headers["set-cookie"]).split(";")[0]!;

    const rigRes = await server.app.inject({
      method: "POST",
      url: "/api/v1/rigs",
      headers: { cookie: adminCookie },
      payload: { id: "rig-1", name: "Rig 1" },
    });
    expect(rigRes.statusCode).toBe(201);

    const presetRes = await server.app.inject({
      method: "POST",
      url: "/api/v1/presets",
      headers: { cookie: adminCookie },
      payload: {
        name: "Traffic Run",
        sim: "ac",
        mode: "traffic",
        trackSlug: "shuto_revival_project",
        carSlug: "ks_ferrari_488_gt3",
        durationMinutes: 10,
      },
    });
    expect(presetRes.statusCode).toBe(201);
    const presetId = presetRes.json().preset.id as string;

    const launchRes = await server.app.inject({
      method: "POST",
      url: "/api/v1/sessions/launch",
      headers: { cookie: adminCookie },
      payload: {
        mode: "traffic",
        sim: "ac",
        trackSlug: "shuto_revival_project",
        carSlug: "ks_ferrari_488_gt3",
        durationMinutes: 10,
        presetId,
        serverMode: "external",
        startClockWhenReady: true,
        rigAssignments: [{ rigId: "rig-1" }],
      },
    });
    expect(launchRes.statusCode).toBe(201);
    const launchBody = launchRes.json();
    expect(launchBody.serverBundle.mode).toBe("external");
    expect(launchBody.serverBundle.joinUri).toContain("acmanager://");
    expect(launchBody.rigs[0].status).toBe("waiting_start");

    expect(
      (
        await server.app.inject({
          method: "POST",
          url: "/api/v1/rigs/rig-1/start-clock",
          headers: { cookie: adminCookie },
        })
      ).json().rig.status,
    ).toBe("running");

    expect(
      (
        await server.app.inject({
          method: "POST",
          url: "/api/v1/rigs/rig-1/pause",
          headers: { cookie: adminCookie },
          payload: { reason: "seat" },
        })
      ).json().rig.status,
    ).toBe("paused");

    expect(
      (
        await server.app.inject({
          method: "POST",
          url: "/api/v1/rigs/rig-1/resume",
          headers: { cookie: adminCookie },
        })
      ).json().rig.status,
    ).toBe("running");

    expect(
      (
        await server.app.inject({
          method: "POST",
          url: "/api/v1/rigs/rig-1/extend",
          headers: { cookie: adminCookie },
          payload: { addSeconds: 60 },
        })
      ).statusCode,
    ).toBe(200);

    expect(
      (
        await server.app.inject({
          method: "POST",
          url: "/api/v1/rigs/rig-1/end",
          headers: { cookie: adminCookie },
          payload: { reason: "done" },
        })
      ).json().rig.status,
    ).toBe("idle");

    const simStart = await server.app.inject({
      method: "POST",
      url: "/api/v1/simulator/start",
      headers: { cookie: adminCookie },
      payload: { rigCount: 2, mode: "traffic", autoTick: false },
    });
    expect(simStart.statusCode).toBe(200);
    expect(simStart.json().active).toBe(true);

    const simStep = await server.app.inject({
      method: "POST",
      url: "/api/v1/simulator/step",
      headers: { cookie: adminCookie },
      payload: { deltaMs: 2500 },
    });
    expect(simStep.statusCode).toBe(200);
    expect(simStep.json().frames).toHaveLength(2);

    const simStop = await server.app.inject({
      method: "POST",
      url: "/api/v1/simulator/stop",
      headers: { cookie: adminCookie },
    });
    expect(simStop.statusCode).toBe(200);
    expect(simStop.json().active).toBe(false);
  });

  it("strictly locks walkup_presets fields and rejects rig-supplied driverId", async () => {
    server = await createVenueServer({ dbPath: ":memory:" });
    const setup = await server.app.inject({
      method: "POST",
      url: "/api/v1/auth/setup",
      payload: { username: "admin", password: "StrongPassword123!" },
    });
    const adminCookie = String(setup.headers["set-cookie"]).split(";")[0]!;

    const rigRes = await server.app.inject({
      method: "POST",
      url: "/api/v1/rigs",
      headers: { cookie: adminCookie },
      payload: { id: "rig-1", name: "Rig 1", launcherPolicyOverride: "walkup_presets" },
    });
    const { rigToken } = rigRes.json() as { rigToken: string };

    const driver = server.repos.drivers.createDriver({
      displayName: "Real Driver",
      handle: "reald",
    });

    const preset = server.repos.rigs.createLaunchPreset({
      name: "Monza GT3 10m",
      sim: "ac",
      mode: "hotlap",
      trackSlug: "monza",
      carSlug: "ks_ferrari_488_gt3",
      durationMinutes: 10,
      startClockWhenReady: true,
    });

    // Reject arbitrary driverId from rig token
    const badDriver = await server.app.inject({
      method: "POST",
      url: "/api/v1/rigs/rig-1/walkup-launch",
      headers: { "x-rig-token": rigToken },
      payload: { presetId: preset.id, driverId: driver.id },
    });
    expect(badDriver.statusCode).toBe(403);

    // Reject overriding durationMinutes / trackSlug / carSlug / mode / fixedSetup from preset
    for (const overridePayload of [
      { presetId: preset.id, durationMinutes: 60 },
      { presetId: preset.id, trackSlug: "spa" },
      { presetId: preset.id, carSlug: "ks_porsche_911_gt3_r" },
      { presetId: preset.id, mode: "race_ai" },
      { presetId: preset.id, fixedSetup: true },
      { presetId: preset.id, assistsAllowed: false },
      { presetId: preset.id, startClockWhenReady: false },
    ]) {
      const res = await server.app.inject({
        method: "POST",
        url: "/api/v1/rigs/rig-1/walkup-launch",
        headers: { "x-rig-token": rigToken },
        payload: overridePayload,
      });
      expect(res.statusCode).toBe(403);
    }

    // Valid preset-only walkup launch succeeds
    const ok = await server.app.inject({
      method: "POST",
      url: "/api/v1/rigs/rig-1/walkup-launch",
      headers: { "x-rig-token": rigToken },
      payload: { presetId: preset.id },
    });
    expect(ok.statusCode).toBe(201);
    expect(ok.json().session.durationMinutes).toBe(10);
    expect(ok.json().session.trackSlug).toBe("monza");
  });

  it("prevents double port release, rejects arbitrary binaryPath, enforces admin for local server launch, and preserves active session on disconnect", async () => {
    const { EventEmitter } = await import("node:events");
    const fakeChildren: Array<EventEmitter & { pid: number; kill: () => boolean }> = [];
    const { writeFileSync, mkdtempSync, rmSync } = await import("node:fs");
    const { tmpdir } = await import("node:os");
    const { join } = await import("node:path");
    const dir = mkdtempSync(join(tmpdir(), "openpit-bin-test-"));
    const fakeBin = join(dir, "acServer");
    writeFileSync(fakeBin, "#!/bin/sh\n");

    let nowMs = Date.UTC(2026, 5, 1, 16, 0, 0);
    try {
      server = await createVenueServer({
        dbPath: ":memory:",
        now: () => nowMs,
        supervisorOptions: {
          externalHost: "192.168.1.20",
          acServerBinaryPath: fakeBin,
          workDir: join(dir, "work"),
          spawnFn: (() => {
            const child = Object.assign(new EventEmitter(), {
              pid: 12345 + fakeChildren.length,
              kill: () => true,
            });
            fakeChildren.push(child);
            return child;
          }) as unknown as typeof import("node:child_process").spawn,
        },
      });

      const setup = await server.app.inject({
        method: "POST",
        url: "/api/v1/auth/setup",
        payload: { username: "admin", password: "StrongPassword123!" },
      });
      const adminCookie = String(setup.headers["set-cookie"]).split(";")[0]!;

      // Create kiosk token (non-admin staff)
      const pairRes = await server.app.inject({
        method: "POST",
        url: "/api/v1/pairings",
        headers: { cookie: adminCookie },
        payload: { kind: "kiosk", label: "Desk" },
      });
      const claimRes = await server.app.inject({
        method: "POST",
        url: "/api/v1/pairings/claim",
        payload: { code: pairRes.json().pairingCode },
      });
      const kioskToken = claimRes.json().token as string;

      await server.app.inject({
        method: "POST",
        url: "/api/v1/rigs",
        headers: { cookie: adminCookie },
        payload: { id: "rig-1", name: "Rig 1" },
      });

      // Kiosk cannot launch local dedicated server (403)
      const kioskLocal = await server.app.inject({
        method: "POST",
        url: "/api/v1/sessions/launch",
        headers: { authorization: `Bearer ${kioskToken}` },
        payload: {
          mode: "race_group",
          sim: "ac",
          trackSlug: "monza",
          carSlug: "ks_ferrari_488_gt3",
          durationMinutes: 10,
          serverMode: "local",
          rigAssignments: [{ rigId: "rig-1" }],
        },
      });
      expect(kioskLocal.statusCode).toBe(403);

      // Arbitrary binaryPath rejected on /api/v1/servers/local/start
      const badBin = await server.app.inject({
        method: "POST",
        url: "/api/v1/servers/local/start",
        headers: { cookie: adminCookie },
        payload: {
          sessionId: "s-bad",
          sim: "ac",
          serverName: "Bad",
          trackSlug: "monza",
          carSlugs: ["ks_ferrari_488_gt3"],
          maxClients: 2,
          binaryPath: "/bin/sh",
        },
      });
      expect(badBin.statusCode).toBe(400);

      // Admin local launch starts server FIRST and sends serverHost/serverPort/joinUri in rig.launch
      const sentMsgs: Array<Record<string, unknown>> = [];
      vi.spyOn(server.wsHub, "sendToRig").mockImplementation((_rigId, msg) => {
        sentMsgs.push(msg as unknown as Record<string, unknown>);
        return true;
      });

      const localLaunch = await server.app.inject({
        method: "POST",
        url: "/api/v1/sessions/launch",
        headers: { cookie: adminCookie },
        payload: {
          mode: "race_group",
          sim: "ac",
          trackSlug: "monza",
          carSlug: "ks_ferrari_488_gt3",
          durationMinutes: 10,
          serverMode: "local",
          startClockWhenReady: false,
          rigAssignments: [{ rigId: "rig-1" }],
        },
      });
      expect(localLaunch.statusCode).toBe(201);
      const localBody = localLaunch.json();
      expect(localBody.localServer.started).toBe(true);
      expect(localBody.session.joinUri).toContain("acmanager://");
      expect(sentMsgs[0]).toMatchObject({
        type: "rig.launch",
        serverHost: "192.168.1.20",
        serverPort: localBody.localServer.instance.ports.udpPort,
        joinUri: localBody.localServer.instance.joinUri,
      });

      // Same-source active session cannot be overwritten (409 RIG_BUSY)
      expect(() =>
        server!.coordinator.launchSession({
          mode: "hotlap",
          sim: "ac",
          trackSlug: "spa",
          carSlug: "ks_ferrari_488_gt3",
          durationMinutes: 10,
          source: "staff",
          rigAssignments: [{ rigId: "rig-1" }],
        }),
      ).toThrow(/busy/i);

      // Stop instance 1 (releases slot 0), start instance 2 (reuses slot 0), then emit delayed exit on child 1.
      // Child 1's delayed exit MUST NOT release slot 0 held by instance 2!
      const inst1Id = localBody.localServer.instance.id as string;
      expect(server.supervisor.stopInstance(inst1Id)).toBe(true);
      const inst2 = server.supervisor.startLocalServer({
        sessionId: "s-2",
        sim: "ac",
        serverName: "Server 2",
        trackSlug: "monza",
        carSlugs: ["ks_ferrari_488_gt3"],
        maxClients: 2,
      });
      expect(inst2.started).toBe(true);
      expect(inst2.instance.ports.slot).toBe(0);
      fakeChildren[0]!.emit("exit", 0);
      const inst3 = server.supervisor.allocatePorts();
      expect(inst3.slot).toBe(1);

      // Transient WS disconnect -> reconnect restores running status instead of resetting to idle
      server.coordinator.handleRigDisconnected("rig-1");
      expect(server.repos.rigs.getRigById("rig-1")?.status).toBe("offline");
      server.coordinator.handleRigConnected("rig-1", "10.0.0.1");
      expect(server.repos.rigs.getRigById("rig-1")?.status).toBe("running");

      // extendSession past clockEndsAt extends from nowMs rather than expired clockEndsAt
      nowMs += 20 * 60 * 1000;
      const extended = server.coordinator.extendSession("rig-1", 120);
      expect(extended.clockEndsAt).toBe(new Date(nowMs + 120_000).toISOString());

      // Demo callback guard: after staff preempts demo rig, late simulator events are ignored
      server.repos.rigs.createRig({ id: "rig-2", name: "Rig 2", status: "idle", sortOrder: 2 });
      server.simulator.start({ rigCount: 2, autoTick: false });
      server.coordinator.launchSession({
        mode: "hotlap",
        sim: "ac",
        trackSlug: "monza",
        carSlug: "ks_ferrari_488_gt3",
        durationMinutes: 10,
        source: "staff",
        rigAssignments: [{ rigId: "rig-2" }],
      });
      const lapsBefore = server.repos.laps.listLaps({ rigId: "rig-2" }).length;
      server.simulator.step(140_000);
      expect(server.repos.laps.listLaps({ rigId: "rig-2" }).length).toBe(lapsBefore);

      // stopDemoMode marks session_rigs leftAt
      const demoSessionId = server.simulator.getStatus().sessionId!;
      const rig2Assignment = server.repos.sessions.getSessionRig(demoSessionId, "rig-2");
      expect(rig2Assignment?.leftAt).not.toBeNull();

      // DELETE rig with lap history returns 409 instead of 500
      const simRig1Laps = server.repos.laps.listLaps({ rigId: "rig-1" }).length;
      if (simRig1Laps === 0) {
        server.coordinator.persistAndBroadcastLap({
          sessionId: localBody.session.id,
          rigId: "rig-1",
          sim: "ac",
          trackSlug: "monza",
          carSlug: "ks_ferrari_488_gt3",
          lapNumber: 1,
          lapTimeMs: 105_000,
          isValid: true,
        });
      }
      const delHist = await server.app.inject({
        method: "DELETE",
        url: "/api/v1/rigs/rig-1",
        headers: { cookie: adminCookie },
      });
      expect(delHist.statusCode).toBe(409);
    } finally {
      if (server) {
        await server.close();
        server = null;
      }
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
