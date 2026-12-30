/**
 * Copyright (c) 2026 JBC Software Development LLC & OpenPit Contributors
 * SPDX-License-Identifier: MIT
 */
import { randomUUID } from "node:crypto";
import type {
  ChallengeAccessScope,
  ChallengeRecord,
  ChallengeStatus,
  CompetitionRepository,
  DriverRepository,
  LeaderboardRepository,
  LeagueEntryRecord,
  LeagueRecord,
  LeagueResultRecord,
  LeagueRoundRecord,
  LeagueRoundStage,
  LeagueStandingRow,
  RigRecord,
  RigRepository,
  SessionRecord,
  SessionRepository,
  SessionRigRecord,
  VenueRepository,
} from "@openpit/database";
import type { LeagueFormat, SimId, TrafficConfig } from "@openpit/protocol";
import { acAdapter, buildContentManagerJoinUri } from "@openpit/sim-adapters";
import { redactJoinUri } from "../dto.js";
import { AppError } from "../errors.js";
import type { WsHub } from "../ws/hub.js";
import { slugify } from "./leaderboard-events.js";
import type { RigCoordinator } from "./rig-coordinator.js";
import type {
  ExternalBundleResult,
  ServerSupervisor,
  StartLocalServerResult,
} from "./server-supervisor.js";

const MAX_CHALLENGE_DURATION_MS = 90 * 24 * 60 * 60 * 1000;

export const LEAGUE_ROUND_STAGES: readonly LeagueRoundStage[] = [
  "checkin",
  "practice",
  "qualifying",
  "heats",
  "mains",
  "feature",
  "complete",
];

// ---------------------------------------------------------------------------
// GroupSessionService
// ---------------------------------------------------------------------------

export interface HostGroupInput {
  title?: string | null;
  mode: "race_group" | "traffic";
  sim: SimId;
  trackSlug: string;
  carSlug: string;
  durationMinutes: number;
  rigIds: string[];
  driverIds?: Record<string, string | null | undefined>;
  zone?: string;
  startClockWhenReady?: boolean;
  fixedSetup?: boolean;
  assistsAllowed?: boolean;
  trafficConfig?: TrafficConfig | null;
  serverMode?: "external" | "local";
  serverHost?: string;
  httpPort?: number;
  password?: string;
  selfHosted?: boolean;
}

export interface GroupSessionServiceDeps {
  repos: {
    venue: VenueRepository;
    rigs: RigRepository;
    sessions: SessionRepository;
    drivers: DriverRepository;
  };
  coordinator: RigCoordinator;
  supervisor: ServerSupervisor;
  wsHub: WsHub;
  now?: () => number;
}

export class GroupSessionService {
  private readonly repos: GroupSessionServiceDeps["repos"];
  private readonly coordinator: RigCoordinator;
  private readonly supervisor: ServerSupervisor;
  private readonly wsHub: WsHub;
  private readonly now: () => number;

  constructor(deps: GroupSessionServiceDeps) {
    this.repos = deps.repos;
    this.coordinator = deps.coordinator;
    this.supervisor = deps.supervisor;
    this.wsHub = deps.wsHub;
    this.now = deps.now ?? Date.now;
  }

  private assertSelfHostAllowed(rigIds: string[]): void {
    const venuePolicy = this.repos.venue.getSettings().rigLauncherPolicy;
    if (venuePolicy === "locked_to_staff") {
      throw new AppError(
        "POLICY_DENIED",
        "Customer self-hosted group lobbies are disabled by venue policy",
        403,
      );
    }
    for (const rigId of rigIds) {
      const policy = this.coordinator.getRigPolicy(rigId);
      if (policy === "locked_to_staff") {
        throw new AppError(
          "POLICY_DENIED",
          `Rig ${rigId} is locked to staff control`,
          403,
        );
      }
    }
  }

