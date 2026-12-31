/**
 * Copyright (c) 2026 JBC Software Development LLC & OpenPit Contributors
 * SPDX-License-Identifier: MIT
 */
import type {
  DriverRepository,
  LapRecord,
  LapRepository,
  RigRecord,
  RigRepository,
  SessionRecord,
  SessionRepository,
  TrafficRepository,
  VenueRepository,
} from "@openpit/database";
import type {
  Lap,
  PublicDriver,
  Rig,
  RigLauncherPolicy,
  RigToServerMessage,
  SessionMode,
  SessionType,
  SimId,
  TelemetryFrame,
  TrafficConfig,
} from "@openpit/protocol";
import { toPublicDriver } from "@openpit/protocol";
import { toRigDto, type RigRuntimeMeta } from "../dto.js";
import { AppError } from "../errors.js";
import type { VenueServerHooks } from "../types.js";
import type { WsHub } from "../ws/hub.js";

export const DEFAULT_AUTO_START_TIMEOUT_MS = 15 * 60 * 1000;
export const DEFAULT_TELEMETRY_FLUSH_MS = 100;

export interface RigCoordinatorDeps {
  repos: {
    venue: VenueRepository;
    rigs: RigRepository;
    sessions: SessionRepository;
    drivers: DriverRepository;
    laps: LapRepository;
    traffic: TrafficRepository;
  };
  wsHub: WsHub;
  autoStartTimeoutMs?: number;
  telemetryFlushMs?: number;
  now?: () => number;
  hooks?: VenueServerHooks;
  onLapRecorded?: (lap: LapRecord) => void;
}

export interface LaunchSessionRigAssignment {
  rigId: string;
  driverId?: string | null;
  carSlug?: string;
}

export interface LaunchSessionInput {
  id?: string;
  type?: SessionType;
  mode: SessionMode;
  sim: SimId;
  trackSlug: string;
  carSlug: string;
  durationMinutes: number;
  durationMsOverride?: number;
  presetId?: string | null;
  title?: string | null;
  zone?: string;
  startClockWhenReady?: boolean;
  synchronizedGroupStart?: boolean;
  fixedSetup?: boolean;
  assistsAllowed?: boolean;
  trafficConfig?: TrafficConfig | null;
  serverMode?: "external" | "local" | null;
  serverHost?: string | null;
  serverPort?: number | null;
  joinUri?: string | null;
  serverConfig?: Record<string, unknown> | null;
  rigAssignments: LaunchSessionRigAssignment[];
  source?: "staff" | "walkup";
}

function stableTrafficConfigKey(cfg: TrafficConfig | null | undefined): string {
  if (!cfg) return "null";
  const sorted: Record<string, unknown> = {};
  for (const key of Object.keys(cfg).sort()) {
    sorted[key] = (cfg as Record<string, unknown>)[key];
  }
  return JSON.stringify(sorted);
}

export interface LaunchSessionResult {
  session: SessionRecord;
  rigs: RigRecord[];
  autoStartDeadlineAt: string | null;
  preemptedRigIds: string[];
}

export interface AutoStartTickResult {
  autoStartedRigIds: string[];
  endedRigIds: string[];
}

export class RigCoordinator {
  private readonly repos: RigCoordinatorDeps["repos"];
  private readonly wsHub: WsHub;
  private readonly autoStartTimeoutMs: number;
  private readonly telemetryFlushMs: number;
  private readonly now: () => number;
  private readonly hooks: VenueServerHooks;
  private readonly onLapRecorded?: (lap: LapRecord) => void;

  private readonly runtimeMeta = new Map<string, RigRuntimeMeta>();
  private readonly activeSessionSource = new Map<string, "staff" | "walkup" | "demo">();
  private readonly synchronizedSessions = new Set<string>();
  private readonly telemetryBuffer = new Map<string, TelemetryFrame>();
  private telemetryTimer: ReturnType<typeof setTimeout> | null = null;

  constructor(deps: RigCoordinatorDeps) {
    this.repos = deps.repos;
    this.wsHub = deps.wsHub;
    this.autoStartTimeoutMs = deps.autoStartTimeoutMs ?? DEFAULT_AUTO_START_TIMEOUT_MS;
    this.telemetryFlushMs = Math.max(10, deps.telemetryFlushMs ?? DEFAULT_TELEMETRY_FLUSH_MS);
    this.now = deps.now ?? Date.now;
    this.hooks = deps.hooks ?? {};
    this.onLapRecorded = deps.onLapRecorded;
  }

  private nowIso(): string {
    return new Date(this.now()).toISOString();
  }

  private getOrCreateMeta(rigId: string): RigRuntimeMeta {
    let meta = this.runtimeMeta.get(rigId);
    if (!meta) {
      meta = {
        ipAddress: null,
        agentVersion: null,
        hostname: null,
        os: null,
        simsAvailable: [],
        hardwareProfile: undefined,
      };
      this.runtimeMeta.set(rigId, meta);
    }
    return meta;
  }

  getRuntimeMeta(rigId: string): RigRuntimeMeta | undefined {
    return this.runtimeMeta.get(rigId);
  }

  getRigPolicy(rigId: string): RigLauncherPolicy {
    const rig = this.repos.rigs.getRigById(rigId);
    if (rig?.launcherPolicyOverride) {
      return rig.launcherPolicyOverride;
    }
    return this.repos.venue.getSettings().rigLauncherPolicy;
  }

  getRigZone(rigId: string): string | null {
    return this.repos.rigs.getRigById(rigId)?.zone ?? null;
  }

