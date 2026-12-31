/**
 * Copyright (c) 2026 JBC Software Development LLC & OpenPit Contributors
 * SPDX-License-Identifier: MIT
 */
import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import type { TelemetryFrame } from "@openpit/protocol";
import {
  AutoDirectorStub,
  DBoxStub,
  FfmpegRecapQueueStub,
  LocalContentSyncStub,
  NextLevelRacingStub,
  type BroadcastDirector,
  type ContentSyncer,
  type MotionController,
  type RecapRenderer,
} from "../src/index.js";

function makeTelemetry(overrides: Partial<TelemetryFrame> = {}): TelemetryFrame {
  return {
    rigId: "rig-1",
    sim: "ac",
    timestampMs: 1_000,
    trackSlug: "monza",
    carSlug: "ks_ferrari_488_gt3",
    speedKmh: 210,
    rpm: 7_200,
    gear: 5,
    throttle: 0.85,
    brake: 0.1,
    steer: -0.25,
    lapNumber: 2,
    currentLapMs: 42_500,
    lastLapMs: 108_400,
    bestLapMs: 107_950,
    sectorIndex: 1,
    normalizedSplinePos: 0.42,
    worldX: 120,
    worldZ: -45,
    isValidLap: true,
    inPit: false,
    flags: [],
    ...overrides,
  };
}

function sha256Hex(content: string | Uint8Array): string {
  return createHash("sha256").update(content).digest("hex");
}

describe("MotionController stubs", () => {
  it("enforces safe disconnected -> parked -> active -> parked -> disconnected lifecycle on NextLevelRacingStub", async () => {
    const controller: MotionController = new NextLevelRacingStub({
      rigId: "rig-1",
      intensity: 0.8,
    });

    expect(controller.getStatus()).toMatchObject({
      provider: "next_level_racing",
      state: "disconnected",
      connected: false,
      parked: true,
      intensity: 0.8,
      framesApplied: 0,
      lastCue: null,
    });

    await expect(controller.resume()).rejects.toThrow(/connect/i);
    await expect(controller.park()).rejects.toThrow(/connect/i);

    const ignoredDisconnected = await controller.applyTelemetry(makeTelemetry());
    expect(ignoredDisconnected.applied).toBe(false);
    expect(ignoredDisconnected.reason).toBe("disconnected");

    const connected = await controller.connect();
    expect(connected.state).toBe("parked");
    expect(connected.connected).toBe(true);
    expect(connected.parked).toBe(true);

    // Connecting again is safely idempotent.
    expect((await controller.connect()).state).toBe("parked");

    const ignoredParked = await controller.applyTelemetry(makeTelemetry());
    expect(ignoredParked.applied).toBe(false);
    expect(ignoredParked.reason).toBe("parked");

    const resumed = await controller.resume();
    expect(resumed.state).toBe("active");
    expect(resumed.parked).toBe(false);

    const applied = await controller.applyTelemetry(
      makeTelemetry({ throttle: 1, brake: 0, steer: 0.5, speedKmh: 280 }),
    );
    expect(applied.applied).toBe(true);
    expect(applied.cue).not.toBeNull();
    expect(applied.cue!.pitch).toBeGreaterThan(0);
    expect(applied.cue!.roll).toBeGreaterThan(0);
    expect(applied.cue!.pitch).toBeLessThanOrEqual(1);
    expect(applied.cue!.roll).toBeLessThanOrEqual(1);
    expect(controller.getStatus().framesApplied).toBe(1);

    // Parking zeroes active cue and blocks further telemetry cues.
    const parked = await controller.park();
    expect(parked.state).toBe("parked");
    expect(parked.parked).toBe(true);
    expect(parked.lastCue).toEqual({ pitch: 0, roll: 0, heave: 0, yaw: 0 });

    const disconnected = await controller.disconnect();
    expect(disconnected.state).toBe("disconnected");
    expect(disconnected.connected).toBe(false);
    expect(disconnected.lastCue).toBeNull();
  });

  it("clamps intensity and produces bounded 4DOF actuator cues on DBoxStub", async () => {
    const controller = new DBoxStub({ rigId: "rig-2", intensity: 2.5 });
    expect(controller.getStatus().provider).toBe("dbox");
    expect(controller.getStatus().intensity).toBe(1);

    await controller.connect();
    await controller.resume();

    const braking = await controller.applyTelemetry(
      makeTelemetry({ rigId: "rig-2", throttle: 0, brake: 1, steer: -1, rpm: 9_000, speedKmh: 310 }),
    );
    expect(braking.applied).toBe(true);
    expect(braking.cue).not.toBeNull();
    expect(braking.cue!.pitch).toBeLessThan(0);
    expect(braking.cue!.roll).toBeLessThan(0);
    expect(braking.cue!.pitch).toBeGreaterThanOrEqual(-1);
    expect(braking.cue!.roll).toBeGreaterThanOrEqual(-1);
    expect(braking.cue!.heave).toBeGreaterThanOrEqual(-1);
    expect(braking.cue!.heave).toBeLessThanOrEqual(1);
  });

  it("rejects non-finite telemetry inputs cleanly without corrupting state", async () => {
    const controller = new NextLevelRacingStub({ rigId: "rig-1" });
    await controller.connect();
    await controller.resume();

    await expect(
      controller.applyTelemetry(makeTelemetry({ speedKmh: Number.NaN })),
    ).rejects.toThrow(/finite/i);
    expect(controller.getStatus().framesApplied).toBe(0);
    expect(controller.getStatus().state).toBe("active");
  });
});

