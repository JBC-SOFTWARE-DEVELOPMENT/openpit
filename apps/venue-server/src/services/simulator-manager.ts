/**
 * Copyright (c) 2026 JBC Software Development LLC & OpenPit Contributors
 * SPDX-License-Identifier: MIT
 */
import type {
  LapRepository,
  RigRepository,
  SessionRepository,
  TrafficRepository,
} from "@openpit/database";
import type { SimId, TrafficConfig } from "@openpit/protocol";
import {
  LiveVenueSimulator,
  type LiveVenueSimulatorState,
  type SimulatorMode,
  type SimulatorStepResult,
} from "@openpit/sim-adapters";
import { AppError } from "../errors.js";
import type { VenueServerHooks } from "../types.js";
import type { WsHub } from "../ws/hub.js";
import type { RigCoordinator } from "./rig-coordinator.js";

export interface StartSimulatorOptions {
  rigCount?: number;
  sim?: SimId;
  trackSlug?: string;
  carSlug?: string;
  mode?: SimulatorMode;
  tickIntervalMs?: number;
  autoTick?: boolean;
  trafficConfig?: Partial<TrafficConfig>;
}

export interface SimulatorStatus {
  active: boolean;
  sessionId: string | null;
  rigIds: string[];
  state: LiveVenueSimulatorState | null;
}

export interface SimulatorManagerDeps {
  repos: {
    rigs: RigRepository;
    sessions: SessionRepository;
    laps: LapRepository;
    traffic: TrafficRepository;
  };
  coordinator: RigCoordinator;
  wsHub: WsHub;
  hooks?: VenueServerHooks;
  onTrafficRecorded?: (event: import("@openpit/protocol").TrafficScoreEvent) => void;
  now?: () => number;
}

export class SimulatorManager {
  private readonly repos: SimulatorManagerDeps["repos"];
  private readonly coordinator: RigCoordinator;
  private readonly wsHub: WsHub;
  private readonly hooks: VenueServerHooks;
  private readonly onTrafficRecorded?: (event: import("@openpit/protocol").TrafficScoreEvent) => void;
  private readonly now: () => number;

  private sim: LiveVenueSimulator | null = null;
  private activeSessionId: string | null = null;
  private activeRigIds: string[] = [];
  private trafficRunIds = new Map<string, string>();
  private trafficStats = new Map<
    string,
    { maxCombo: number; nearMisses: number; topSpeedKmh: number }
  >();

  constructor(deps: SimulatorManagerDeps) {
    this.repos = deps.repos;
    this.coordinator = deps.coordinator;
    this.wsHub = deps.wsHub;
    this.hooks = deps.hooks ?? {};
    this.onTrafficRecorded = deps.onTrafficRecorded;
    this.now = deps.now ?? Date.now;
  }

  private ensureDemoRigs(count: number): string[] {
    const ids: string[] = [];
    for (let i = 1; i <= count; i++) {
      const id = `rig-${i}`;
      let rig = this.repos.rigs.getRigById(id);
      if (!rig) {
        rig = this.repos.rigs.createRig({
          id,
          name: `Rig ${i}`,
          zone: "main",
          status: "idle",
          sortOrder: i,
        });
      }
      ids.push(rig.id);
    }
    return ids;
  }