  hostGroup(
    input: HostGroupInput,
    options: { source?: "staff" | "walkup"; isAdmin?: boolean } = {},
  ): {
    session: SessionRecord;
    rigs: RigRecord[];
    serverBundle?: ExternalBundleResult;
    localServer?: StartLocalServerResult;
  } {
    const source = options.source ?? "staff";
    const uniqueRigIds = [...new Set(input.rigIds)];
    if (uniqueRigIds.length === 0) {
      throw new AppError("NO_RIGS", "At least one rig is required for a group session", 400);
    }

    if (source === "walkup") {
      this.assertSelfHostAllowed(uniqueRigIds);
    }

    const serverMode = input.serverMode ?? "external";
    if (serverMode === "local" && !options.isAdmin) {
      throw new AppError(
        "FORBIDDEN",
        "Admin privileges required to start a local dedicated server",
        403,
      );
    }

    const maxClients = Math.max(2, uniqueRigIds.length + 2);
    let sessionId: string | undefined;
    let serverHost: string | null = input.serverHost ?? null;
    let serverPort: number | null = null;
    let joinUri: string | null = null;
    let serverBundle: ExternalBundleResult | undefined;
    let localServer: StartLocalServerResult | undefined;

    if (serverMode === "external") {
      serverBundle = this.supervisor.prepareExternalBundle({
        sim: input.sim,
        serverName: input.title ?? `OpenPit Group (${input.trackSlug})`,
        trackSlug: input.trackSlug,
        carSlugs: [input.carSlug],
        maxClients,
        serverHost: input.serverHost,
        httpPort: input.httpPort,
        password: input.password,
        trafficEnabled: input.mode === "traffic",
        trafficConfig: input.trafficConfig ?? undefined,
      });
      serverHost = serverBundle.serverHost;
      serverPort = serverBundle.udpPort;
      joinUri = serverBundle.joinUri;
    } else {
      sessionId = randomUUID();
      localServer = this.supervisor.startLocalServer({
        sessionId,
        sim: input.sim,
        serverName: input.title ?? `OpenPit Group (${input.trackSlug})`,
        trackSlug: input.trackSlug,
        carSlugs: [input.carSlug],
        maxClients,
        password: input.password,
        trafficEnabled: input.mode === "traffic",
        trafficConfig: input.trafficConfig ?? undefined,
      });
      if (!localServer.started) {
        throw new AppError(
          "LOCAL_SERVER_UNAVAILABLE",
          localServer.error ?? "Failed to start local dedicated server",
          503,
          { localServer },
        );
      }
      serverHost = input.serverHost ?? this.supervisor.getExternalHost();
      serverPort = localServer.instance.ports.udpPort;
      joinUri = localServer.instance.joinUri;
    }

    try {
      const launched = this.coordinator.launchSession({
        id: sessionId,
        type: "group",
        mode: input.mode,
        sim: input.sim,
        trackSlug: input.trackSlug,
        carSlug: input.carSlug,
        durationMinutes: input.durationMinutes,
        title: input.title ?? `Group ${input.trackSlug}`,
        zone: input.zone,
        startClockWhenReady: input.startClockWhenReady ?? false,
        synchronizedGroupStart: true,
        fixedSetup: input.fixedSetup,
        assistsAllowed: input.assistsAllowed,
        trafficConfig: input.trafficConfig ?? null,
        serverMode,
        serverHost,
        serverPort,
        joinUri,
        serverConfig: {
          serverHost,
          httpPort:
            serverBundle?.httpPort ??
            localServer?.instance.ports.httpPort ??
            input.httpPort ??
            8081,
          udpPort: serverPort,
          selfHosted: Boolean(input.selfHosted),
        },
        rigAssignments: uniqueRigIds.map((rigId) => ({
          rigId,
          driverId: source === "walkup" ? null : (input.driverIds?.[rigId] ?? null),
          carSlug: input.carSlug,
        })),
        source,
      });
      return {
        session: launched.session,
        rigs: launched.rigs,
        ...(serverBundle ? { serverBundle } : {}),
        ...(localServer ? { localServer } : {}),
      };
    } catch (err) {
      if (localServer?.started) {
        this.supervisor.stopInstance(localServer.instance.id);
      }
      throw err;
    }
  }

  joinGroup(
    sessionId: string,
    input: { rigId: string; driverId?: string | null; carSlug?: string },
    source: "staff" | "walkup" = "staff",
  ): { session: SessionRecord; rig: RigRecord } {
    const session = this.repos.sessions.getSessionById(sessionId);
    if (!session || session.type !== "group") {
      throw new AppError("GROUP_NOT_FOUND", `Group session ${sessionId} not found`, 404);
    }
    const rig = this.repos.rigs.getRigById(input.rigId);
    if (!rig) {
      throw new AppError("RIG_NOT_FOUND", `Rig ${input.rigId} not found`, 404);
    }
    if (source === "walkup") {
      this.assertSelfHostAllowed([rig.id]);
    }
    if (session.status === "completed" || session.status === "cancelled") {
      throw new AppError("GROUP_CLOSED", `Group session ${sessionId} is ${session.status}`, 409);
    }
    if (
      rig.activeSessionId &&
      rig.activeSessionId !== session.id &&
      (rig.status === "running" || rig.status === "waiting_start" || rig.status === "paused")
    ) {
      throw new AppError("RIG_BUSY", `Rig ${rig.id} is busy in another session`, 409);
    }
    if (input.driverId && !this.repos.drivers.getDriverById(input.driverId)) {
      throw new AppError("DRIVER_NOT_FOUND", `Driver ${input.driverId} not found`, 404);
    }

    const nowMs = this.now();
    const nowIso = new Date(nowMs).toISOString();
    const carSlug = input.carSlug ?? session.carSlug;
    const effectiveDriverId = source === "walkup" ? null : (input.driverId ?? null);

    this.repos.sessions.assignRig({
      sessionId: session.id,
      rigId: rig.id,
      driverId: effectiveDriverId,
      carSlug,
      assignedAt: nowIso,
    });

    const isRunning = session.status === "running";
    const peerRig = this.repos.rigs
      .listRigs()
      .find((r) => r.activeSessionId === session.id && r.clockEndsAt);
    const clockEndsAt = isRunning
      ? (peerRig?.clockEndsAt ?? new Date(nowMs + session.durationMinutes * 60_000).toISOString())
      : null;

    const updatedRig = this.repos.rigs.updateRig(rig.id, {
      status: isRunning ? "running" : "waiting_start",
      activeSim: session.sim,
      activeSessionId: session.id,
      activeDriverId: effectiveDriverId,
      clockStartedAt: isRunning ? (session.startedAt ?? nowIso) : null,
      clockEndsAt,
      clockWaitingSince: isRunning ? null : nowIso,
      pausedAt: null,
      remainingMsOnPause: null,
    })!;

    const serverHost =
      typeof session.serverConfig?.serverHost === "string"
        ? session.serverConfig.serverHost
        : this.supervisor.getExternalHost();
    const serverPort =
      typeof session.serverConfig?.udpPort === "number" ? session.serverConfig.udpPort : null;
    const driverDisplayName = effectiveDriverId
      ? (this.repos.drivers.getDriverById(effectiveDriverId)?.displayName ?? null)
      : null;

    this.wsHub.sendToRig(rig.id, {
      type: "rig.launch",
      sessionId: session.id,
      sim: session.sim,
      trackSlug: session.trackSlug,
      carSlug,
      sessionMode: session.mode,
      durationMinutes: session.durationMinutes,
      serverHost,
      serverPort,
      joinUri: session.joinUri,
      driverDisplayName,
      trafficConfig: session.trafficConfig,
    });

    if (isRunning && clockEndsAt) {
      this.wsHub.sendToRig(rig.id, {
        type: "rig.start_clock",
        sessionId: session.id,
        clockStartedAt: session.startedAt ?? nowIso,
        clockEndsAt,
      });
    }

    this.coordinator.broadcastRigUpdated(updatedRig);
    return { session, rig: updatedRig };
  }