  getDriverPublicId(driverId: string | null): string | null {
    if (!driverId) return null;
    return this.repos.drivers.getDriverById(driverId)?.publicId ?? null;
  }

  toRigDto(rig: RigRecord, includeStaffFields: boolean): Rig {
    return toRigDto(rig, {
      launcherPolicy: rig.launcherPolicyOverride ?? this.repos.venue.getSettings().rigLauncherPolicy,
      driverPublicId: this.getDriverPublicId(rig.activeDriverId),
      meta: this.runtimeMeta.get(rig.id),
      includeStaffFields,
    });
  }

  broadcastRigUpdated(rig: RigRecord): void {
    // Pass staff-complete DTO into WsHub; WsHub strips ipAddress/hardwareProfile/driverId for public sockets.
    const dto = this.toRigDto(rig, true);
    this.wsHub.broadcastLive(
      { type: "rig.updated", rig: dto },
      { sessionId: rig.activeSessionId, zone: rig.zone },
    );
  }

  private restoreStatusForRig(rig: RigRecord): RigRecord["status"] {
    if (rig.status !== "offline") return rig.status;
    if (rig.activeSessionId) {
      if (rig.pausedAt) return "paused";
      if (rig.clockStartedAt) return "running";
      if (rig.clockWaitingSince) return "waiting_start";
      if (this.getSessionSource(rig) === "demo") return "demo";
    }
    return "idle";
  }

  handleRigConnected(rigId: string, remoteIp: string | null): void {
    const rig = this.repos.rigs.getRigById(rigId);
    if (!rig) return;

    const meta = this.getOrCreateMeta(rigId);
    meta.ipAddress = remoteIp;

    const nextStatus = this.restoreStatusForRig(rig);
    const updated = this.repos.rigs.updateRig(rigId, {
      status: nextStatus,
      lastSeenAt: this.nowIso(),
    });
    if (updated) {
      this.broadcastRigUpdated(updated);
    }
  }

  handleRigDisconnected(rigId: string): void {
    const rig = this.repos.rigs.getRigById(rigId);
    if (!rig) return;

    const updated = this.repos.rigs.updateRig(rigId, {
      status: "offline",
      lastSeenAt: this.nowIso(),
    });
    if (updated) {
      this.broadcastRigUpdated(updated);
    }
  }

  setRigPolicy(rigId: string, policy: RigLauncherPolicy | null): RigRecord {
    const updated = this.repos.rigs.updateRig(rigId, { launcherPolicyOverride: policy });
    if (!updated) {
      throw new AppError("RIG_NOT_FOUND", `Rig ${rigId} not found`, 404);
    }
    this.broadcastRigUpdated(updated);
    return updated;
  }

  setVenuePolicy(policy: RigLauncherPolicy): RigLauncherPolicy {
    const updated = this.repos.venue.updateSettings({ rigLauncherPolicy: policy });
    for (const rig of this.repos.rigs.listRigs()) {
      if (!rig.launcherPolicyOverride) {
        this.broadcastRigUpdated(rig);
      }
    }
    return updated.rigLauncherPolicy;
  }

  private getSessionSource(rig: RigRecord): "staff" | "walkup" | "demo" | null {
    if (rig.status === "demo") return "demo";
    if (!rig.activeSessionId) return null;
    const cached = this.activeSessionSource.get(rig.activeSessionId);
    if (cached) return cached;
    const session = this.repos.sessions.getSessionById(rig.activeSessionId);
    if (!session) return null;
    return session.type === "demo" ? "demo" : "staff";
  }

