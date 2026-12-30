/**
 * Copyright (c) 2026 JBC Software Development LLC & OpenPit Contributors
 * SPDX-License-Identifier: MIT
 */
import { TrafficConfigSchema } from "@openpit/protocol";
import type {
  IncidentEvent,
  Lap,
  SimId,
  TelemetryFrame,
  TrafficConfig,
  TrafficRun,
  TrafficScoreEvent,
} from "@openpit/protocol";
import {
  CANONICAL_TRACKS,
  generateFallbackSpline,
  sampleTrackPoint,
} from "../catalog/tracks.js";
import { TrafficScoringEngine } from "../traffic/scoring-engine.js";
import type { CarPositionInput } from "../traffic/scoring-engine.js";

export type SimulatorMode = "race_group" | "hotlap" | "traffic";

export interface LiveVenueSimulatorOptions {
  rigCount?: number;
  sim?: SimId;
  trackSlug?: string;
  carSlug?: string;
  sessionId?: string;
  mode?: SimulatorMode;
  tickIntervalMs?: number;
  startTimestampMs?: number;
  baseEpochMs?: number;
  trafficConfig?: Partial<TrafficConfig>;
  onTelemetry?: (frame: TelemetryFrame) => void;
  onLapCompleted?: (lap: Lap) => void;
  onIncident?: (incident: IncidentEvent) => void;
  onTrafficEvent?: (event: TrafficScoreEvent) => void;
}

export interface SimulatorRigState {
  rigId: string;
  carSlug: string;
  normalizedSplinePos: number;
  speedKmh: number;
  lapNumber: number;
  currentLapMs: number;
  lastLapMs: number | null;
  bestLapMs: number | null;
  worldX: number;
  worldZ: number;
  laneOffsetMeters: number;
}

export interface SimulatorTrafficCarState {
  id: string;
  normalizedSplinePos: number;
  speedKmh: number;
  laneOffsetMeters: number;
}

export interface SimulatorStepResult {
  frames: TelemetryFrame[];
  laps: Lap[];
  incidents: IncidentEvent[];
  trafficEvents: TrafficScoreEvent[];
}

export interface LiveVenueSimulatorState {
  running: boolean;
  mode: SimulatorMode;
  sim: SimId;
  trackSlug: string;
  carSlug: string;
  sessionId: string;
  elapsedMs: number;
  tickCount: number;
  tickIntervalMs: number;
  rigs: SimulatorRigState[];
  trafficCars: SimulatorTrafficCarState[];
  trafficRuns: TrafficRun[];
}

interface InternalRigState extends SimulatorRigState {
  baseSpeedKmh: number;
  phaseOffsetRad: number;
  lapCounter: number;
  lastIncidentTimestampMs: number;
}

interface InternalTrafficCar extends SimulatorTrafficCarState {}

const DEFAULT_BASE_EPOCH_MS = Date.UTC(2026, 0, 1, 12, 0, 0);
const DEFAULT_TRACK_LENGTH_METERS = 5000;
const TRAFFIC_COUNTS_BY_DENSITY: Record<TrafficConfig["density"], number> = {
  low: 12,
  medium: 20,
  high: 28,
  extreme: 36,
};

function computePolylineLength(points: ReadonlyArray<readonly [number, number]>): number {
  let total = 0;
  for (let i = 0; i < points.length - 1; i++) {
    const a = points[i]!;
    const b = points[i + 1]!;
    total += Math.hypot(b[0] - a[0], b[1] - a[1]);
  }
  return total > 0 ? total : 1;
}

function splitSectorTimes(lapTimeMs: number, rigIndex: number): number[] {
  const safeLapMs = Math.max(3, Math.round(lapTimeMs));
  const s1Ratio = 0.31 + (rigIndex % 3) * 0.01;
  const s2Ratio = 0.36 - (rigIndex % 2) * 0.01;
  const s1 = Math.max(1, Math.round(safeLapMs * s1Ratio));
  const s2 = Math.max(1, Math.round(safeLapMs * s2Ratio));
  const s3 = Math.max(1, safeLapMs - s1 - s2);
  // Adjust s2 if rounding pushed sum past safeLapMs
  if (s1 + s2 + s3 !== safeLapMs) {
    const adjustedS2 = Math.max(1, safeLapMs - s1 - s3);
    return [s1, adjustedS2, s3];
  }
  return [s1, s2, s3];
}