  start(options: StartSimulatorOptions = {}): SimulatorStatus {
    if (this.sim) {
      this.stop();
    }

    const rigCount = Math.min(8, Math.max(1, Math.trunc(options.rigCount ?? 4)));
    const simId: SimId = options.sim ?? "ac";
    const trackSlug = options.trackSlug ?? "monza";
    const carSlug = options.carSlug ?? "ks_ferrari_488_gt3";
    const mode: SimulatorMode = options.mode ?? "race_group";
    const nowIso = new Date(this.now()).toISOString();

    const rigIds = this.ensureDemoRigs(rigCount);
    const session = this.repos.sessions.createSession({
      type: "demo",
      mode,
      status: "running",
      title: `Live Demo (${trackSlug})`,
      zone: "main",
      sim: simId,
      trackSlug,
      carSlug,
      durationMinutes: 60,
      startClockWhenReady: false,
      createdAt: nowIso,
      startedAt: nowIso,
    });

    this.activeSessionId = session.id;
    this.activeRigIds = rigIds;
    this.trafficRunIds.clear();
    this.trafficStats.clear();

    for (const rigId of rigIds) {
      this.repos.sessions.assignRig({
        sessionId: session.id,
        rigId,
        carSlug,
        assignedAt: nowIso,
      });

      if (mode === "traffic") {
        const lives = options.trafficConfig?.lives ?? 3;
        const run = this.repos.traffic.createRun({
          sessionId: session.id,
          rigId,
          sim: simId,
          trackSlug,
          carSlug,
          livesTotal: lives,
          livesRemaining: lives,
          startedAt: nowIso,
        });
        this.trafficRunIds.set(rigId, run.id);
        this.trafficStats.set(rigId, { maxCombo: 0, nearMisses: 0, topSpeedKmh: 0 });
      }
    }

    this.coordinator.startDemoMode(rigIds, simId, trackSlug, carSlug, session.id);

    const isRigInThisDemo = (rigId: string): boolean => {
      const rig = this.repos.rigs.getRigById(rigId);
      return Boolean(rig && rig.status === "demo" && rig.activeSessionId === session.id);
    };

    this.sim = new LiveVenueSimulator({
      rigCount,
      sim: simId,
      trackSlug,
      carSlug,
      sessionId: session.id,
      mode,
      tickIntervalMs: options.tickIntervalMs ?? 100,
      baseEpochMs: this.now(),
      trafficConfig: options.trafficConfig,
      onTelemetry: (frame) => {
        if (!isRigInThisDemo(frame.rigId)) return;
        this.coordinator.ingestTelemetryFrame(frame);
      },
      onLapCompleted: (lap) => {
        if (!isRigInThisDemo(lap.rigId)) return;
        this.coordinator.persistAndBroadcastLap({
          id: lap.id,
          sessionId: session.id,
          rigId: lap.rigId,
          sim: lap.sim,
          trackSlug: lap.trackSlug,
          carSlug: lap.carSlug,
          lapNumber: lap.lapNumber,
          lapTimeMs: lap.lapTimeMs,
          sectorTimesMs: lap.sectorTimesMs,
          isValid: lap.isValid,
          verifiedContent: lap.verifiedContent,
          fixedSetup: lap.fixedSetup,
          assistsUsed: lap.assistsUsed,
          recordedAt: lap.recordedAt,
        });
      },
      onIncident: (incident) => {
        if (!isRigInThisDemo(incident.rigId)) return;
        this.wsHub.broadcastLive(
          { type: "incident.recorded", incident },
          { sessionId: session.id, zone: this.coordinator.getRigZone(incident.rigId) },
        );
      },
      onTrafficEvent: (event) => {
        if (!isRigInThisDemo(event.rigId)) return;
        const runId = this.trafficRunIds.get(event.rigId);
        if (runId) {
          const stats = this.trafficStats.get(event.rigId) ?? {
            maxCombo: 0,
            nearMisses: 0,
            topSpeedKmh: 0,
          };
          if (event.combo > stats.maxCombo) stats.maxCombo = event.combo;
          if (event.type === "near_miss") stats.nearMisses += 1;
          if (event.speedKmh > stats.topSpeedKmh) stats.topSpeedKmh = event.speedKmh;
          this.trafficStats.set(event.rigId, stats);

          this.repos.traffic.updateRun(runId, {
            score: event.totalScore,
            maxCombo: stats.maxCombo,
            nearMisses: stats.nearMisses,
            topSpeedKmh: stats.topSpeedKmh,
            livesRemaining: event.livesRemaining,
            endedAt:
              event.type === "lives_exhausted" ? new Date(this.now()).toISOString() : undefined,
          });
        }

        this.wsHub.broadcastLive(
          { type: "traffic.updated", event },
          { sessionId: event.sessionId, zone: this.coordinator.getRigZone(event.rigId) },
        );

        if (this.onTrafficRecorded) {
          try {
            this.onTrafficRecorded(event);
          } catch {
            // keep simulation resilient
          }
        }

        const trafficRun = runId ? this.repos.traffic.getRunById(runId) : null;
        if (!trafficRun?.isEventGuest && this.hooks.onTrafficEvent) {
          void Promise.resolve(this.hooks.onTrafficEvent(event)).catch(() => {
            // keep simulation resilient
          });
        }
      },
    });

    if (options.autoTick !== false) {
      this.sim.start();
    }

    return this.getStatus();
  }

  step(deltaMs: number): SimulatorStepResult {
    if (!this.sim) {
      throw new AppError("SIMULATOR_NOT_RUNNING", "Simulator is not running", 409);
    }
    const result = this.sim.step(deltaMs);
    this.coordinator.flushTelemetry();
    return result;
  }

  stop(): SimulatorStatus {
    if (this.sim) {
      this.sim.stop();
      this.sim = null;
    }

    const sessionId = this.activeSessionId;
    const rigIds = [...this.activeRigIds];
    this.activeSessionId = null;
    this.activeRigIds = [];
    this.trafficRunIds.clear();
    this.trafficStats.clear();

    if (sessionId) {
      const endedAt = new Date(this.now()).toISOString();
      this.coordinator.stopDemoMode(rigIds, sessionId);
      for (const rigId of rigIds) {
        this.repos.sessions.markRigLeft(sessionId, rigId, endedAt);
      }
      this.repos.sessions.updateSession(sessionId, {
        status: "completed",
        endedAt,
      });
    }

    return this.getStatus();
  }

  getStatus(): SimulatorStatus {
    return {
      active: this.sim !== null,
      sessionId: this.activeSessionId,
      rigIds: [...this.activeRigIds],
      state: this.sim ? this.sim.getState() : null,
    };
  }

  dispose(): void {
    this.stop();
  }
}