  launchSession(input: LaunchSessionInput): LaunchSessionResult {
    if (input.rigAssignments.length === 0) {
      throw new AppError("NO_RIGS", "At least one rig assignment is required", 400);
    }
    if (!Number.isInteger(input.durationMinutes) || input.durationMinutes <= 0) {
      throw new AppError("INVALID_DURATION", "durationMinutes must be a positive integer", 400);
    }

    const source = input.source ?? "staff";
    const uniqueRigIds = new Set<string>();
    const targetRigs: Array<{ rig: RigRecord; driverId: string | null; carSlug: string }> = [];

    // Validate preset if supplied
    const preset = input.presetId ? this.repos.rigs.getLaunchPresetById(input.presetId) : null;
    if (input.presetId && !preset) {
      throw new AppError("PRESET_NOT_FOUND", `Preset ${input.presetId} not found`, 404);
    }

    let effectiveSim = input.sim;
    let effectiveTrackSlug = input.trackSlug;
    let effectiveCarSlug = input.carSlug;
    let effectiveMode = input.mode;
    let effectiveDurationMinutes = input.durationMinutes;
    let effectiveStartClockWhenReady = input.startClockWhenReady ?? true;
    let effectiveFixedSetup = input.fixedSetup;
    let effectiveAssistsAllowed = input.assistsAllowed;
    let effectiveTrafficConfig = input.trafficConfig ?? null;

    // Validate rigs, drivers, and launcher policy BEFORE mutating any state.
    for (const assignment of input.rigAssignments) {
      if (uniqueRigIds.has(assignment.rigId)) {
        throw new AppError("DUPLICATE_RIG", `Duplicate rig ${assignment.rigId}`, 400);
      }
      uniqueRigIds.add(assignment.rigId);

      const rig = this.repos.rigs.getRigById(assignment.rigId);
      if (!rig) {
        throw new AppError("RIG_NOT_FOUND", `Rig ${assignment.rigId} not found`, 404);
      }

      if (assignment.driverId) {
        const driver = this.repos.drivers.getDriverById(assignment.driverId);
        if (!driver) {
          throw new AppError("DRIVER_NOT_FOUND", `Driver ${assignment.driverId} not found`, 404);
        }
      }

      const assignedCarSlug = assignment.carSlug ?? input.carSlug;
      const currentSource = this.getSessionSource(rig);
      const isInActiveSession =
        rig.status === "waiting_start" || rig.status === "running" || rig.status === "paused";

      if (source === "walkup") {
        const policy = this.getRigPolicy(rig.id);
        if (policy === "locked_to_staff") {
          throw new AppError(
            "POLICY_DENIED",
            `Rig ${rig.id} is locked to staff control`,
            403,
          );
        }
        if (policy === "walkup_presets") {
          if (!preset) {
            throw new AppError(
              "POLICY_DENIED",
              `Rig ${rig.id} requires a preset for walk-up launches`,
              403,
            );
          }
          const presetFixedSetup =
            typeof preset.assists.fixedSetup === "boolean" ? preset.assists.fixedSetup : false;
          const presetAssistsAllowed =
            typeof preset.assists.assistsAllowed === "boolean"
              ? preset.assists.assistsAllowed
              : true;

          if (
            input.sim !== preset.sim ||
            input.trackSlug !== preset.trackSlug ||
            input.carSlug !== preset.carSlug ||
            assignedCarSlug !== preset.carSlug ||
            input.mode !== preset.mode ||
            input.durationMinutes !== preset.durationMinutes ||
            (input.startClockWhenReady !== undefined &&
              input.startClockWhenReady !== preset.startClockWhenReady) ||
            (input.fixedSetup !== undefined && input.fixedSetup !== presetFixedSetup) ||
            (input.assistsAllowed !== undefined &&
              input.assistsAllowed !== presetAssistsAllowed) ||
            (input.trafficConfig !== undefined &&
              stableTrafficConfigKey(input.trafficConfig) !==
                stableTrafficConfigKey(preset.trafficConfig))
          ) {
            throw new AppError(
              "POLICY_DENIED",
              `Walk-up launch parameters must match preset ${preset.id}`,
              403,
            );
          }

          effectiveSim = preset.sim;
          effectiveTrackSlug = preset.trackSlug;
          effectiveCarSlug = preset.carSlug;
          effectiveMode = preset.mode;
          effectiveDurationMinutes = preset.durationMinutes;
          effectiveStartClockWhenReady = preset.startClockWhenReady;
          effectiveFixedSetup = presetFixedSetup;
          effectiveAssistsAllowed = presetAssistsAllowed;
          effectiveTrafficConfig = preset.trafficConfig;
        }
        if ((currentSource === "staff" || currentSource === "walkup") && isInActiveSession) {
          throw new AppError(
            "RIG_BUSY",
            `Rig ${rig.id} is busy in an active ${currentSource} session`,
            409,
          );
        }
      } else if (currentSource === "staff" && isInActiveSession) {
        throw new AppError(
          "RIG_BUSY",
          `Rig ${rig.id} is busy in an active staff session`,
          409,
        );
      }

      targetRigs.push({
        rig,
        driverId: assignment.driverId ?? null,
        carSlug: assignedCarSlug,
      });
    }

    // Preempt demo mode or walk-up sessions (for staff launches, also preempt any prior demo/walk-up).
    const preemptedRigIds: string[] = [];
    for (const { rig } of targetRigs) {
      const currentSource = this.getSessionSource(rig);
      if (rig.status === "demo") {
        this.stopDemoMode([rig.id]);
        preemptedRigIds.push(rig.id);
      } else if (
        source === "staff" &&
        currentSource === "walkup" &&
        rig.activeSessionId &&
        (rig.status === "waiting_start" || rig.status === "running" || rig.status === "paused")
      ) {
        this.endSession(rig.id, "preempted_by_staff", false);
        preemptedRigIds.push(rig.id);
      } else if (
        source === "staff" &&
        currentSource === "demo" &&
        rig.activeSessionId
      ) {
        this.endSession(rig.id, "preempted_by_staff", false);
        preemptedRigIds.push(rig.id);
      }
    }

    const nowMs = this.now();
    const nowIso = new Date(nowMs).toISOString();
    const startClockWhenReady = effectiveStartClockWhenReady;
    const sessionType: SessionType =
      input.type ?? (targetRigs.length > 1 ? "group" : "solo");
    const autoStartDeadlineAt = startClockWhenReady
      ? new Date(nowMs + this.autoStartTimeoutMs).toISOString()
      : null;
    const durationMs =
      input.durationMsOverride !== undefined && input.durationMsOverride > 0
        ? Math.trunc(input.durationMsOverride)
        : effectiveDurationMinutes * 60_000;
    const clockEndsAt = startClockWhenReady
      ? null
      : new Date(nowMs + durationMs).toISOString();

    const session = this.repos.sessions.createSession({
      id: input.id,
      type: sessionType,
      mode: effectiveMode,
      status: startClockWhenReady ? "waiting_start" : "running",
      title: input.title ?? null,
      zone: input.zone ?? targetRigs[0]!.rig.zone,
      sim: effectiveSim,
      trackSlug: effectiveTrackSlug,
      carSlug: effectiveCarSlug,
      serverMode: input.serverMode ?? null,
      serverConfig: input.serverConfig ?? null,
      joinUri: input.joinUri ?? null,
      durationMinutes: effectiveDurationMinutes,
      startClockWhenReady,
      trafficConfig: effectiveTrafficConfig,
      createdAt: nowIso,
      startedAt: startClockWhenReady ? null : nowIso,
    });

    this.activeSessionSource.set(session.id, source);
    if (input.synchronizedGroupStart) {
      this.synchronizedSessions.add(session.id);
    }

    const updatedRigs: RigRecord[] = [];
    for (const target of targetRigs) {
      const assignedDriver = target.driverId
        ? this.repos.drivers.getDriverById(target.driverId)
        : null;
      this.repos.sessions.assignRig({
        sessionId: session.id,
        rigId: target.rig.id,
        driverId: target.driverId,
        carSlug: target.carSlug,
        assignedAt: nowIso,
      });

      if (effectiveMode === "traffic") {
        const lives = effectiveTrafficConfig?.lives ?? 3;
        this.repos.traffic.createRun({
          sessionId: session.id,
          rigId: target.rig.id,
          driverId: target.driverId,
          sim: effectiveSim,
          trackSlug: effectiveTrackSlug,
          carSlug: target.carSlug,
          livesTotal: lives,
          livesRemaining: lives,
          isEventGuest: Boolean(assignedDriver?.isEventGuest),
          startedAt: nowIso,
        });
      }

      const updated = this.repos.rigs.updateRig(target.rig.id, {
        status: startClockWhenReady ? "waiting_start" : "running",
        activeSim: effectiveSim,
        activeSessionId: session.id,
        activeDriverId: target.driverId,
        activePresetId: input.presetId ?? null,
        clockStartedAt: startClockWhenReady ? null : nowIso,
        clockEndsAt,
        clockWaitingSince: startClockWhenReady ? nowIso : null,
        pausedAt: null,
        remainingMsOnPause: null,
      })!;
      updatedRigs.push(updated);

      const driverDisplayName = target.driverId
        ? (this.repos.drivers.getDriverById(target.driverId)?.displayName ?? null)
        : null;

      this.wsHub.sendToRig(target.rig.id, {
        type: "rig.launch",
        sessionId: session.id,
        sim: effectiveSim,
        trackSlug: effectiveTrackSlug,
        carSlug: target.carSlug,
        sessionMode: effectiveMode,
        durationMinutes: effectiveDurationMinutes,
        serverHost: input.serverHost ?? null,
        serverPort: input.serverPort ?? null,
        joinUri: input.joinUri ?? null,
        driverDisplayName,
        fixedSetup: effectiveFixedSetup,
        assistsAllowed: effectiveAssistsAllowed,
        trafficConfig: effectiveTrafficConfig,
      });

      if (!startClockWhenReady && clockEndsAt) {
        this.wsHub.sendToRig(target.rig.id, {
          type: "rig.start_clock",
          sessionId: session.id,
          clockStartedAt: nowIso,
          clockEndsAt,
        });
      }

      this.broadcastRigUpdated(updated);
    }

    return {
      session,
      rigs: updatedRigs,
      autoStartDeadlineAt,
      preemptedRigIds,
    };
  }

