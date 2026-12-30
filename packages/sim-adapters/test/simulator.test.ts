/**
 * Copyright (c) 2026 JBC Software Development LLC & OpenPit Contributors
 * SPDX-License-Identifier: MIT
 */
import { describe, expect, it, vi } from "vitest";
import {
  IncidentEventSchema,
  LapSchema,
  TelemetryFrameSchema,
  TrafficRunSchema,
  TrafficScoreEventSchema,
} from "@openpit/protocol";
import type { IncidentEvent, Lap, TelemetryFrame, TrafficScoreEvent } from "@openpit/protocol";
import { LiveVenueSimulator } from "../src/index.js";

describe("LiveVenueSimulator", () => {
  it("steps deterministically in race_group mode, emits valid telemetry in [0..1], and completes full laps", () => {
    const frames: TelemetryFrame[] = [];
    const laps: Lap[] = [];
    const incidents: IncidentEvent[] = [];

    const sim = new LiveVenueSimulator({
      rigCount: 4,
      trackSlug: "monza",
      mode: "race_group",
      tickIntervalMs: 100,
      onTelemetry: (frame) => frames.push(frame),
      onLapCompleted: (lap) => laps.push(lap),
      onIncident: (incident) => incidents.push(incident),
    });

    // Step 150 seconds in 1-second deterministic increments (zero timers!)
    for (let i = 0; i < 150; i++) {
      sim.step(1000);
    }

    expect(frames.length).toBe(150 * 4);
    for (const frame of frames) {
      expect(TelemetryFrameSchema.safeParse(frame).success).toBe(true);
      expect(frame.normalizedSplinePos).toBeGreaterThanOrEqual(0);
      expect(frame.normalizedSplinePos).toBeLessThanOrEqual(1);
      expect(frame.trackSlug).toBe("monza");
      expect(frame.worldX).toBeGreaterThanOrEqual(0);
      expect(frame.worldX).toBeLessThanOrEqual(1000);
      expect(frame.worldZ).toBeGreaterThanOrEqual(0);
      expect(frame.worldZ).toBeLessThanOrEqual(600);
    }

    expect(laps.length).toBeGreaterThanOrEqual(4);
    for (const lap of laps) {
      expect(LapSchema.safeParse(lap).success).toBe(true);
      expect(lap.lapNumber).toBeGreaterThanOrEqual(1);
      expect(lap.lapTimeMs).toBeGreaterThan(0);
      expect(lap.sectorTimesMs.length).toBe(3);
      const sum = lap.sectorTimesMs.reduce((acc, s) => acc + s, 0);
      expect(sum).toBe(lap.lapTimeMs);
    }

    for (const incident of incidents) {
      expect(IncidentEventSchema.safeParse(incident).success).toBe(true);
    }

    const state = sim.getState();
    expect(state.running).toBe(false);
    expect(state.rigs).toHaveLength(4);
    expect(state.elapsedMs).toBe(150_000);
    expect(state.tickCount).toBe(150);
  });

  it("produces identical output across separate deterministic runs", () => {
    const run = () => {
      const frames: TelemetryFrame[] = [];
      const sim = new LiveVenueSimulator({
        rigCount: 6,
        trackSlug: "spa",
        mode: "hotlap",
        onTelemetry: (f) => frames.push(f),
      });
      for (let i = 0; i < 20; i++) {
        sim.step(250);
      }
      return frames;
    };

    expect(run()).toEqual(run());
  });

  it("simulates traffic cars and emits valid TrafficScoreEvent near-misses in traffic mode", () => {
    const trafficEvents: TrafficScoreEvent[] = [];
    const frames: TelemetryFrame[] = [];

    const sim = new LiveVenueSimulator({
      rigCount: 4,
      trackSlug: "shutoko",
      mode: "traffic",
      tickIntervalMs: 100,
      onTelemetry: (frame) => frames.push(frame),
      onTrafficEvent: (event) => trafficEvents.push(event),
    });

    // Advance 60s at 10 Hz deterministically
    for (let i = 0; i < 600; i++) {
      sim.step(100);
    }

    expect(frames.length).toBe(600 * 4);
    expect(trafficEvents.length).toBeGreaterThan(0);

    const nearMisses = trafficEvents.filter((e) => e.type === "near_miss");
    expect(nearMisses.length).toBeGreaterThan(0);

    for (const event of trafficEvents) {
      expect(TrafficScoreEventSchema.safeParse(event).success).toBe(true);
    }

    const state = sim.getState();
    expect(state.trafficCars.length).toBeGreaterThan(0);
    expect(state.trafficRuns).toHaveLength(4);
    for (const run of state.trafficRuns) {
      expect(TrafficRunSchema.safeParse(run).success).toBe(true);
    }
    expect(state.trafficRuns.some((r) => r.score > 0)).toBe(true);
  });

  it("never awards a near_miss for a collided traffic car on the collision tick and stops incidents after lives_exhausted", () => {
    const sim = new LiveVenueSimulator({
      rigCount: 8,
      trackSlug: "monza",
      mode: "traffic",
      tickIntervalMs: 100,
      trafficConfig: {
        lives: 1,
        density: "extreme",
        nearMissDistanceMeters: 2.8,
        nearMissCooldownMs: 1500,
      },
    });

    const exhaustedRigs = new Set<string>();
    let observedCollision = false;
    let incidentsAfterExhausted = 0;
    let eventsAfterExhausted = 0;

    // Fine 50ms steps over 180s guarantees multiple deterministic car-to-car contacts.
    for (let i = 0; i < 3600; i++) {
      const res = sim.step(50);

      for (const incident of res.incidents) {
        if (exhaustedRigs.has(incident.rigId)) {
          incidentsAfterExhausted += 1;
        }
        if (incident.type === "collision") {
          observedCollision = true;
          const sameTickNearMissesAtCollisionDist = res.trafficEvents.filter(
            (ev) =>
              ev.rigId === incident.rigId &&
              ev.type === "near_miss" &&
              (ev.distanceMeters ?? Infinity) < 0.75,
          );
          expect(sameTickNearMissesAtCollisionDist).toEqual([]);
        }
      }

      for (const ev of res.trafficEvents) {
        if (exhaustedRigs.has(ev.rigId)) {
          eventsAfterExhausted += 1;
        }
        if (ev.type === "lives_exhausted") {
          exhaustedRigs.add(ev.rigId);
        }
      }
    }

    expect(observedCollision).toBe(true);
    expect(exhaustedRigs.size).toBeGreaterThan(0);
    expect(incidentsAfterExhausted).toBe(0);
    expect(eventsAfterExhausted).toBe(0);
  });

  it("guards non-finite constructor numeric options with safe defaults", () => {
    const sim = new LiveVenueSimulator({
      rigCount: Number.NaN,
      tickIntervalMs: Number.POSITIVE_INFINITY,
      startTimestampMs: Number.NEGATIVE_INFINITY,
      baseEpochMs: Number.NaN,
      trackSlug: "monza",
      mode: "race_group",
    });

    const state = sim.getState();
    expect(state.rigs).toHaveLength(4);
    expect(state.tickIntervalMs).toBe(100);

    const res = sim.step(100);
    expect(res.frames).toHaveLength(4);
    expect(res.frames[0]?.timestampMs).toBe(100);
    expect(TelemetryFrameSchema.safeParse(res.frames[0]).success).toBe(true);
  });

  it("fires scheduled intervals on start() and silences them cleanly on stop()", () => {
    vi.useFakeTimers();
    try {
      const frames: TelemetryFrame[] = [];
      const sim = new LiveVenueSimulator({
        rigCount: 4,
        trackSlug: "custom_touge_2026",
        mode: "hotlap",
        tickIntervalMs: 100,
        onTelemetry: (frame) => frames.push(frame),
      });

      sim.start();
      expect(sim.getState().running).toBe(true);
      // Calling start twice is idempotent
      sim.start();
      expect(sim.getState().running).toBe(true);

      vi.advanceTimersByTime(300);
      expect(sim.getState().tickCount).toBe(3);
      expect(frames).toHaveLength(12);
      expect(frames[0]?.trackSlug).toBe("custom_touge_2026");
      expect(TelemetryFrameSchema.safeParse(frames[0]).success).toBe(true);

      sim.stop();
      expect(sim.getState().running).toBe(false);
      // Calling stop twice is idempotent
      sim.stop();
      expect(sim.getState().running).toBe(false);

      vi.advanceTimersByTime(500);
      expect(sim.getState().tickCount).toBe(3);
      expect(frames).toHaveLength(12);
    } finally {
      vi.useRealTimers();
    }
  });
});