  rejoinRig(
    rigId: string,
    sessionId: string,
    source: "staff" | "walkup" = "staff",
  ): { session: SessionRecord; rig: RigRecord } {
    if (source === "walkup") {
      this.assertSelfHostAllowed([rigId]);
    }
    const prev = this.repos.sessions.getSessionRig(sessionId, rigId);
    if (!prev && source === "walkup") {
      throw new AppError(
        "NOT_IN_GROUP",
        `Rig ${rigId} has no prior seat in group session ${sessionId}`,
        404,
      );
    }
    return this.joinGroup(
      sessionId,
      {
        rigId,
        driverId: prev?.driverId ?? null,
        carSlug: prev?.carSlug,
      },
      source,
    );
  }

  makePublicRemoteJoin(
    sessionId: string,
    input: {
      enabled: boolean;
      remoteSeats?: number;
      serverHost?: string;
      httpPort?: number;
      password?: string;
    },
  ): SessionRecord {
    const session = this.repos.sessions.getSessionById(sessionId);
    if (!session || session.type !== "group") {
      throw new AppError("GROUP_NOT_FOUND", `Group session ${sessionId} not found`, 404);
    }

    const host =
      input.serverHost ??
      (typeof session.serverConfig?.serverHost === "string"
        ? session.serverConfig.serverHost
        : this.supervisor.getExternalHost());
    const httpPort =
      input.httpPort ??
      (typeof session.serverConfig?.httpPort === "number"
        ? session.serverConfig.httpPort
        : 8081);

    let effectivePassword = input.password;
    if (effectivePassword === undefined && session.joinUri) {
      try {
        const parsed = new URL(session.joinUri);
        const existingPassword = parsed.searchParams.get("password");
        if (existingPassword !== null && existingPassword.length > 0) {
          effectivePassword = existingPassword;
        }
      } catch {
        // Ignore unparseable legacy joinUri values.
      }
    }

    let joinUri = session.joinUri;
    if (session.sim === "ac") {
      joinUri = acAdapter.buildLaunchUri({
        sim: "ac",
        trackSlug: session.trackSlug,
        carSlug: session.carSlug,
        sessionMode: session.mode,
        durationMinutes: session.durationMinutes,
        serverHost: host,
        httpPort,
        password: effectivePassword,
      });
      // Ensure Content Manager quick-join URI format even if adapter evolves.
      if (!joinUri.startsWith("acmanager://")) {
        joinUri = buildContentManagerJoinUri(host, httpPort, effectivePassword);
      }
    }

    const updated = this.repos.sessions.updateSession(session.id, {
      isPublicRemoteJoin: input.enabled,
      remoteSeats: input.remoteSeats ?? session.remoteSeats,
      joinUri,
      serverConfig: {
        ...(session.serverConfig ?? {}),
        serverHost: host,
        httpPort,
      },
    })!;
    return updated;
  }

