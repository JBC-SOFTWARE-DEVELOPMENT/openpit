/**
 * Copyright (c) 2026 JBC Software Development LLC & OpenPit Contributors
 * SPDX-License-Identifier: MIT
 */
import { describe, expect, it } from "vitest";
import {
  CarInfoSchema,
  SIM_IDS,
  SimCapabilitiesSchema,
  TrackInfoSchema,
} from "@openpit/protocol";
import {
  CANONICAL_CARS,
  CANONICAL_TRACKS,
  SimAdapterRegistry,
  generateFallbackSpline,
  getCarsForSim,
  sampleTrackPoint,
} from "../src/index.js";

const REQUIRED_TRACK_SLUGS = [
  "monza",
  "spa",
  "nordschleife",
  "shutoko",
  "interlagos",
  "suzuka",
] as const;

describe("SimAdapterRegistry", () => {
  it("registers all 7 simulators by default with valid protocol capabilities", () => {
    const registry = new SimAdapterRegistry();
    const list = registry.list();

    expect(list.map((adapter) => adapter.id)).toEqual([...SIM_IDS]);

    for (const simId of SIM_IDS) {
      const adapter = registry.get(simId);
      expect(adapter.id).toBe(simId);
      expect(adapter.displayName.length).toBeGreaterThan(0);
      expect(SimCapabilitiesSchema.safeParse(adapter.capabilities).success).toBe(true);
      expect(adapter.capabilities.tier).toBe(adapter.tier);
    }

    const caps = registry.listCapabilities();
    expect(Object.keys(caps).sort()).toEqual([...SIM_IDS].sort());
    expect(caps.ac.tier).toBe("full");
    expect(caps.iracing.offlineCapable).toBe(false);
    expect(caps["ac-evo"].experimentalShm).toBe(true);
  });

  it("throws on unknown simulator id", () => {
    const registry = new SimAdapterRegistry();
    expect(() => registry.get("nonexistent" as never)).toThrow(/unknown sim/i);
  });

  it("finds canonical tracks by slug (case-insensitive) and samples unknown tracks via fallback", () => {
    const registry = new SimAdapterRegistry();
    expect(registry.findTrack("Monza")?.slug).toBe("monza");
    expect(registry.findTrack("does-not-exist")).toBeUndefined();

    const monzaStart = registry.sampleTrackPoint("monza", 0);
    const monzaEnd = registry.sampleTrackPoint("monza", 1);
    expect(monzaStart.x).toBeCloseTo(monzaEnd.x, 3);
    expect(monzaStart.y).toBeCloseTo(monzaEnd.y, 3);
    expect(Number.isFinite(monzaStart.tangentRad)).toBe(true);

    const customA = registry.sampleTrackPoint("my_custom_touge", 0.35);
    const customB = registry.sampleTrackPoint("my_custom_touge", 0.35);
    expect(customA).toEqual(customB);
    expect(customA.x).toBeGreaterThanOrEqual(0);
    expect(customA.x).toBeLessThanOrEqual(1000);
    expect(customA.y).toBeGreaterThanOrEqual(0);
    expect(customA.y).toBeLessThanOrEqual(600);
    expect(Number.isFinite(customA.tangentRad)).toBe(true);
  });

  it("caps fallbackCache at 256 LRU entries and skips caching slugs longer than 128 chars", () => {
    const registry = new SimAdapterRegistry();
    const internalCache = (registry as unknown as { fallbackCache: Map<string, unknown> })
      .fallbackCache;

    for (let i = 0; i < 300; i++) {
      registry.sampleTrackPoint(`custom-track-${i}`, 0.25);
    }
    expect(internalCache.size).toBe(256);
    expect(internalCache.has("custom-track-0")).toBe(false);
    expect(internalCache.has("custom-track-299")).toBe(true);

    // Touch oldest retained entry so it moves to MRU before inserting one more.
    registry.sampleTrackPoint("custom-track-44", 0.5);
    registry.sampleTrackPoint("custom-track-300", 0.5);
    expect(internalCache.size).toBe(256);
    expect(internalCache.has("custom-track-44")).toBe(true);
    expect(internalCache.has("custom-track-45")).toBe(false);

    const longSlug = "x".repeat(129);
    const sample = registry.sampleTrackPoint(longSlug, 0.4);
    expect(Number.isFinite(sample.x)).toBe(true);
    expect(internalCache.has(longSlug)).toBe(false);
    expect(internalCache.size).toBe(256);
  });

  it("clones spline arrays returned by getTracksForSim so mutations do not affect canonical tracks", () => {
    const acAdapter = new SimAdapterRegistry().get("ac");
    const tracks = acAdapter.getDefaultTracks();
    const monza = tracks.find((t) => t.slug === "monza")!;
    const originalX = CANONICAL_TRACKS.find((t) => t.slug === "monza")!.spline![0]!.x;

    monza.spline![0]!.x = -999;
    expect(CANONICAL_TRACKS.find((t) => t.slug === "monza")!.spline![0]!.x).toBe(originalX);
  });
});

