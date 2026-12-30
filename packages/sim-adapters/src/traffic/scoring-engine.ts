/**
 * Copyright (c) 2026 JBC Software Development LLC & OpenPit Contributors
 * SPDX-License-Identifier: MIT
 */
import { TrafficConfigSchema } from "@openpit/protocol";
import type { TrafficConfig, TrafficRun, TrafficScoreEvent } from "@openpit/protocol";

const DEFAULT_BASE_POINTS = 100;
const DEFAULT_COLLISION_DEBOUNCE_MS = 1200;

export interface CarPositionInput {
  id: string;
  rigId?: string;
  isTraffic: boolean;
  x: number;
  z: number;
  speedKmh: number;
}

export interface TrafficScoringEngineOptions {
  basePoints?: number;
  collisionDebounceMs?: number;
}

interface PlayerTrafficState {
  id: string;
  rigId: string;
  sessionId: string;
  config: TrafficConfig;
  score: number;
  combo: number;
  maxCombo: number;
  nearMissCount: number;
  crashCount: number;
  livesInitial: number;
  livesRemaining: number;
  lastNearMissByTarget: Map<string, number>;
  lastComboTimestampMs: number | null;
  lastCollisionTimestampMs: number | null;
  lastPositionTimestampMs: number | null;
  topSpeedKmh: number;
  distanceKm: number;
  ended: boolean;
  startedAt: string;
  endedAt: string | null;
}

/**
 * Pure scoring engine for traffic cut-up / near-miss sessions with lives.
 * Validates config values via `@openpit/protocol`'s `TrafficConfigSchema` and
 * emits `TrafficScoreEvent` records suitable for streaming to `/tv/live`.
 */
export class TrafficScoringEngine {
  private readonly players = new Map<string, PlayerTrafficState>();
  private readonly basePoints: number;
  private readonly collisionDebounceMs: number;

  constructor(options: TrafficScoringEngineOptions = {}) {
    this.basePoints =
      typeof options.basePoints === "number" && Number.isFinite(options.basePoints) && options.basePoints > 0
        ? options.basePoints
        : DEFAULT_BASE_POINTS;
    this.collisionDebounceMs =
      typeof options.collisionDebounceMs === "number" &&
      Number.isFinite(options.collisionDebounceMs) &&
      options.collisionDebounceMs >= 0
        ? options.collisionDebounceMs
        : DEFAULT_COLLISION_DEBOUNCE_MS;
  }

  /**
   * Register (or reset) a player rig for a traffic scoring session.
   */
  registerPlayer(
    rigId: string,
    sessionId: string,
    config: TrafficConfig,
    startedAt: string = new Date().toISOString(),
  ): void {
    const parsed = TrafficConfigSchema.parse(config);
    this.players.set(rigId, {
      id: `tr_${sessionId}_${rigId}`,
      rigId,
      sessionId,
      config: parsed,
      score: 0,
      combo: 0,
      maxCombo: 0,
      nearMissCount: 0,
      crashCount: 0,
      livesInitial: parsed.lives,
      livesRemaining: parsed.lives,
      lastNearMissByTarget: new Map(),
      lastComboTimestampMs: null,
      lastCollisionTimestampMs: null,
      lastPositionTimestampMs: null,
      topSpeedKmh: 0,
      distanceKm: 0,
      ended: false,
      startedAt,
      endedAt: null,
    });
  }