  generateBundle(
    sessionId: string,
    overrides?: { serverHost?: string; httpPort?: number; udpPort?: number; password?: string },
  ): ExternalBundleResult {
    const session = this.repos.sessions.getSessionById(sessionId);
    if (!session || session.type !== "group") {
      throw new AppError("GROUP_NOT_FOUND", `Group session ${sessionId} not found`, 404);
    }
    const rigs = this.repos.sessions.listSessionRigs(session.id);
    const carSlugs = [...new Set([session.carSlug, ...rigs.map((r) => r.carSlug)])];
    return this.supervisor.prepareExternalBundle({
      sim: session.sim,
      serverName: session.title ?? `OpenPit Group (${session.trackSlug})`,
      trackSlug: session.trackSlug,
      carSlugs,
      maxClients: Math.max(2, rigs.length + session.remoteSeats),
      serverHost:
        overrides?.serverHost ??
        (typeof session.serverConfig?.serverHost === "string"
          ? session.serverConfig.serverHost
          : undefined),
      httpPort:
        overrides?.httpPort ??
        (typeof session.serverConfig?.httpPort === "number"
          ? session.serverConfig.httpPort
          : undefined),
      udpPort:
        overrides?.udpPort ??
        (typeof session.serverConfig?.udpPort === "number"
          ? session.serverConfig.udpPort
          : undefined),
      password: overrides?.password,
      trafficEnabled: session.mode === "traffic",
      trafficConfig: session.trafficConfig ?? undefined,
    });
  }

  listGroups(): SessionRecord[] {
    return this.repos.sessions.listSessions({ type: "group" });
  }

  getGroup(sessionId: string): { session: SessionRecord; rigs: SessionRigRecord[] } {
    const session = this.repos.sessions.getSessionById(sessionId);
    if (!session || session.type !== "group") {
      throw new AppError("GROUP_NOT_FOUND", `Group session ${sessionId} not found`, 404);
    }
    return { session, rigs: this.repos.sessions.listSessionRigs(sessionId) };
  }

  listPublicRemoteGroups() {
    return this.listGroups()
      .filter(
        (s) =>
          s.isPublicRemoteJoin &&
          s.status !== "completed" &&
          s.status !== "cancelled",
      )
      .map((s) => ({
        id: s.id,
        title: s.title,
        sim: s.sim,
        mode: s.mode,
        status: s.status,
        trackSlug: s.trackSlug,
        carSlug: s.carSlug,
        remoteSeats: s.remoteSeats,
        durationMinutes: s.durationMinutes,
        joinUri: redactJoinUri(s.joinUri),
        startedAt: s.startedAt,
      }));
  }
}

// ---------------------------------------------------------------------------
// ChallengeService
// ---------------------------------------------------------------------------

export interface CreateChallengeServiceInput {
  title: string;
  sim: SimId;
  trackSlug: string;
  carSlug: string;
  carClass?: string | null;
  startsAt: string;
  endsAt: string;
  accessScope?: ChallengeAccessScope;
  conditions?: Record<string, unknown>;
  rules?: Record<string, unknown>;
  prizesText?: string | null;
}

export interface ChallengeServiceDeps {
  repos: {
    competitions: CompetitionRepository;
    leaderboards: LeaderboardRepository;
  };
  coordinator: RigCoordinator;
  now?: () => number;
  onChallengeCompleted?: (challenge: ChallengeRecord) => void | Promise<void>;
}

export class ChallengeService {
  private readonly repos: ChallengeServiceDeps["repos"];
  private readonly coordinator: RigCoordinator;
  private readonly now: () => number;
  private readonly onChallengeCompleted?: (challenge: ChallengeRecord) => void | Promise<void>;

  constructor(deps: ChallengeServiceDeps) {
    this.repos = deps.repos;
    this.coordinator = deps.coordinator;
    this.now = deps.now ?? Date.now;
    this.onChallengeCompleted = deps.onChallengeCompleted;
  }

  private validateWindow(startsAt: string, endsAt: string): { startMs: number; endMs: number } {
    const startMs = Date.parse(startsAt);
    const endMs = Date.parse(endsAt);
    if (!Number.isFinite(startMs) || !Number.isFinite(endMs)) {
      throw new AppError("INVALID_WINDOW", "startsAt and endsAt must be valid ISO timestamps", 400);
    }
    if (endMs <= startMs) {
      throw new AppError("INVALID_WINDOW", "endsAt must be after startsAt", 400);
    }
    if (endMs - startMs > MAX_CHALLENGE_DURATION_MS) {
      throw new AppError("INVALID_DURATION", "Challenge duration cannot exceed 90 days", 400);
    }
    return { startMs, endMs };
  }

  private computeStatus(startMs: number, endMs: number, nowMs: number): ChallengeStatus {
    if (nowMs >= endMs) return "closed";
    if (nowMs >= startMs) return "active";
    return "draft";
  }

  createChallenge(input: CreateChallengeServiceInput): ChallengeRecord {
    const { startMs, endMs } = this.validateWindow(input.startsAt, input.endsAt);
    const nowMs = this.now();
    const createdAt = new Date(nowMs).toISOString();
    const status = this.computeStatus(startMs, endMs, nowMs);

    const baseSlug = `challenge-${slugify(input.title, "event")}`.slice(0, 56);
    const leaderboardSlug = this.repos.leaderboards.getBoardBySlug(baseSlug)
      ? `${baseSlug}-${randomUUID().slice(0, 8)}`
      : baseSlug;

    this.repos.leaderboards.createBoard({
      slug: leaderboardSlug,
      title: input.title,
      mode: "laps",
      orientation: "landscape",
      filters: {
        sim: input.sim,
        trackSlug: input.trackSlug,
        carSlug: input.carSlug,
        ...(input.carClass ? { carClass: input.carClass } : {}),
        from: input.startsAt,
        to: input.endsAt,
        includeEventGuests: false,
      },
      createdAt,
    });

    return this.repos.competitions.createChallenge({
      title: input.title,
      sim: input.sim,
      trackSlug: input.trackSlug,
      carSlug: input.carSlug,
      carClass: input.carClass ?? null,
      startsAt: input.startsAt,
      endsAt: input.endsAt,
      accessScope: input.accessScope ?? "both",
      conditions: input.conditions ?? {},
      rules: input.rules ?? {},
      prizesText: input.prizesText ?? null,
      status,
      leaderboardSlug,
      createdAt,
    });
  }