  startClock(rigId: string, overrideNowMs?: number): RigRecord {
    const rig = this.repos.rigs.getRigById(rigId);
    if (!rig) {
      throw new AppError("RIG_NOT_FOUND", `Rig ${rigId} not found`, 404);
    }
    if (!rig.activeSessionId) {
      throw new AppError("NO_ACTIVE_SESSION", `Rig ${rigId} has no active session`, 409);
    }
    if (rig.status !== "waiting_start") {
      throw new AppError(
        "INVALID_STATE",
        `Rig ${rigId} cannot start clock from status "${rig.status}"`,
        409,
      );
    }

    const session = this.repos.sessions.getSessionById(rig.activeSessionId);
    if (!session) {
      throw new AppError("SESSION_NOT_FOUND", `Session ${rig.activeSessionId} not found`, 404);
    }

    const nowMs = overrideNowMs ?? this.now();
    const clockStartedAt = new Date(nowMs).toISOString();
    const clockEndsAt = new Date(nowMs + session.durationMinutes * 60_000).toISOString();

    return this.applyStartClock(rig, session, clockStartedAt, clockEndsAt);
  }

  private applyStartClock(
    rig: RigRecord,
    session: SessionRecord,
    clockStartedAt: string,
    clockEndsAt: string,
  ): RigRecord {
    const updated = this.repos.rigs.updateRig(rig.id, {
      status: "running",
      clockStartedAt,
      clockEndsAt,
      clockWaitingSince: null,
      pausedAt: null,
      remainingMsOnPause: null,
    })!;

    if (session.status !== "running") {
      this.repos.sessions.updateSession(session.id, {
        status: "running",
        startedAt: session.startedAt ?? clockStartedAt,
      });
    }

    this.wsHub.sendToRig(rig.id, {
      type: "rig.start_clock",
      sessionId: session.id,
      clockStartedAt,
      clockEndsAt,
    });
    this.broadcastRigUpdated(updated);
    return updated;
  }