/**
 * Deterministic multi-rig venue telemetry simulator for `/tv/live` demos and
 * integration tests. Uses `sampleTrackPoint` and `TrafficScoringEngine` with
 * zero randomness so `step(deltaMs)` is completely reproducible.
 */
export class LiveVenueSimulator {
  private readonly sim: SimId;
  private readonly trackSlug: string;
  private readonly carSlug: string;
  private readonly sessionId: string;
  private readonly mode: SimulatorMode;
  private readonly tickIntervalMs: number;
  private readonly startTimestampMs: number;
  private readonly baseEpochMs: number;
  private readonly trackPoints: Array<[number, number]>;
  private readonly trackLengthMeters: number;
  private readonly trackOfficial: boolean;
  private readonly meterScale: number;
  private readonly trafficConfig: TrafficConfig;
  private readonly trafficEngine = new TrafficScoringEngine();

  private readonly rigs: InternalRigState[] = [];
  private readonly trafficCars: InternalTrafficCar[] = [];
  private readonly callbacks: {
    onTelemetry?: (frame: TelemetryFrame) => void;
    onLapCompleted?: (lap: Lap) => void;
    onIncident?: (incident: IncidentEvent) => void;
    onTrafficEvent?: (event: TrafficScoreEvent) => void;
  };

  private timer: ReturnType<typeof setInterval> | null = null;
  private elapsedMs = 0;
  private tickCount = 0;

  constructor(options: LiveVenueSimulatorOptions = {}) {
    const finiteOr = (value: number | undefined, fallback: number): number =>
      typeof value === "number" && Number.isFinite(value) ? value : fallback;

    const rigCount = Math.min(8, Math.max(1, Math.trunc(finiteOr(options.rigCount, 4))));
    this.sim = options.sim ?? "ac";
    this.trackSlug = options.trackSlug ?? "monza";
    this.carSlug = options.carSlug ?? "ks_ferrari_488_gt3";
    this.sessionId = options.sessionId ?? "demo-session";
    this.mode = options.mode ?? "race_group";
    this.tickIntervalMs = Math.max(16, Math.trunc(finiteOr(options.tickIntervalMs, 100)));
    this.startTimestampMs = Math.max(0, finiteOr(options.startTimestampMs, 0));
    this.baseEpochMs = finiteOr(options.baseEpochMs, DEFAULT_BASE_EPOCH_MS);

    const canonical = CANONICAL_TRACKS.find(
      (track) => track.slug.toLowerCase() === this.trackSlug.toLowerCase(),
    );
    if (canonical) {
      this.trackPoints = canonical.points;
      this.trackLengthMeters = canonical.lengthMeters ?? DEFAULT_TRACK_LENGTH_METERS;
      this.trackOfficial = canonical.official;
    } else {
      this.trackPoints = generateFallbackSpline(this.trackSlug).points;
      this.trackLengthMeters = DEFAULT_TRACK_LENGTH_METERS;
      this.trackOfficial = false;
    }

    this.meterScale = this.trackLengthMeters / computePolylineLength(this.trackPoints);
    this.trafficConfig = TrafficConfigSchema.parse({
      enabled: this.mode === "traffic",
      lives: 3,
      nearMissDistanceMeters: 2.8,
      minSpeedKmh: 80,
      nearMissCooldownMs: 2500,
      comboDecayMs: 4000,
      density: "medium",
      ...options.trafficConfig,
    });

    this.callbacks = {
      onTelemetry: options.onTelemetry,
      onLapCompleted: options.onLapCompleted,
      onIncident: options.onIncident,
      onTrafficEvent: options.onTrafficEvent,
    };

    const startedAtIso = new Date(this.baseEpochMs).toISOString();
    for (let i = 0; i < rigCount; i++) {
      const rigId = `rig-${i + 1}`;
      const startPos =
        this.mode === "hotlap"
          ? ((i * 0.22) % 1)
          : (0.04 + i * 0.015) % 1;
      const sample = sampleTrackPoint(this.trackPoints, startPos);
      const baseSpeedKmh =
        this.mode === "traffic"
          ? 185 + i * 10
          : this.mode === "hotlap"
            ? 200 + i * 6
            : 192 + (i % 4) * 5;

      this.rigs.push({
        rigId,
        carSlug: this.carSlug,
        normalizedSplinePos: startPos,
        speedKmh: baseSpeedKmh,
        lapNumber: 0,
        currentLapMs: 0,
        lastLapMs: null,
        bestLapMs: null,
        worldX: sample.x,
        worldZ: sample.y,
        laneOffsetMeters: (i % 2 === 0 ? -1 : 1) * 1.4,
        baseSpeedKmh,
        phaseOffsetRad: i * 1.15,
        lapCounter: 0,
        lastIncidentTimestampMs: -10_000,
      });

      if (this.mode === "traffic") {
        this.trafficEngine.registerPlayer(rigId, this.sessionId, this.trafficConfig, startedAtIso);
      }
    }

    if (this.mode === "traffic") {
      const count = TRAFFIC_COUNTS_BY_DENSITY[this.trafficConfig.density];
      const lanes = [-1.8, 0.2, 2.0];
      for (let i = 0; i < count; i++) {
        // Place traffic evenly around the loop, with early cars just ahead of rig starting positions.
        const pos = (0.07 + i / count) % 1;
        this.trafficCars.push({
          id: `traffic-${i + 1}`,
          normalizedSplinePos: pos,
          speedKmh: 82 + (i % 3) * 8,
          laneOffsetMeters: lanes[i % lanes.length]!,
        });
      }
    }
  }