describe("Canonical track catalog & splines", () => {
  it("contains all 6 required tracks with valid schemas, closed loops, and viewBox bounds", () => {
    const slugs = CANONICAL_TRACKS.map((t) => t.slug);
    for (const required of REQUIRED_TRACK_SLUGS) {
      expect(slugs).toContain(required);
    }

    for (const track of CANONICAL_TRACKS) {
      const parsed = TrackInfoSchema.safeParse(track);
      expect(parsed.success, `Track ${track.slug} failed TrackInfoSchema`).toBe(true);

      expect(track.points.length).toBeGreaterThanOrEqual(12);
      const first = track.points[0]!;
      const last = track.points[track.points.length - 1]!;
      expect(last[0]).toBeCloseTo(first[0], 3);
      expect(last[1]).toBeCloseTo(first[1], 3);

      expect(track.svgPath?.startsWith("M ")).toBe(true);
      expect(track.svgPath?.endsWith("Z")).toBe(true);

      for (const [x, y] of track.points) {
        expect(x).toBeGreaterThanOrEqual(0);
        expect(x).toBeLessThanOrEqual(1000);
        expect(y).toBeGreaterThanOrEqual(0);
        expect(y).toBeLessThanOrEqual(600);
      }

      expect(track.spline?.length).toBe(track.points.length);
    }
  });

  it("marks Shutoko Revival Project as unofficial community traffic content", () => {
    const shutoko = CANONICAL_TRACKS.find((t) => t.slug === "shutoko");
    expect(shutoko).toBeDefined();
    expect(shutoko?.official).toBe(false);
  });

  it("samples points continuously along normalized arc length and wraps cleanly", () => {
    const spa = CANONICAL_TRACKS.find((t) => t.slug === "spa")!;
    const p0 = sampleTrackPoint(spa, 0);
    const pNeg = sampleTrackPoint(spa, -1);
    const pOne = sampleTrackPoint(spa, 1);
    const pMid = sampleTrackPoint(spa, 0.5);
    const pWrap = sampleTrackPoint(spa, 1.5);

    expect(pNeg.x).toBeCloseTo(p0.x, 3);
    expect(pNeg.y).toBeCloseTo(p0.y, 3);
    expect(pOne.x).toBeCloseTo(p0.x, 3);
    expect(pOne.y).toBeCloseTo(p0.y, 3);
    expect(pWrap.x).toBeCloseTo(pMid.x, 3);
    expect(pWrap.y).toBeCloseTo(pMid.y, 3);
    expect(Number.isFinite(pMid.tangentRad)).toBe(true);

    // Distinct positions along the track should yield distinct coordinates.
    const distance = Math.hypot(pMid.x - p0.x, pMid.y - p0.y);
    expect(distance).toBeGreaterThan(50);
  });

  it("generates deterministic, closed, bounded fallback splines for arbitrary tracks", () => {
    const a1 = generateFallbackSpline("modded-ebisu-minami");
    const a2 = generateFallbackSpline("modded-ebisu-minami");
    const b = generateFallbackSpline("modded-tsukuba-tc2000");

    expect(a1).toEqual(a2);
    expect(a1.points).not.toEqual(b.points);

    const first = a1.points[0]!;
    const last = a1.points[a1.points.length - 1]!;
    expect(last[0]).toBeCloseTo(first[0], 3);
    expect(last[1]).toBeCloseTo(first[1], 3);
    expect(a1.svgPath.startsWith("M ")).toBe(true);
    expect(a1.svgPath.endsWith("Z")).toBe(true);

    for (const [x, y] of a1.points) {
      expect(x).toBeGreaterThanOrEqual(0);
      expect(x).toBeLessThanOrEqual(1000);
      expect(y).toBeGreaterThanOrEqual(0);
      expect(y).toBeLessThanOrEqual(600);
    }
  });
});

describe("Canonical car catalog", () => {
  it("validates every canonical car and provides cars for every simulator", () => {
    expect(CANONICAL_CARS.length).toBeGreaterThan(0);
    for (const car of CANONICAL_CARS) {
      expect(CarInfoSchema.safeParse(car).success, `Car ${car.sim}:${car.slug} invalid`).toBe(true);
    }

    for (const simId of SIM_IDS) {
      const cars = getCarsForSim(simId);
      expect(cars.length, `Expected cars for ${simId}`).toBeGreaterThan(0);
      expect(cars.every((c) => c.sim === simId)).toBe(true);
    }

    const classes = new Set(CANONICAL_CARS.map((c) => c.carClass));
    expect(classes.has("GT3")).toBe(true);
    expect(classes.has("Formula")).toBe(true);
    expect(classes.has("Street")).toBe(true);
    expect(classes.has("LMP/Hypercar")).toBe(true);
  });
});