  startGroupClock(sessionId: string, overrideNowMs?: number): RigRecord[] {
    const session = this.repos.sessions.getSessionById(sessionId);
    if (!session) {
      throw new AppError("SESSION_NOT_FOUND", `Session ${sessionId} not found`, 404);
    }

    const waitingRigs = this.repos.rigs
      .listRigs()
      .filter((rig) => rig.activeSessionId === sessionId && rig.status === "waiting_start");

    if (waitingRigs.length === 0) {
      throw new AppError(
        "NO_WAITING_RIGS",
        `Session ${sessionId} has no rigs waiting to start`,
        409,
      );
    }

    const nowMs = overrideNowMs ?? this.now();
    const clockStartedAt = new Date(nowMs).toISOString();
    const clockEndsAt = new Date(nowMs + session.durationMinutes * 60_000).toISOString();

    this.repos.sessions.updateSession(session.id, {
      status: "running",
      startedAt: session.startedAt ?? clockStartedAt,
    });

    return waitingRigs.map((rig) =>
      this.applyStartClock(rig, session, clockStartedAt, clockEndsAt),
    );
  }

  extendSession(rigId: string, addSeconds: number): RigRecord {
    if (!Number.isInteger(addSeconds) || addSeconds <= 0) {
      throw new AppError("INVALID_SECONDS", "addSeconds must be a positive integer", 400);
    }

    const rig = this.repos.rigs.getRigById(rigId);
    if (!rig) {
      throw new AppError("RIG_NOT_FOUND", `Rig ${rigId} not found`, 404);
    }
    if (!rig.activeSessionId) {
      throw new AppError("NO_ACTIVE_SESSION", `Rig ${rigId} has no active session`, 409);
    }

    const addMs = addSeconds * 1000;
    const nowMs = this.now();

    if (rig.status === "running" && rig.clockEndsAt) {
      const baseMs = Math.max(nowMs, Date.parse(rig.clockEndsAt));
      const nextEndsAt = new Date(baseMs + addMs).toISOString();
      const updated = this.repos.rigs.updateRig(rigId, { clockEndsAt: nextEndsAt })!;
      this.wsHub.sendToRig(rigId, {
        type: "rig.extend_time",
        sessionId: rig.activeSessionId,
        addSeconds,
        clockEndsAt: nextEndsAt,
      });
      this.broadcastRigUpdated(updated);
      return updated;
    }

    if (rig.status === "paused") {
      const nextRemaining = Math.max(0, rig.remainingMsOnPause ?? 0) + addMs;
      const projectedEndsAt = new Date(nowMs + nextRemaining).toISOString();
      const updated = this.repos.rigs.updateRig(rigId, {
        remainingMsOnPause: nextRemaining,
      })!;
      this.wsHub.sendToRig(rigId, {
        type: "rig.extend_time",
        sessionId: rig.activeSessionId,
        addSeconds,
        clockEndsAt: projectedEndsAt,
      });
      this.broadcastRigUpdated(updated);
      return updated;
    }

    throw new AppError(
      "INVALID_STATE",
      `Rig ${rigId} cannot extend time from status "${rig.status}"`,
      409,
    );
  }

  pauseRig(rigId: string, reason?: string): RigRecord {
    const rig = this.repos.rigs.getRigById(rigId);
    if (!rig) {
      throw new AppError("RIG_NOT_FOUND", `Rig ${rigId} not found`, 404);
    }
    if (!rig.activeSessionId) {
      throw new AppError("NO_ACTIVE_SESSION", `Rig ${rigId} has no active session`, 409);
    }
    if (rig.status !== "running") {
      throw new AppError(
        "INVALID_STATE",
        `Rig ${rigId} cannot pause from status "${rig.status}"`,
        409,
      );
    }

    const nowMs = this.now();
    const pausedAt = new Date(nowMs).toISOString();
    const remainingMs = rig.clockEndsAt
      ? Math.max(0, Date.parse(rig.clockEndsAt) - nowMs)
      : 0;

    const updated = this.repos.rigs.updateRig(rigId, {
      status: "paused",
      pausedAt,
      remainingMsOnPause: remainingMs,
      clockEndsAt: null,
    })!;

    const sessionRigs = this.repos.rigs
      .listRigs()
      .filter((r) => r.activeSessionId === rig.activeSessionId);
    if (sessionRigs.length > 0 && sessionRigs.every((r) => r.status === "paused")) {
      this.repos.sessions.updateSession(rig.activeSessionId, { status: "paused" });
    }

    this.wsHub.sendToRig(rigId, {
      type: "rig.pause",
      sessionId: rig.activeSessionId,
      reason,
    });
    this.broadcastRigUpdated(updated);
    return updated;
  }

  resumeRig(rigId: string): RigRecord {
    const rig = this.repos.rigs.getRigById(rigId);
    if (!rig) {
      throw new AppError("RIG_NOT_FOUND", `Rig ${rigId} not found`, 404);
    }
    if (!rig.activeSessionId) {
      throw new AppError("NO_ACTIVE_SESSION", `Rig ${rigId} has no active session`, 409);
    }
    if (rig.status !== "paused") {
      throw new AppError(
        "INVALID_STATE",
        `Rig ${rigId} cannot resume from status "${rig.status}"`,
        409,
      );
    }

    const nowMs = this.now();
    const remainingMs = Math.max(0, rig.remainingMsOnPause ?? 0);
    const clockEndsAt = new Date(nowMs + remainingMs).toISOString();

    const updated = this.repos.rigs.updateRig(rigId, {
      status: "running",
      pausedAt: null,
      remainingMsOnPause: null,
      clockEndsAt,
    })!;

    this.repos.sessions.updateSession(rig.activeSessionId, { status: "running" });

    this.wsHub.sendToRig(rigId, {
      type: "rig.resume",
      sessionId: rig.activeSessionId,
      clockEndsAt,
    });
    this.broadcastRigUpdated(updated);
    return updated;
  }