describe("ContentSyncer LocalContentSyncStub", () => {
  const syncer: ContentSyncer = new LocalContentSyncStub();

  it("builds deterministic manifests across categories regardless of input order", () => {
    const time = "2026-12-30T12:00:00.000Z";
    const entries = [
      { category: "app" as const, path: "apps/python/openpit/openpit.py", sizeBytes: 120, sha256: sha256Hex("app-v1") },
      { category: "track" as const, path: "content/tracks/monza/ui.json", sizeBytes: 240, sha256: sha256Hex("track-v1") },
      { category: "csp" as const, path: "extension/config/general.ini", sizeBytes: 64, sha256: sha256Hex("csp-v1") },
      { category: "car" as const, path: "content/cars/ferrari_488_gt3/data.acd", sizeBytes: 512, sha256: sha256Hex("car-v1") },
    ];

    const m1 = syncer.buildManifest(entries, { version: "1.0.0", generatedAt: time });
    const m2 = syncer.buildManifest([...entries].reverse(), { version: "1.0.0", generatedAt: time });

    expect(m1.manifestHash).toBe(m2.manifestHash);
    expect(m1.entries.map((e) => e.category)).toEqual(["app", "car", "csp", "track"]);
  });

  it("diffs added, modified, removed, and unchanged entries and plans deterministic delta chunks", async () => {
    const unchangedHash = sha256Hex("track-same");
    const oldCarHash = sha256Hex("car-old");
    const newCarPayload = new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
    const newCarHash = sha256Hex(newCarPayload);
    const newCspPayload = new Uint8Array([42, 43, 44]);
    const newCspHash = sha256Hex(newCspPayload);

    const source = syncer.buildManifest([
      { category: "track", path: "content/tracks/monza/track.kn5", sizeBytes: 100, sha256: unchangedHash },
      { category: "car", path: "content/cars/gt3/data.acd", sizeBytes: newCarPayload.byteLength, sha256: newCarHash },
      { category: "csp", path: "extension/csp.ini", sizeBytes: newCspPayload.byteLength, sha256: newCspHash },
    ]);
    const target = syncer.buildManifest([
      { category: "track", path: "content/tracks/monza/track.kn5", sizeBytes: 100, sha256: unchangedHash },
      { category: "car", path: "content/cars/gt3/data.acd", sizeBytes: 10, sha256: oldCarHash },
      { category: "app", path: "apps/python/old_app/old.py", sizeBytes: 50, sha256: sha256Hex("old-app") },
    ]);

    const diff = syncer.diffManifests(source, target);
    expect(diff.added.map((e) => e.path)).toEqual(["extension/csp.ini"]);
    expect(diff.modified.map((e) => e.after.path)).toEqual(["content/cars/gt3/data.acd"]);
    expect(diff.modified[0]?.before.sha256).toBe(oldCarHash);
    expect(diff.modified[0]?.after.sha256).toBe(newCarHash);
    expect(diff.removed.map((e) => e.path)).toEqual(["apps/python/old_app/old.py"]);
    expect(diff.unchanged.map((e) => e.path)).toEqual(["content/tracks/monza/track.kn5"]);

    const plan = syncer.planDeltaSync(diff, { chunkSizeBytes: 4 });
    expect(plan.totalTransferBytes).toBe(13);
    expect(plan.deletePaths).toEqual(["apps/python/old_app/old.py"]);
    expect(plan.deleteTargets).toEqual([{ category: "app", path: "apps/python/old_app/old.py" }]);
    expect(plan.chunks).toHaveLength(4); // 10 bytes => 4+4+2, 3 bytes => 3

    const firstChunk = plan.chunks.find((c) => c.path === "content/cars/gt3/data.acd" && c.index === 0)!;
    const chunkBytes = newCarPayload.subarray(firstChunk.offset, firstChunk.offset + firstChunk.length);
    const res = await syncer.syncChunk(firstChunk, chunkBytes);
    expect(res.accepted).toBe(true);
    expect(res.bytesWritten).toBe(4);
    expect(res.verifiedSha256).toBe(sha256Hex(chunkBytes));

    await expect(syncer.syncChunk(firstChunk, new Uint8Array([1, 2]))).rejects.toThrow(/length/i);
    await expect(
      syncer.syncChunk({ ...firstChunk, expectedSha256: sha256Hex("wrong") }, chunkBytes),
    ).rejects.toThrow(/checksum|sha256|hash/i);
  });
});

