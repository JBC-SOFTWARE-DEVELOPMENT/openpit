/**
 * Copyright (c) 2026 JBC Software Development LLC & OpenPit Contributors
 * SPDX-License-Identifier: MIT
 */
import { describe, expect, it } from "vitest";
import {
  TrafficConfigSchema,
  TrafficRunSchema,
  TrafficScoreEventSchema,
} from "@openpit/protocol";
import { TrafficScoringEngine } from "../src/index.js";

function makeConfig(overrides: Partial<Parameters<typeof TrafficConfigSchema.parse>[0]> = {}) {
  return TrafficConfigSchema.parse({
    enabled: true,
    lives: 3,
    nearMissDistanceMeters: 2.8,
    minSpeedKmh: 80,
    nearMissCooldownMs: 2500,
    comboDecayMs: 4000,
    density: "medium",
    ...overrides,
  });
}

describe("TrafficScoringEngine", () => {
  it("awards near-miss points with speed multiplier and incrementing combo", () => {
    const engine = new TrafficScoringEngine();
    engine.registerPlayer("rig-1", "sess-1", makeConfig());

    // Below min speed -> ignored
    const slow = engine.processCarPositions(
      [
        { id: "p1", rigId: "rig-1", isTraffic: false, x: 0, z: 0, speedKmh: 79 },
        { id: "t1", isTraffic: true, x: 2.0, z: 0, speedKmh: 60 },
      ],
      1000,
    );
    expect(slow).toEqual([]);

    // Outside distance threshold (>= 2.8m) -> ignored
    const far = engine.processCarPositions(
      [
        { id: "p1", rigId: "rig-1", isTraffic: false, x: 0, z: 0, speedKmh: 150 },
        { id: "t1", isTraffic: true, x: 2.8, z: 0, speedKmh: 60 },
      ],
      1100,
    );
    expect(far).toEqual([]);

    // Valid near-miss at 100 km/h (combo 1)
    const ev1 = engine.processCarPositions(
      [
        { id: "p1", rigId: "rig-1", isTraffic: false, x: 0, z: 0, speedKmh: 100 },
        { id: "t1", isTraffic: true, x: 2.0, z: 0, speedKmh: 60 },
      ],
      2000,
    );
    expect(ev1).toHaveLength(1);
    expect(TrafficScoreEventSchema.safeParse(ev1[0]).success).toBe(true);
    expect(ev1[0]).toMatchObject({
      sessionId: "sess-1",
      rigId: "rig-1",
      type: "near_miss",
      combo: 1,
      livesRemaining: 3,
      speedKmh: 100,
    });
    expect(ev1[0]!.distanceMeters).toBeCloseTo(2.0, 2);
    expect(ev1[0]!.pointsDelta).toBe(100);

    // Second near-miss against a different car at 200 km/h (speedMult = 2.0, combo = 2)
    const ev2 = engine.processCarPositions(
      [
        { id: "p1", rigId: "rig-1", isTraffic: false, x: 50, z: 0, speedKmh: 200 },
        { id: "t2", isTraffic: true, x: 51.5, z: 0, speedKmh: 80 },
      ],
      3000,
    );
    expect(ev2).toHaveLength(1);
    expect(ev2[0]?.type).toBe("near_miss");
    expect(ev2[0]?.combo).toBe(2);
    expect(ev2[0]?.pointsDelta).toBe(400);
    expect(ev2[0]?.totalScore).toBe(500);

    const snapshot = engine.getSnapshot("rig-1");
    expect(TrafficRunSchema.safeParse(snapshot).success).toBe(true);
    expect(snapshot).toMatchObject({
      sessionId: "sess-1",
      rigId: "rig-1",
      score: 500,
      maxCombo: 2,
      nearMissCount: 2,
      crashCount: 0,
      livesInitial: 3,
      livesRemaining: 3,
      topSpeedKmh: 200,
      endedByZeroLives: false,
    });
  });

  it("enforces per-target near-miss cooldown and combo decay", () => {
    const engine = new TrafficScoringEngine();
    engine.registerPlayer("rig-1", "sess-1", makeConfig({ nearMissCooldownMs: 2500, comboDecayMs: 4000 }));

    const first = engine.processCarPositions(
      [
        { id: "p1", rigId: "rig-1", isTraffic: false, x: 0, z: 0, speedKmh: 120 },
        { id: "t1", isTraffic: true, x: 1.5, z: 0, speedKmh: 70 },
      ],
      1000,
    );
    expect(first).toHaveLength(1);

    // Same target within 2500ms cooldown -> ignored
    const cooledDown = engine.processCarPositions(
      [
        { id: "p1", rigId: "rig-1", isTraffic: false, x: 0, z: 0, speedKmh: 120 },
        { id: "t1", isTraffic: true, x: 1.5, z: 0, speedKmh: 70 },
      ],
      3499,
    );
    expect(cooledDown).toEqual([]);

    // Same target at 2500ms boundary -> allowed
    const retriggered = engine.processCarPositions(
      [
        { id: "p1", rigId: "rig-1", isTraffic: false, x: 0, z: 0, speedKmh: 120 },
        { id: "t1", isTraffic: true, x: 1.5, z: 0, speedKmh: 70 },
      ],
      3500,
    );
    expect(retriggered).toHaveLength(1);
    expect(retriggered[0]?.combo).toBe(2);

    // Still within 4000ms combo decay -> no reset
    const noDecay = engine.processCarPositions(
      [{ id: "p1", rigId: "rig-1", isTraffic: false, x: 100, z: 0, speedKmh: 120 }],
      7500,
    );
    expect(noDecay).toEqual([]);

    // Past 4000ms combo decay -> resets combo to 0 and emits combo_reset
    const decayed = engine.processCarPositions(
      [
        { id: "p1", rigId: "rig-1", isTraffic: false, x: 100, z: 0, speedKmh: 120 },
        { id: "t9", isTraffic: true, x: 101.5, z: 0, speedKmh: 70 },
      ],
      7501,
    );
    expect(decayed).toHaveLength(2);
    expect(decayed[0]).toMatchObject({ type: "combo_reset", combo: 0, pointsDelta: 0 });
    expect(decayed[1]).toMatchObject({ type: "near_miss", combo: 1 });
  });

  it("debounces collisions within 1200ms, resets combo, and terminates at zero lives", () => {
    const engine = new TrafficScoringEngine();
    engine.registerPlayer("rig-1", "sess-1", makeConfig({ lives: 2 }));

    // Build a combo first
    engine.processCarPositions(
      [
        { id: "p1", rigId: "rig-1", isTraffic: false, x: 0, z: 0, speedKmh: 140 },
        { id: "t1", isTraffic: true, x: 1.5, z: 0, speedKmh: 60 },
      ],
      1000,
    );

    // First collision deducts 1 life and resets combo
    const hit1 = engine.processCollision("rig-1", 65, 2000);
    expect(hit1).toHaveLength(1);
    expect(TrafficScoreEventSchema.safeParse(hit1[0]).success).toBe(true);
    expect(hit1[0]).toMatchObject({
      type: "crash",
      pointsDelta: 0,
      combo: 0,
      livesRemaining: 1,
      speedKmh: 65,
    });

    // Scrape within 1200ms -> debounced
    expect(engine.processCollision("rig-1", 55, 2500)).toEqual([]);
    expect(engine.processCollision("rig-1", 55, 3199)).toEqual([]);

    // Second collision at +1200ms exhausts final life
    const hit2 = engine.processCollision("rig-1", 80, 3200);
    expect(hit2).toHaveLength(2);
    expect(hit2[0]).toMatchObject({ type: "crash", livesRemaining: 0 });
    expect(hit2[1]).toMatchObject({ type: "lives_exhausted", livesRemaining: 0 });
    expect(TrafficScoreEventSchema.safeParse(hit2[1]).success).toBe(true);

    // Further scoring and collisions are ignored once ended
    expect(
      engine.processCarPositions(
        [
          { id: "p1", rigId: "rig-1", isTraffic: false, x: 0, z: 0, speedKmh: 200 },
          { id: "t2", isTraffic: true, x: 1.0, z: 0, speedKmh: 60 },
        ],
        10000,
      ),
    ).toEqual([]);
    expect(engine.processCollision("rig-1", 100, 10000)).toEqual([]);

    const snapshot = engine.getSnapshot("rig-1");
    expect(TrafficRunSchema.safeParse(snapshot).success).toBe(true);
    expect(snapshot).toMatchObject({
      crashCount: 2,
      livesInitial: 2,
      livesRemaining: 0,
      endedByZeroLives: true,
    });
    expect(snapshot?.endedAt).toBeTruthy();
  });

  it("tracks multiple players independently and returns undefined for unregistered rigs", () => {
    const engine = new TrafficScoringEngine();
    expect(engine.getSnapshot("unknown")).toBeUndefined();

    engine.registerPlayer("rig-a", "sess-a", makeConfig({ lives: 5 }));
    engine.registerPlayer("rig-b", "sess-b", makeConfig({ lives: 1 }));

    engine.processCollision("rig-b", 90, 500);
    expect(engine.getSnapshot("rig-a")?.livesRemaining).toBe(5);
    expect(engine.getSnapshot("rig-b")?.livesRemaining).toBe(0);
    expect(engine.getSnapshot("rig-b")?.endedByZeroLives).toBe(true);
  });
});