  endSession(
    rigId: string,
    reason = "ended",
    showScoreCard = true,
    overrideNowMs?: number,
  ): { rig: RigRecord; session: SessionRecord | null } {
    const rig = this.repos.rigs.getRigById(rigId);
    if (!rig) {
      throw new AppError("RIG_NOT_FOUND", `Rig ${rigId} not found`, 404);
    }

    if (rig.status === "demo" && !rig.activeSessionId) {
      const [stopped] = this.stopDemoMode([rigId]);
      return { rig: stopped ?? rig, session: null };
    }

    const nowMs = overrideNowMs ?? this.now();
    const endedAt = new Date(nowMs).toISOString();
    const sessionId = rig.activeSessionId;

    if (sessionId) {
      this.repos.sessions.markRigLeft(sessionId, rigId, endedAt);
      this.wsHub.sendToRig(rigId, {
        type: "rig.end_session",
        sessionId,
        reason,
        showScoreCard,
      });
    }

    const updatedRig = this.repos.rigs.updateRig(rigId, {
      status: rig.status === "offline" ? "offline" : "idle",
      activeSessionId: null,
      activeDriverId: null,
      activePresetId: null,
      activeSim: null,
      clockStartedAt: null,
      clockEndsAt: null,
      clockWaitingSince: null,
      pausedAt: null,
      remainingMsOnPause: null,
    })!;

    let updatedSession: SessionRecord | null = null;
    if (sessionId) {
      const remainingActive = this.repos.sessions
        .listSessionRigs(sessionId)
        .filter((sr) => sr.leftAt === null);

      if (remainingActive.length === 0) {
        updatedSession = this.repos.sessions.updateSession(sessionId, {
          status: "completed",
          endedAt,
        });
        this.activeSessionSource.delete(sessionId);
        this.synchronizedSessions.delete(sessionId);
      } else {
        updatedSession = this.repos.sessions.getSessionById(sessionId);
      }
    }

    this.broadcastRigUpdated(updatedRig);
    return { rig: updatedRig, session: updatedSession };
  }

  tickAutoStart(nowMs = this.now()): AutoStartTickResult {
    const autoStartedRigIds: string[] = [];
    const endedRigIds: string[] = [];
    const rigs = this.repos.rigs.listRigs();
    const handledGroupSessions = new Set<string>();

    for (const rig of rigs) {
      if (rig.status === "waiting_start" && rig.clockWaitingSince && rig.activeSessionId) {
        const elapsedMs = nowMs - Date.parse(rig.clockWaitingSince);
        if (elapsedMs >= this.autoStartTimeoutMs) {
          if (this.synchronizedSessions.has(rig.activeSessionId)) {
            if (!handledGroupSessions.has(rig.activeSessionId)) {
              handledGroupSessions.add(rig.activeSessionId);
              const started = this.startGroupClock(rig.activeSessionId, nowMs);
              for (const s of started) autoStartedRigIds.push(s.id);
            }
          } else {
            this.startClock(rig.id, nowMs);
            autoStartedRigIds.push(rig.id);
          }
        }
      } else if (rig.status === "running" && rig.clockEndsAt) {
        if (nowMs >= Date.parse(rig.clockEndsAt)) {
          this.endSession(rig.id, "time_expired", true, nowMs);
          endedRigIds.push(rig.id);
        }
      }
    }

    return { autoStartedRigIds, endedRigIds };
  }

  startDemoMode(
    rigIds: string[],
    sim: SimId,
    trackSlug: string,
    _carSlug: string,
    sessionId?: string | null,
  ): RigRecord[] {
    const updatedRigs: RigRecord[] = [];
    for (const rigId of rigIds) {
      const rig = this.repos.rigs.getRigById(rigId);
      if (!rig) continue;
      // Never preempt an active staff/walk-up session for demo mode.
      if (rig.status === "waiting_start" || rig.status === "running" || rig.status === "paused") {
        continue;
      }

      const updated = this.repos.rigs.updateRig(rigId, {
        status: "demo",
        activeSim: sim,
        activeSessionId: sessionId !== undefined ? sessionId : rig.activeSessionId,
      })!;
      updatedRigs.push(updated);

      this.wsHub.sendToRig(rigId, {
        type: "rig.demo_control",
        action: "start",
        sim,
        trackSlug,
      });
      this.broadcastRigUpdated(updated);
    }
    return updatedRigs;
  }

  stopDemoMode(rigIds: string[], onlySessionId?: string | null): RigRecord[] {
    const updatedRigs: RigRecord[] = [];
    const nowIso = this.nowIso();
    const touchedDemoSessions = new Set<string>();

    for (const rigId of rigIds) {
      const rig = this.repos.rigs.getRigById(rigId);
      if (!rig || rig.status !== "demo") continue;
      if (onlySessionId && rig.activeSessionId !== onlySessionId) continue;

      if (rig.activeSessionId) {
        this.repos.sessions.markRigLeft(rig.activeSessionId, rig.id, nowIso);
        touchedDemoSessions.add(rig.activeSessionId);
      }

      const updated = this.repos.rigs.updateRig(rigId, {
        status: "idle",
        activeSim: null,
        activeSessionId: null,
        activeDriverId: null,
        activePresetId: null,
      })!;
      updatedRigs.push(updated);

      this.wsHub.sendToRig(rigId, {
        type: "rig.demo_control",
        action: "stop",
      });
      this.broadcastRigUpdated(updated);
    }

    for (const sessionId of touchedDemoSessions) {
      const session = this.repos.sessions.getSessionById(sessionId);
      if (session?.type === "demo" && session.status !== "completed") {
        const remaining = this.repos.sessions
          .listSessionRigs(sessionId)
          .filter((sr) => sr.leftAt === null);
        if (remaining.length === 0) {
          this.repos.sessions.updateSession(sessionId, {
            status: "completed",
            endedAt: nowIso,
          });
        }
      }
    }

    return updatedRigs;
  }