describe("BroadcastDirector AutoDirectorStub", () => {
  it("registers presets, switches target rigs, focuses battles over leaders, and cycles presets on schedule", () => {
    const director = new AutoDirectorStub({
      cycleIntervalMs: 10_000,
      battleGapThreshold: 0.03,
      now: () => 1_000,
    });
    const iface: BroadcastDirector = director;

    iface.registerCameraPreset({ id: "tv-1", label: "Main Straight", mode: "tv_track", dwellSeconds: 10 });
    iface.registerCameraPreset({ id: "chase-1", label: "Hero Chase", mode: "chase", dwellSeconds: 5 });

    expect(iface.getDirectorState().activePresetId).toBe("tv-1");

    const manual = iface.selectActiveCamera("chase-1");
    expect(manual.activePresetId).toBe("chase-1");
    expect(manual.focusReason).toBe("manual");

    const switched = iface.switchTargetRig("rig-3", "incident");
    expect(switched.activeRigId).toBe("rig-3");
    expect(switched.focusReason).toBe("incident");

    expect(() => iface.selectActiveCamera("missing")).toThrow(/preset/i);

    // Leader alone on lap 3, but rig-2 and rig-4 are in a close battle on lap 2.
    const frames: TelemetryFrame[] = [
      makeTelemetry({ rigId: "rig-1", lapNumber: 3, normalizedSplinePos: 0.2 }),
      makeTelemetry({ rigId: "rig-2", lapNumber: 2, normalizedSplinePos: 0.52 }),
      makeTelemetry({ rigId: "rig-4", lapNumber: 2, normalizedSplinePos: 0.505 }),
    ];

    const battleState = director.tick(2_000, frames);
    expect(battleState.activeRigId).toBe("rig-2");
    expect(battleState.focusReason).toBe("battle");
    expect(battleState.battlePair).toEqual(["rig-2", "rig-4"]);

    // Preset dwell for chase-1 is 5s; advancing past last switch cycles back to tv-1.
    const cycled = director.tick(6_500, [
      makeTelemetry({ rigId: "rig-1", lapNumber: 3, normalizedSplinePos: 0.4 }),
      makeTelemetry({ rigId: "rig-2", lapNumber: 2, normalizedSplinePos: 0.99 }),
    ]);
    expect(cycled.activePresetId).toBe("tv-1");
    expect(cycled.activeRigId).toBe("rig-1");
    expect(cycled.focusReason).toBe("lead");

    // Wrap-around battle across start/finish line (0.995 vs 0.005 => 0.01 gap).
    const wrapBattle = director.tick(8_000, [
      makeTelemetry({ rigId: "rig-5", lapNumber: 1, normalizedSplinePos: 0.995 }),
      makeTelemetry({ rigId: "rig-6", lapNumber: 2, normalizedSplinePos: 0.005 }),
    ]);
    expect(wrapBattle.activeRigId).toBe("rig-6");
    expect(wrapBattle.focusReason).toBe("battle");
  });
});