  updateChallenge(
    id: string,
    patch: Partial<CreateChallengeServiceInput> & { status?: ChallengeStatus },
  ): ChallengeRecord {
    const current = this.repos.competitions.getChallengeById(id);
    if (!current) {
      throw new AppError("CHALLENGE_NOT_FOUND", `Challenge ${id} not found`, 404);
    }
    const nextStarts = patch.startsAt ?? current.startsAt;
    const nextEnds = patch.endsAt ?? current.endsAt;
    this.validateWindow(nextStarts, nextEnds);

    const updated = this.repos.competitions.updateChallenge(id, {
      title: patch.title,
      carClass: patch.carClass,
      startsAt: nextStarts,
      endsAt: nextEnds,
      accessScope: patch.accessScope,
      conditions: patch.conditions,
      rules: patch.rules,
      prizesText: patch.prizesText,
      status: patch.status,
    })!;

    if (updated.leaderboardSlug) {
      const board = this.repos.leaderboards.getBoardBySlug(updated.leaderboardSlug);
      if (board) {
        const nextFilters = {
          ...board.filters,
          from: updated.startsAt,
          to: updated.endsAt,
        };
        if (updated.carClass) {
          nextFilters.carClass = updated.carClass;
        } else {
          delete nextFilters.carClass;
        }
        this.repos.leaderboards.updateBoard(board.id, {
          title: updated.title,
          filters: nextFilters,
        });
      }
    }

    if (current.status !== "closed" && updated.status === "closed" && this.onChallengeCompleted) {
      void Promise.resolve(this.onChallengeCompleted(updated)).catch(() => {
        // Keep challenge update resilient to hook errors.
      });
    }

    return updated;
  }

  listChallenges(status?: ChallengeStatus): ChallengeRecord[] {
    return this.repos.competitions.listChallenges(status);
  }

  getChallenge(id: string): ChallengeRecord {
    const challenge = this.repos.competitions.getChallengeById(id);
    if (!challenge) {
      throw new AppError("CHALLENGE_NOT_FOUND", `Challenge ${id} not found`, 404);
    }
    return challenge;
  }

  deleteChallenge(id: string): boolean {
    return this.repos.competitions.deleteChallenge(id);
  }

  tickSchedule(nowMs = this.now()): { openedIds: string[]; closedIds: string[] } {
    const openedIds: string[] = [];
    const closedIds: string[] = [];

    for (const challenge of this.repos.competitions.listChallenges()) {
      const startMs = Date.parse(challenge.startsAt);
      const endMs = Date.parse(challenge.endsAt);

      if (challenge.status !== "closed" && nowMs >= endMs) {
        const closed = this.repos.competitions.updateChallenge(challenge.id, { status: "closed" });
        closedIds.push(challenge.id);
        if (closed && this.onChallengeCompleted) {
          void Promise.resolve(this.onChallengeCompleted(closed)).catch(() => {
            // Keep scheduler resilient to hook errors.
          });
        }
      } else if (challenge.status === "draft" && nowMs >= startMs && nowMs < endMs) {
        this.repos.competitions.updateChallenge(challenge.id, { status: "active" });
        openedIds.push(challenge.id);
      }
    }

    return { openedIds, closedIds };
  }

  sendRigsIn(
    challengeId: string,
    rigIds: string[],
    options: { durationMinutes?: number; driverIds?: Record<string, string | null | undefined> } = {},
  ): { challenge: ChallengeRecord; session: SessionRecord; rigs: RigRecord[] } {
    const challenge = this.getChallenge(challengeId);
    if (challenge.status === "closed") {
      throw new AppError("CHALLENGE_CLOSED", `Challenge ${challengeId} is closed`, 409);
    }
    if (challenge.status !== "active") {
      throw new AppError(
        "CHALLENGE_NOT_ACTIVE",
        `Challenge ${challengeId} is not active yet`,
        409,
      );
    }

    const fixedSetup =
      typeof challenge.rules.fixedSetup === "boolean" ? challenge.rules.fixedSetup : true;
    const assistsAllowed =
      typeof challenge.rules.assistsAllowed === "boolean"
        ? challenge.rules.assistsAllowed
        : false;

    const launched = this.coordinator.launchSession({
      type: "challenge",
      mode: "hotlap",
      sim: challenge.sim,
      trackSlug: challenge.trackSlug,
      carSlug: challenge.carSlug,
      durationMinutes: options.durationMinutes ?? 15,
      title: challenge.title,
      startClockWhenReady: false,
      fixedSetup,
      assistsAllowed,
      rigAssignments: [...new Set(rigIds)].map((rigId) => ({
        rigId,
        driverId: options.driverIds?.[rigId] ?? null,
        carSlug: challenge.carSlug,
      })),
      source: "staff",
    });

    return {
      challenge,
      session: launched.session,
      rigs: launched.rigs,
    };
  }
}