  ingestTelemetryFrame(frame: TelemetryFrame): void {
    this.telemetryBuffer.set(frame.rigId, frame);
    if (this.telemetryTimer === null) {
      this.telemetryTimer = setTimeout(() => {
        this.flushTelemetry();
      }, this.telemetryFlushMs);
    }
  }

  flushTelemetry(): number {
    if (this.telemetryTimer !== null) {
      clearTimeout(this.telemetryTimer);
      this.telemetryTimer = null;
    }
    if (this.telemetryBuffer.size === 0) return 0;

    const frames = [...this.telemetryBuffer.values()];
    this.telemetryBuffer.clear();

    const bySession = new Map<string, { sessionId: string | null; frames: TelemetryFrame[] }>();
    for (const frame of frames) {
      const sessionId = this.repos.rigs.getRigById(frame.rigId)?.activeSessionId ?? null;
      const bucketKey = sessionId ?? "__none__";
      let bucket = bySession.get(bucketKey);
      if (!bucket) {
        bucket = { sessionId, frames: [] };
        bySession.set(bucketKey, bucket);
      }
      bucket.frames.push(frame);
    }

    const sentAtMs = this.now();
    for (const bucket of bySession.values()) {
      this.wsHub.broadcastLive(
        {
          type: "telemetry.batch",
          frames: bucket.frames,
          sentAtMs,
        },
        { sessionId: bucket.sessionId },
      );
    }
    return frames.length;
  }

  persistAndBroadcastLap(input: {
    id?: string;
    sessionId: string;
    rigId: string;
    driverId?: string | null;
    sim: SimId;
    trackSlug: string;
    carSlug: string;
    carClass?: string | null;
    lapNumber: number;
    lapTimeMs: number;
    sectorTimesMs?: number[];
    isValid: boolean;
    invalidReason?: string | null;
    verifiedContent?: boolean;
    fixedSetup?: boolean;
    assistsUsed?: string[];
    isEventGuest?: boolean;
    recordedAt?: string;
  }): LapRecord {
    const existing = input.id ? this.repos.laps.getLapById(input.id) : null;
    if (existing) {
      // Idempotent duplicate delivery: do not re-broadcast or re-trigger hooks.
      return existing;
    }

    const driver = input.driverId
      ? this.repos.drivers.getDriverById(input.driverId)
      : null;
    const validDriverId = driver ? driver.id : null;
    const isEventGuest = Boolean(input.isEventGuest || driver?.isEventGuest);

    const record = this.repos.laps.createLap({
      id: input.id,
      sessionId: input.sessionId,
      rigId: input.rigId,
      driverId: validDriverId,
      sim: input.sim,
      trackSlug: input.trackSlug,
      carSlug: input.carSlug,
      carClass: input.carClass ?? null,
      lapNumber: input.lapNumber,
      lapTimeMs: input.lapTimeMs,
      sectorTimesMs: input.sectorTimesMs ?? [],
      isValid: input.isValid,
      invalidReason: input.invalidReason ?? null,
      verifiedContent: input.verifiedContent ?? false,
      fixedSetup: input.fixedSetup ?? false,
      assistsUsed: input.assistsUsed ?? [],
      isEventGuest,
      recordedAt: input.recordedAt ?? this.nowIso(),
    });

    const publicDriver: PublicDriver | null = driver ? toPublicDriver(driver) : null;

    const lapDto: Lap = {
      id: record.id,
      sessionId: record.sessionId,
      rigId: record.rigId,
      driverId: record.driverId,
      driverPublicId: publicDriver?.publicId ?? null,
      sim: record.sim,
      trackSlug: record.trackSlug,
      carSlug: record.carSlug,
      carClass: record.carClass ?? undefined,
      lapNumber: record.lapNumber,
      lapTimeMs: record.lapTimeMs,
      sectorTimesMs: record.sectorTimesMs,
      isValid: record.isValid,
      invalidReason: record.invalidReason,
      verifiedContent: record.verifiedContent,
      fixedSetup: record.fixedSetup,
      assistsUsed: record.assistsUsed,
      version: record.version,
      retracted: false,
      recordedAt: record.recordedAt,
      updatedAt: record.updatedAt,
    };

    this.wsHub.broadcastLive(
      {
        type: "lap.completed",
        lap: lapDto,
        driver: publicDriver,
      },
      {
        sessionId: record.sessionId,
        zone: this.getRigZone(record.rigId),
      },
    );

    if (this.onLapRecorded) {
      try {
        this.onLapRecorded(record);
      } catch {
        // Keep ingestion loop resilient to observer errors.
      }
    }

    if (!record.isEventGuest && this.hooks.onLapCompleted) {
      void Promise.resolve(this.hooks.onLapCompleted(record)).catch(() => {
        // Keep ingestion loop resilient to hook errors.
      });
    }

    return record;
  }