  start(): void {
    if (this.timer !== null) return;
    this.timer = setInterval(() => {
      this.step(this.tickIntervalMs);
    }, this.tickIntervalMs);
  }

  stop(): void {
    if (this.timer === null) return;
    clearInterval(this.timer);
    this.timer = null;
  }

  /**
   * Deterministically advance the simulation by `deltaMs` milliseconds.
   */
  step(deltaMs: number): SimulatorStepResult {
    const result: SimulatorStepResult = {
      frames: [],
      laps: [],
      incidents: [],
      trafficEvents: [],
    };

    if (!Number.isFinite(deltaMs) || deltaMs <= 0) {
      return result;
    }

    this.elapsedMs += deltaMs;
    this.tickCount += 1;
    const timestampMs = this.startTimestampMs + this.elapsedMs;
    const recordedAt = new Date(this.baseEpochMs + this.elapsedMs).toISOString();
    const positionsForTraffic: CarPositionInput[] = [];

    for (let i = 0; i < this.rigs.length; i++) {
      const rig = this.rigs[i]!;
      const cornerWave = Math.sin(rig.normalizedSplinePos * Math.PI * 6 + rig.phaseOffsetRad);
      const accelWave = Math.cos(rig.normalizedSplinePos * Math.PI * 6 + rig.phaseOffsetRad);

      const speedSwing = this.mode === "traffic" ? 18 : 34;
      rig.speedKmh = Math.max(95, rig.baseSpeedKmh + cornerWave * speedSwing);

      const distanceMeters = (rig.speedKmh / 3.6) * (deltaMs / 1000);
      const deltaPos = distanceMeters / this.trackLengthMeters;
      const rawNextPos = rig.normalizedSplinePos + deltaPos;

      if (rawNextPos >= 1) {
        let remainingPos = rawNextPos;
        let remainingMs = deltaMs;
        let currentLapAccum = rig.currentLapMs;
        let isFirstCrossing = true;

        while (remainingPos >= 1) {
          const fracToLine = (1 - rig.normalizedSplinePos) / Math.max(1e-9, deltaPos);
          const msToLine = isFirstCrossing
            ? Math.min(remainingMs, Math.max(1, Math.round(deltaMs * Math.max(0, fracToLine))))
            : Math.min(remainingMs, Math.max(1, Math.round((1 / Math.max(1e-9, deltaPos)) * deltaMs)));
          isFirstCrossing = false;

          const lapTimeMs = Math.max(3, Math.round(currentLapAccum + msToLine));
          rig.lapCounter += 1;
          rig.lapNumber = rig.lapCounter;
          rig.lastLapMs = lapTimeMs;
          if (rig.bestLapMs === null || lapTimeMs < rig.bestLapMs) {
            rig.bestLapMs = lapTimeMs;
          }

          const lap: Lap = {
            id: `lap_${this.sessionId}_${rig.rigId}_${rig.lapCounter}`,
            sessionId: this.sessionId,
            rigId: rig.rigId,
            sim: this.sim,
            trackSlug: this.trackSlug,
            carSlug: rig.carSlug,
            lapNumber: rig.lapCounter,
            lapTimeMs,
            sectorTimesMs: splitSectorTimes(lapTimeMs, i),
            isValid: true,
            verifiedContent: this.trackOfficial,
            fixedSetup: false,
            assistsUsed: [],
            version: 1,
            retracted: false,
            recordedAt,
          };

          result.laps.push(lap);
          this.callbacks.onLapCompleted?.(lap);

          remainingPos -= 1;
          remainingMs = Math.max(0, remainingMs - msToLine);
          currentLapAccum = 0;
          rig.normalizedSplinePos = 0;
        }

        rig.normalizedSplinePos = Math.min(0.999999, Math.max(0, remainingPos));
        rig.currentLapMs = remainingMs;
      } else {
        rig.normalizedSplinePos = Math.min(0.999999, Math.max(0, rawNextPos));
        rig.currentLapMs += deltaMs;
      }

      const sample = sampleTrackPoint(this.trackPoints, rig.normalizedSplinePos);
      rig.worldX = sample.x;
      rig.worldZ = sample.y;

      const normalX = -Math.sin(sample.tangentRad);
      const normalZ = Math.cos(sample.tangentRad);

      if (this.mode === "traffic") {
        // Gentle lane weave aligned near traffic lanes so overtakes regularly score near-misses.
        rig.laneOffsetMeters = Math.sin(this.elapsedMs / 3500 + rig.phaseOffsetRad) * 1.9;
        positionsForTraffic.push({
          id: rig.rigId,
          rigId: rig.rigId,
          isTraffic: false,
          x: sample.x * this.meterScale + rig.laneOffsetMeters * normalX,
          z: sample.y * this.meterScale + rig.laneOffsetMeters * normalZ,
          speedKmh: rig.speedKmh,
        });
      }

      const gear = Math.min(6, Math.max(1, Math.floor(rig.speedKmh / 42) + 1));
      const rpm = Math.round(4200 + ((rig.speedKmh % 42) / 42) * 3800);
      const throttle = accelWave >= 0 ? Math.min(1, Math.max(0.2, 0.65 + accelWave * 0.35)) : 0;
      const brake = accelWave < 0 ? Math.min(1, Math.max(0.1, -accelWave * 0.85)) : 0;
      const steer = Math.max(-1, Math.min(1, Math.sin(sample.tangentRad) * 0.6));
      const sectorIndex = Math.min(2, Math.floor(rig.normalizedSplinePos * 3));

      const frame: TelemetryFrame = {
        rigId: rig.rigId,
        sim: this.sim,
        timestampMs,
        trackSlug: this.trackSlug,
        carSlug: rig.carSlug,
        speedKmh: Number(rig.speedKmh.toFixed(1)),
        rpm,
        gear,
        throttle: Number(throttle.toFixed(3)),
        brake: Number(brake.toFixed(3)),
        steer: Number(steer.toFixed(3)),
        lapNumber: rig.lapNumber,
        currentLapMs: Math.round(rig.currentLapMs),
        lastLapMs: rig.lastLapMs,
        bestLapMs: rig.bestLapMs,
        sectorIndex,
        normalizedSplinePos: rig.normalizedSplinePos,
        worldX: Number(rig.worldX.toFixed(2)),
        worldZ: Number(rig.worldZ.toFixed(2)),
        isValidLap: true,
        inPit: false,
        flags: [],
      };

      result.frames.push(frame);
      this.callbacks.onTelemetry?.(frame);
    }

    if (this.mode === "traffic") {
      for (const traffic of this.trafficCars) {
        const distMeters = (traffic.speedKmh / 3.6) * (deltaMs / 1000);
        traffic.normalizedSplinePos =
          (((traffic.normalizedSplinePos + distMeters / this.trackLengthMeters) % 1) + 1) % 1;
        const sample = sampleTrackPoint(this.trackPoints, traffic.normalizedSplinePos);
        const normalX = -Math.sin(sample.tangentRad);
        const normalZ = Math.cos(sample.tangentRad);

        positionsForTraffic.push({
          id: traffic.id,
          isTraffic: true,
          x: sample.x * this.meterScale + traffic.laneOffsetMeters * normalX,
          z: sample.y * this.meterScale + traffic.laneOffsetMeters * normalZ,
          speedKmh: traffic.speedKmh,
        });
      }

      const trafficOnly = positionsForTraffic.filter((p) => p.isTraffic);
      const rigPosById = new Map<string, CarPositionInput>();
      for (const pos of positionsForTraffic) {
        if (!pos.isTraffic && pos.rigId) {
          rigPosById.set(pos.rigId, pos);
        }
      }

      // Detect collisions before near-miss evaluation so a collision tick never
      // awards a near_miss for the traffic car the rig just hit.
      const collidedTrafficByRig = new Map<string, Set<string>>();
      for (const rig of this.rigs) {
        if (this.trafficEngine.getSnapshot(rig.rigId)?.endedByZeroLives) {
          continue;
        }
        const rigPos = rigPosById.get(rig.rigId);
        if (!rigPos) continue;

        let collidedSet: Set<string> | undefined;
        let incidentEmittedThisTick = false;

        for (const traffic of trafficOnly) {
          const dist = Math.hypot(rigPos.x - traffic.x, rigPos.z - traffic.z);
          if (dist < 0.75) {
            if (!collidedSet) {
              collidedSet = new Set<string>();
              collidedTrafficByRig.set(rig.rigId, collidedSet);
            }
            collidedSet.add(traffic.id);

            if (!incidentEmittedThisTick && timestampMs - rig.lastIncidentTimestampMs >= 5000) {
              incidentEmittedThisTick = true;
              rig.lastIncidentTimestampMs = timestampMs;
              const impactSpeed = Math.max(20, Math.abs(rig.speedKmh - traffic.speedKmh));
              const incident: IncidentEvent = {
                id: `inc_${this.sessionId}_${rig.rigId}_${this.tickCount}`,
                sessionId: this.sessionId,
                rigId: rig.rigId,
                sim: this.sim,
                type: "collision",
                severity: impactSpeed >= 75 ? "major" : "minor",
                speedKmh: Number(impactSpeed.toFixed(1)),
                message: `Contact with ${traffic.id}`,
                timestampMs,
              };
              result.incidents.push(incident);
              this.callbacks.onIncident?.(incident);

              const crashEvents = this.trafficEngine.processCollision(
                rig.rigId,
                impactSpeed,
                timestampMs,
                recordedAt,
              );
              for (const ev of crashEvents) {
                result.trafficEvents.push(ev);
                this.callbacks.onTrafficEvent?.(ev);
              }
            }
          }
        }
      }

      const trafficEvents: TrafficScoreEvent[] = [];
      if (collidedTrafficByRig.size === 0) {
        trafficEvents.push(
          ...this.trafficEngine.processCarPositions(positionsForTraffic, timestampMs),
        );
      } else {
        for (const rig of this.rigs) {
          if (this.trafficEngine.getSnapshot(rig.rigId)?.endedByZeroLives) {
            continue;
          }
          const rigPos = rigPosById.get(rig.rigId);
          if (!rigPos) continue;
          const excluded = collidedTrafficByRig.get(rig.rigId);
          const candidateTraffic = excluded
            ? trafficOnly.filter((traffic) => !excluded.has(traffic.id))
            : trafficOnly;
          trafficEvents.push(
            ...this.trafficEngine.processCarPositions([rigPos, ...candidateTraffic], timestampMs),
          );
        }
      }

      for (const event of trafficEvents) {
        result.trafficEvents.push(event);
        this.callbacks.onTrafficEvent?.(event);
      }
    }

    return result;
  }