// ---------------------------------------------------------------------------
// LeagueService
// ---------------------------------------------------------------------------

export interface LeagueServiceDeps {
  repos: {
    competitions: CompetitionRepository;
    drivers: DriverRepository;
    rigs: RigRepository;
  };
  now?: () => number;
  onRoundCompleted?: (
    league: LeagueRecord,
    round: LeagueRoundRecord,
    standings: PublicLeagueStandingRow[],
  ) => void | Promise<void>;
}

export interface PublicLeagueStandingRow {
  rank: number;
  driverPublicId: string;
  displayName: string;
  handle: string;
  points: number;
  roundsEntered: number;
  wins: number;
  podiums: number;
  bestLapMs: number | null;
}

export class LeagueService {
  private readonly repos: LeagueServiceDeps["repos"];
  private readonly now: () => number;
  private readonly onRoundCompleted?: LeagueServiceDeps["onRoundCompleted"];

  constructor(deps: LeagueServiceDeps) {
    this.repos = deps.repos;
    this.now = deps.now ?? Date.now;
    this.onRoundCompleted = deps.onRoundCompleted;
  }

  private nowIso(): string {
    return new Date(this.now()).toISOString();
  }

  createLeague(input: {
    name: string;
    sim: SimId;
    format: LeagueFormat;
    points?: number[];
    rules?: Record<string, unknown>;
    status?: string;
  }): LeagueRecord {
    return this.repos.competitions.createLeague({
      name: input.name,
      sim: input.sim,
      format: input.format,
      points: input.points,
      rules: input.rules,
      status: input.status ?? "active",
      createdAt: this.nowIso(),
    });
  }

  getLeague(leagueId: string): {
    league: LeagueRecord;
    entries: LeagueEntryRecord[];
    rounds: LeagueRoundRecord[];
    standings: LeagueStandingRow[];
  } {
    const league = this.repos.competitions.getLeagueById(leagueId);
    if (!league) {
      throw new AppError("LEAGUE_NOT_FOUND", `League ${leagueId} not found`, 404);
    }
    return {
      league,
      entries: this.repos.competitions.listLeagueEntries(leagueId),
      rounds: this.repos.competitions.listLeagueRounds(leagueId),
      standings: this.repos.competitions.computeStandings(leagueId),
    };
  }

  listLeagues(status?: string): LeagueRecord[] {
    return this.repos.competitions.listLeagues(status);
  }

  updateLeague(
    leagueId: string,
    patch: Partial<{
      name: string;
      format: LeagueFormat;
      points: number[];
      rules: Record<string, unknown>;
      status: string;
    }>,
  ): LeagueRecord {
    const updated = this.repos.competitions.updateLeague(leagueId, patch);
    if (!updated) {
      throw new AppError("LEAGUE_NOT_FOUND", `League ${leagueId} not found`, 404);
    }
    return updated;
  }

  deleteLeague(leagueId: string): boolean {
    return this.repos.competitions.deleteLeague(leagueId);
  }

  registerDriver(
    leagueId: string,
    input: { driverId: string; carSlug?: string | null; checkedIn?: boolean; seedOrder?: number | null },
  ): LeagueEntryRecord {
    this.getLeague(leagueId);
    if (!this.repos.drivers.getDriverById(input.driverId)) {
      throw new AppError("DRIVER_NOT_FOUND", `Driver ${input.driverId} not found`, 404);
    }
    return this.repos.competitions.addLeagueEntry({
      leagueId,
      driverId: input.driverId,
      carSlug: input.carSlug ?? null,
      checkedIn: input.checkedIn ?? false,
      seedOrder: input.seedOrder ?? null,
      createdAt: this.nowIso(),
    });
  }

  updateEntry(
    entryId: string,
    patch: { carSlug?: string | null; checkedIn?: boolean; heatNumber?: number | null; seedOrder?: number | null },
    expectedLeagueId?: string,
  ): LeagueEntryRecord {
    if (expectedLeagueId) {
      const owned = this.repos.competitions
        .listLeagueEntries(expectedLeagueId)
        .find((e) => e.id === entryId);
      if (!owned) {
        throw new AppError("ENTRY_NOT_FOUND", `League entry ${entryId} not found`, 404);
      }
    }
    const updated = this.repos.competitions.updateLeagueEntry(entryId, patch);
    if (!updated) {
      throw new AppError("ENTRY_NOT_FOUND", `League entry ${entryId} not found`, 404);
    }
    return updated;
  }