  handleRigMessage(
    rigId: string,
    msg: RigToServerMessage,
    remoteIp: string | null = null,
  ): void {
    const rig = this.repos.rigs.getRigById(rigId);
    if (!rig) return;

    const nowIso = this.nowIso();

    switch (msg.type) {
      case "rig.hello": {
        const meta = this.getOrCreateMeta(rigId);
        meta.agentVersion = msg.agentVersion;
        meta.hostname = msg.hostname ?? meta.hostname;
        meta.os = msg.os ?? meta.os;
        meta.simsAvailable = msg.simsAvailable;
        if (remoteIp) meta.ipAddress = remoteIp;
        meta.hardwareProfile = {
          hostname: msg.hostname ?? null,
          os: msg.os ?? null,
          simsAvailable: msg.simsAvailable,
        };

        const updated = this.repos.rigs.updateRig(rigId, {
          status: this.restoreStatusForRig(rig),
          lastSeenAt: nowIso,
        });
        if (updated) this.broadcastRigUpdated(updated);
        break;
      }

      case "rig.heartbeat": {
        const shouldAdoptStatus =
          (rig.status === "offline" || rig.status === "idle" || rig.status === "demo") &&
          !rig.activeSessionId &&
          (msg.status === "idle" || msg.status === "demo");
        const updated = this.repos.rigs.updateRig(rigId, {
          status: shouldAdoptStatus
            ? msg.status
            : rig.status === "offline"
              ? this.restoreStatusForRig(rig)
              : rig.status,
          activeSim: msg.activeSim !== undefined ? msg.activeSim : rig.activeSim,
          lastSeenAt: nowIso,
        });
        if (updated) this.broadcastRigUpdated(updated);
        break;
      }

      case "rig.check": {
        const updated = this.repos.rigs.updateRig(rigId, {
          rigCheckStatus: msg.result.status,
          rigCheck: msg.result,
          lastSeenAt: nowIso,
        });
        if (updated) this.broadcastRigUpdated(updated);
        break;
      }

      case "rig.telemetry": {
        // Reject cross-rig telemetry spoofing.
        if (msg.frame.rigId !== rigId) return;
        this.ingestTelemetryFrame(msg.frame);
        break;
      }

      case "rig.lap_completed": {
        // Reject cross-rig lap spoofing.
        if (msg.lap.rigId !== rigId) return;
        const sessionId = msg.sessionId ?? msg.lap.sessionId ?? rig.activeSessionId;
        if (!sessionId) return;

        const sessionRig = this.repos.sessions.getSessionRig(sessionId, rigId);
        const matchesActiveSession = sessionId === rig.activeSessionId;
        const hasActiveAssignment = Boolean(sessionRig && sessionRig.leftAt === null);
        if (!matchesActiveSession && !hasActiveAssignment) {
          return;
        }
        if (!this.repos.sessions.getSessionById(sessionId)) {
          return;
        }

        // Prefer server-authoritative driver assignment instead of trusting rig-supplied driverId.
        const driverId = matchesActiveSession
          ? (rig.activeDriverId ?? sessionRig?.driverId ?? null)
          : (sessionRig?.driverId ?? null);

        this.persistAndBroadcastLap({
          id: msg.lap.id,
          sessionId,
          rigId,
          driverId,
          sim: msg.lap.sim,
          trackSlug: msg.lap.trackSlug,
          carSlug: msg.lap.carSlug,
          carClass: msg.lap.carClass ?? null,
          lapNumber: msg.lap.lapNumber,
          lapTimeMs: msg.lap.lapTimeMs,
          sectorTimesMs: msg.lap.sectorTimesMs,
          isValid: msg.lap.isValid,
          invalidReason: msg.lap.invalidReason ?? null,
          verifiedContent: msg.lap.verifiedContent,
          fixedSetup: msg.lap.fixedSetup,
          assistsUsed: msg.lap.assistsUsed,
          recordedAt: msg.lap.recordedAt,
        });
        break;
      }

      case "rig.incident": {
        const sessionId = msg.incident.sessionId ?? rig.activeSessionId ?? null;
        this.wsHub.broadcastLive(
          {
            type: "incident.recorded",
            incident: { ...msg.incident, rigId, sessionId },
          },
          { sessionId, zone: rig.zone },
        );
        break;
      }

      case "rig.session_state": {
        let nextStatus = rig.status;
        // Keep server-authoritative waiting_start until staff or auto-start triggers the clock.
        if (rig.status === "waiting_start" && msg.state === "running") {
          nextStatus = "waiting_start";
        } else if (msg.state === "idle" && rig.status === "demo") {
          nextStatus = "idle";
        } else if (rig.status === "offline") {
          nextStatus = msg.state === "offline" ? "offline" : this.restoreStatusForRig(rig);
        }

        const updated = this.repos.rigs.updateRig(rigId, {
          status: nextStatus,
          activeSim: msg.sim !== undefined ? msg.sim : rig.activeSim,
          lastSeenAt: nowIso,
        });
        if (updated) this.broadcastRigUpdated(updated);
        break;
      }

      case "rig.input_nav": {
        this.repos.rigs.updateRig(rigId, { lastSeenAt: nowIso });
        this.wsHub.broadcastLive(
          {
            type: "rig.input_nav",
            rigId,
            action: msg.action,
            ...(msg.source !== undefined ? { source: msg.source } : {}),
            timestampMs: msg.timestampMs,
          },
          { sessionId: rig.activeSessionId, zone: rig.zone },
        );
        break;
      }
    }
  }

  dispose(): void {
    if (this.telemetryTimer !== null) {
      clearTimeout(this.telemetryTimer);
      this.telemetryTimer = null;
    }
    this.telemetryBuffer.clear();
  }
}