  /**
   * Evaluate player-vs-traffic proximity for near-misses and combo decay.
   */
  processCarPositions(positions: CarPositionInput[], timestampMs: number): TrafficScoreEvent[] {
    const events: TrafficScoreEvent[] = [];
    const safeTimestamp = Math.max(0, Number.isFinite(timestampMs) ? timestampMs : 0);
    const trafficCars = positions.filter((car) => car.isTraffic);

    for (const car of positions) {
      if (car.isTraffic) continue;

      const rigId = car.rigId ?? car.id;
      const state = this.players.get(rigId);
      if (!state || state.ended || !state.config.enabled) continue;

      const safeSpeed = Math.max(0, Number.isFinite(car.speedKmh) ? car.speedKmh : 0);
      if (safeSpeed > state.topSpeedKmh) {
        state.topSpeedKmh = safeSpeed;
      }

      if (state.lastPositionTimestampMs !== null && safeTimestamp > state.lastPositionTimestampMs) {
        const deltaMs = safeTimestamp - state.lastPositionTimestampMs;
        state.distanceKm += (safeSpeed * deltaMs) / 3_600_000;
      }
      state.lastPositionTimestampMs = safeTimestamp;

      // Apply combo decay before evaluating new near-misses on this tick.
      if (
        state.combo > 0 &&
        state.lastComboTimestampMs !== null &&
        safeTimestamp - state.lastComboTimestampMs > state.config.comboDecayMs
      ) {
        state.combo = 0;
        state.lastComboTimestampMs = null;
        events.push({
          sessionId: state.sessionId,
          rigId: state.rigId,
          type: "combo_reset",
          pointsDelta: 0,
          totalScore: state.score,
          combo: 0,
          livesRemaining: state.livesRemaining,
          speedKmh: safeSpeed,
          timestampMs: safeTimestamp,
        });
      }

      if (safeSpeed < state.config.minSpeedKmh) {
        continue;
      }

      for (const traffic of trafficCars) {
        const distance = Math.hypot(car.x - traffic.x, car.z - traffic.z);
        if (!Number.isFinite(distance) || distance >= state.config.nearMissDistanceMeters) {
          continue;
        }

        const lastTargetMs = state.lastNearMissByTarget.get(traffic.id);
        if (
          lastTargetMs !== undefined &&
          safeTimestamp - lastTargetMs < state.config.nearMissCooldownMs
        ) {
          continue;
        }

        state.lastNearMissByTarget.set(traffic.id, safeTimestamp);
        state.combo += 1;
        if (state.combo > state.maxCombo) {
          state.maxCombo = state.combo;
        }
        state.nearMissCount += 1;
        state.lastComboTimestampMs = safeTimestamp;

        const speedMultiplier = Math.max(1, safeSpeed / 100);
        const pointsDelta = Math.round(this.basePoints * speedMultiplier * state.combo);
        state.score += pointsDelta;

        events.push({
          sessionId: state.sessionId,
          rigId: state.rigId,
          type: "near_miss",
          pointsDelta,
          totalScore: state.score,
          combo: state.combo,
          livesRemaining: state.livesRemaining,
          speedKmh: safeSpeed,
          distanceMeters: Number(distance.toFixed(3)),
          timestampMs: safeTimestamp,
        });
      }
    }

    return events;
  }

  /**
   * Process a collision for a rig with debouncing to prevent multi-life scrapes.
   * Emits `lives_exhausted` and marks the run ended when lives reach zero.
   */
  processCollision(
    rigId: string,
    impactSpeedKmh: number,
    timestampMs: number,
    endedAt?: string,
  ): TrafficScoreEvent[] {
    const state = this.players.get(rigId);
    if (!state || state.ended || !state.config.enabled) {
      return [];
    }

    const safeTimestamp = Math.max(0, Number.isFinite(timestampMs) ? timestampMs : 0);
    if (
      state.lastCollisionTimestampMs !== null &&
      safeTimestamp - state.lastCollisionTimestampMs < this.collisionDebounceMs
    ) {
      return [];
    }

    const safeSpeed = Math.max(0, Number.isFinite(impactSpeedKmh) ? impactSpeedKmh : 0);
    state.lastCollisionTimestampMs = safeTimestamp;
    state.crashCount += 1;
    state.combo = 0;
    state.lastComboTimestampMs = null;

    if (state.livesRemaining > 0) {
      state.livesRemaining -= 1;
    }

    const events: TrafficScoreEvent[] = [
      {
        sessionId: state.sessionId,
        rigId: state.rigId,
        type: "crash",
        pointsDelta: 0,
        totalScore: state.score,
        combo: 0,
        livesRemaining: state.livesRemaining,
        speedKmh: safeSpeed,
        timestampMs: safeTimestamp,
      },
    ];

    if (state.livesRemaining === 0) {
      state.ended = true;
      state.endedAt = endedAt ?? new Date().toISOString();
      events.push({
        sessionId: state.sessionId,
        rigId: state.rigId,
        type: "lives_exhausted",
        pointsDelta: 0,
        totalScore: state.score,
        combo: 0,
        livesRemaining: 0,
        speedKmh: safeSpeed,
        timestampMs: safeTimestamp,
      });
    }

    return events;
  }

  /**
   * Return the current run snapshot matching `TrafficRunSchema`.
   */
  getSnapshot(rigId: string): TrafficRun | undefined {
    const state = this.players.get(rigId);
    if (!state) return undefined;

    return {
      id: state.id,
      sessionId: state.sessionId,
      rigId: state.rigId,
      score: state.score,
      maxCombo: state.maxCombo,
      nearMissCount: state.nearMissCount,
      crashCount: state.crashCount,
      livesInitial: state.livesInitial,
      livesRemaining: state.livesRemaining,
      topSpeedKmh: Number(state.topSpeedKmh.toFixed(1)),
      distanceKm: Number(state.distanceKm.toFixed(3)),
      endedByZeroLives: state.ended && state.livesRemaining === 0,
      startedAt: state.startedAt,
      endedAt: state.endedAt,
    };
  }
}