  removeEntry(entryId: string, expectedLeagueId?: string): boolean {
    if (expectedLeagueId) {
      const owned = this.repos.competitions
        .listLeagueEntries(expectedLeagueId)
        .find((e) => e.id === entryId);
      if (!owned) {
        return false;
      }
    }
    return this.repos.competitions.removeLeagueEntry(entryId);
  }

  splitHeats(
    leagueId: string,
    availableRigCount?: number,
  ): { heatCount: number; rigCount: number; heats: Record<number, LeagueEntryRecord[]> } {
    const { entries } = this.getLeague(leagueId);
    const rigCount = availableRigCount ?? this.repos.rigs.listRigs().length;
    if (!Number.isInteger(rigCount) || rigCount <= 0) {
      throw new AppError("NO_RIGS", "availableRigCount must be a positive integer", 400);
    }

    for (const entry of entries) {
      if (!entry.checkedIn && entry.heatNumber !== null) {
        this.repos.competitions.updateLeagueEntry(entry.id, { heatNumber: null });
      }
    }

    const checkedIn = entries
      .filter((e) => e.checkedIn)
      .sort((a, b) => {
        const seedA = a.seedOrder ?? Number.MAX_SAFE_INTEGER;
        const seedB = b.seedOrder ?? Number.MAX_SAFE_INTEGER;
        if (seedA !== seedB) return seedA - seedB;
        return a.createdAt.localeCompare(b.createdAt);
      });

    const heatCount = checkedIn.length === 0 ? 0 : Math.ceil(checkedIn.length / rigCount);
    const heats: Record<number, LeagueEntryRecord[]> = {};

    for (let i = 0; i < checkedIn.length; i++) {
      const heatNumber = (i % heatCount) + 1;
      const updated = this.repos.competitions.updateLeagueEntry(checkedIn[i]!.id, { heatNumber })!;
      if (!heats[heatNumber]) heats[heatNumber] = [];
      heats[heatNumber]!.push(updated);
    }

    return { heatCount, rigCount, heats };
  }

  createRound(
    leagueId: string,
    input: { roundNumber: number; name: string; trackSlug: string; carSlug?: string | null },
  ): LeagueRoundRecord {
    this.getLeague(leagueId);
    return this.repos.competitions.createLeagueRound({
      leagueId,
      roundNumber: input.roundNumber,
      name: input.name,
      trackSlug: input.trackSlug,
      carSlug: input.carSlug ?? null,
      stage: "checkin",
    });
  }

  advanceRoundStage(roundId: string, expectedLeagueId?: string): LeagueRoundRecord {
    const round = this.repos.competitions.getLeagueRoundById(roundId);
    if (!round || (expectedLeagueId && round.leagueId !== expectedLeagueId)) {
      throw new AppError("ROUND_NOT_FOUND", `League round ${roundId} not found`, 404);
    }

    const idx = LEAGUE_ROUND_STAGES.indexOf(round.stage);
    if (idx === -1 || idx >= LEAGUE_ROUND_STAGES.length - 1) {
      throw new AppError("ROUND_COMPLETE", `Round ${roundId} is already complete`, 409);
    }

    const nextStage = LEAGUE_ROUND_STAGES[idx + 1]!;
    const nowIso = this.nowIso();
    const updated = this.repos.competitions.updateLeagueRound(round.id, {
      stage: nextStage,
      startedAt: round.startedAt ?? nowIso,
      completedAt: nextStage === "complete" ? nowIso : null,
    })!;

    if (nextStage === "complete" && this.onRoundCompleted) {
      const league = this.repos.competitions.getLeagueById(round.leagueId);
      if (league) {
        const publicStandings = this.repos.competitions
          .computeStandings(league.id)
          .map(({ driverId: _driverId, ...pub }) => pub);
        void Promise.resolve(this.onRoundCompleted(league, updated, publicStandings)).catch(() => {
          // Keep stage advancement resilient to hook errors.
        });
      }
    }

    return updated;
  }

  private recalculateRoundPoints(
    league: LeagueRecord,
    roundId: string,
  ): { results: LeagueResultRecord[]; standings: LeagueStandingRow[] } {
    const current = this.repos.competitions.listLeagueResults({ roundId });
    const activeRows = current.filter((r) => !r.disqualified);
    const allHaveTotalTime =
      activeRows.length > 0 && activeRows.every((r) => r.totalTimeMs !== null);
    const allHaveBestLap =
      activeRows.length > 0 && activeRows.every((r) => r.bestLapMs !== null);

    const sorted = [...current].sort((a, b) => {
      if (a.disqualified !== b.disqualified) return a.disqualified ? 1 : -1;
      if (a.disqualified && b.disqualified) return a.position - b.position;
      if (allHaveTotalTime) {
        const effA = a.totalTimeMs! + Math.round(a.penaltySeconds * 1000);
        const effB = b.totalTimeMs! + Math.round(b.penaltySeconds * 1000);
        if (effA !== effB) return effA - effB;
      }
      if (allHaveBestLap && a.bestLapMs !== b.bestLapMs) {
        return a.bestLapMs! - b.bestLapMs!;
      }
      return a.position - b.position;
    });

    const updatedResults: LeagueResultRecord[] = [];
    for (let i = 0; i < sorted.length; i++) {
      const r = sorted[i]!;
      const position = i + 1;
      const pointsAwarded = r.disqualified ? 0 : (league.points[position - 1] ?? 0);
      updatedResults.push(
        this.repos.competitions.recordLeagueResult({
          id: r.id,
          roundId: r.roundId,
          leagueId: r.leagueId,
          driverId: r.driverId,
          position,
          bestLapMs: r.bestLapMs,
          totalTimeMs: r.totalTimeMs,
          penaltySeconds: r.penaltySeconds,
          disqualified: r.disqualified,
          pointsAwarded,
          stageLabel: r.stageLabel,
        }),
      );
    }

    return {
      results: updatedResults,
      standings: this.repos.competitions.computeStandings(league.id),
    };
  }