  getState(): LiveVenueSimulatorState {
    const trafficRuns: TrafficRun[] = [];
    if (this.mode === "traffic") {
      for (const rig of this.rigs) {
        const snap = this.trafficEngine.getSnapshot(rig.rigId);
        if (snap) trafficRuns.push(snap);
      }
    }

    return {
      running: this.timer !== null,
      mode: this.mode,
      sim: this.sim,
      trackSlug: this.trackSlug,
      carSlug: this.carSlug,
      sessionId: this.sessionId,
      elapsedMs: this.elapsedMs,
      tickCount: this.tickCount,
      tickIntervalMs: this.tickIntervalMs,
      rigs: this.rigs.map((rig) => ({
        rigId: rig.rigId,
        carSlug: rig.carSlug,
        normalizedSplinePos: rig.normalizedSplinePos,
        speedKmh: rig.speedKmh,
        lapNumber: rig.lapNumber,
        currentLapMs: rig.currentLapMs,
        lastLapMs: rig.lastLapMs,
        bestLapMs: rig.bestLapMs,
        worldX: rig.worldX,
        worldZ: rig.worldZ,
        laneOffsetMeters: rig.laneOffsetMeters,
      })),
      trafficCars: this.trafficCars.map((car) => ({ ...car })),
      trafficRuns,
    };
  }
}