describe("RecapRenderer FfmpegRecapQueueStub", () => {
  it("validates highlight windows and sponsor metadata and enforces clean job state transitions", () => {
    const renderer = new FfmpegRecapQueueStub({ maxWindowMs: 120_000, now: () => 50_000 });
    const iface: RecapRenderer = renderer;

    expect(() =>
      iface.enqueueJob({
        sessionId: "sess-1",
        rigIds: ["rig-1"],
        windowStartMs: 10_000,
        windowEndMs: 10_000,
        aspectRatio: "16:9",
      }),
    ).toThrow(/window/i);

    expect(() =>
      iface.enqueueJob({
        sessionId: "sess-1",
        rigIds: ["rig-1"],
        windowStartMs: 0,
        windowEndMs: 200_000,
        aspectRatio: "16:9",
      }),
    ).toThrow(/max|duration|window/i);

    expect(() =>
      iface.enqueueJob({
        sessionId: "sess-1",
        rigIds: ["rig-1"],
        windowStartMs: 0,
        windowEndMs: 15_000,
        aspectRatio: "9:16",
        sponsor: { name: "Acme", logoUrl: "javascript:alert(1)" },
      }),
    ).toThrow(/url/i);

    const job = iface.enqueueJob({
      sessionId: "sess-1",
      rigIds: ["rig-1", "rig-2"],
      driverPublicIds: ["drv_abc"],
      windowStartMs: 15_000,
      windowEndMs: 45_000,
      aspectRatio: "9:16",
      sponsor: {
        name: "Apex Fuel",
        logoUrl: "https://cdn.example.com/apex-fuel.png",
        ctaUrl: "https://example.com/apex",
      },
    });

    expect(job.status).toBe("queued");
    expect(job.durationMs).toBe(30_000);
    expect(iface.getJob(job.id)?.id).toBe(job.id);
    expect(iface.listJobs({ status: "queued" })).toHaveLength(1);

    // Invalid progressPct must NOT mutate job status before throwing
    expect(() => renderer.advanceJob(job.id, "rendering", { progressPct: Number.NaN })).toThrow(
      /finite/i,
    );
    expect(iface.getJob(job.id)?.status).toBe("queued");

    const rendering = renderer.advanceJob(job.id, "rendering", { progressPct: 40 });
    expect(rendering.status).toBe("rendering");
    expect(rendering.progressPct).toBe(40);

    const completed = renderer.advanceJob(job.id, "completed", {
      outputUri: "recaps/sess-1-highlight.mp4",
    });
    expect(completed.status).toBe("completed");
    expect(completed.progressPct).toBe(100);
    expect(completed.outputUri).toBe("recaps/sess-1-highlight.mp4");

    // Terminal state cannot be cancelled or re-opened.
    expect(() => iface.cancelJob(job.id, "too late")).toThrow(/transition|terminal|completed/i);
    expect(() => renderer.advanceJob(job.id, "rendering")).toThrow(/transition|terminal|completed/i);

    const second = iface.enqueueJob({
      sessionId: "sess-2",
      rigIds: ["rig-3"],
      windowStartMs: 0,
      windowEndMs: 20_000,
      aspectRatio: "16:9",
    });
    const cancelled = iface.cancelJob(second.id, "driver requested");
    expect(cancelled.status).toBe("cancelled");
    expect(cancelled.cancelReason).toBe("driver requested");
    expect(iface.listJobs({ sessionId: "sess-2" })).toHaveLength(1);
    expect(iface.getJob("missing-id")).toBeNull();
  });
});