  recordResult(
    roundId: string,
    input: {
      driverId: string;
      position: number;
      bestLapMs?: number | null;
      totalTimeMs?: number | null;
      penaltySeconds?: number;
      disqualified?: boolean;
      stageLabel?: string | null;
    },
    expectedLeagueId?: string,
  ): { results: LeagueResultRecord[]; standings: LeagueStandingRow[] } {
    const round = this.repos.competitions.getLeagueRoundById(roundId);
    if (!round || (expectedLeagueId && round.leagueId !== expectedLeagueId)) {
      throw new AppError("ROUND_NOT_FOUND", `League round ${roundId} not found`, 404);
    }
    const league = this.repos.competitions.getLeagueById(round.leagueId)!;
    if (!this.repos.drivers.getDriverById(input.driverId)) {
      throw new AppError("DRIVER_NOT_FOUND", `Driver ${input.driverId} not found`, 404);
    }

    this.repos.competitions.recordLeagueResult({
      roundId: round.id,
      leagueId: league.id,
      driverId: input.driverId,
      position: input.position,
      bestLapMs: input.bestLapMs ?? null,
      totalTimeMs: input.totalTimeMs ?? null,
      penaltySeconds: input.penaltySeconds ?? 0,
      disqualified: input.disqualified ?? false,
      pointsAwarded: 0,
      stageLabel: input.stageLabel ?? round.stage,
    });

    return this.recalculateRoundPoints(league, round.id);
  }

  updateResultPenalty(
    roundId: string,
    driverId: string,
    patch: {
      position?: number;
      bestLapMs?: number | null;
      totalTimeMs?: number | null;
      penaltySeconds?: number;
      disqualified?: boolean;
      stageLabel?: string | null;
    },
    expectedLeagueId?: string,
  ): { results: LeagueResultRecord[]; standings: LeagueStandingRow[] } {
    const round = this.repos.competitions.getLeagueRoundById(roundId);
    if (!round || (expectedLeagueId && round.leagueId !== expectedLeagueId)) {
      throw new AppError("ROUND_NOT_FOUND", `League round ${roundId} not found`, 404);
    }
    const league = this.repos.competitions.getLeagueById(round.leagueId)!;
    const existing = this.repos.competitions
      .listLeagueResults({ roundId })
      .find((r) => r.driverId === driverId);
    if (!existing) {
      throw new AppError("RESULT_NOT_FOUND", `Result for driver ${driverId} not found`, 404);
    }

    this.repos.competitions.recordLeagueResult({
      id: existing.id,
      roundId: existing.roundId,
      leagueId: existing.leagueId,
      driverId: existing.driverId,
      position: patch.position ?? existing.position,
      bestLapMs: patch.bestLapMs !== undefined ? patch.bestLapMs : existing.bestLapMs,
      totalTimeMs: patch.totalTimeMs !== undefined ? patch.totalTimeMs : existing.totalTimeMs,
      penaltySeconds: patch.penaltySeconds ?? existing.penaltySeconds,
      disqualified: patch.disqualified ?? existing.disqualified,
      pointsAwarded: existing.pointsAwarded,
      stageLabel: patch.stageLabel !== undefined ? patch.stageLabel : existing.stageLabel,
    });

    return this.recalculateRoundPoints(league, round.id);
  }

  getPublicStandings(leagueId: string): {
    league: {
      id: string;
      name: string;
      sim: SimId;
      format: LeagueFormat;
      points: number[];
      status: string;
    };
    rounds: Array<{
      id: string;
      roundNumber: number;
      name: string;
      trackSlug: string;
      carSlug: string | null;
      stage: LeagueRoundStage;
      startedAt: string | null;
      completedAt: string | null;
    }>;
    standings: PublicLeagueStandingRow[];
  } {
    const { league, rounds, standings } = this.getLeague(leagueId);
    return {
      league: {
        id: league.id,
        name: league.name,
        sim: league.sim,
        format: league.format,
        points: league.points,
        status: league.status,
      },
      rounds: rounds.map((r) => ({
        id: r.id,
        roundNumber: r.roundNumber,
        name: r.name,
        trackSlug: r.trackSlug,
        carSlug: r.carSlug,
        stage: r.stage,
        startedAt: r.startedAt,
        completedAt: r.completedAt,
      })),
      standings: standings.map(({ driverId: _driverId, ...pub }) => pub),
    };
  }
}
