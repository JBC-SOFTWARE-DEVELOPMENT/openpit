/**
 * Copyright (c) 2026 JBC Software Development LLC & OpenPit Contributors
 * SPDX-License-Identifier: MIT
 */
import { existsSync } from "node:fs";
import { join, posix } from "node:path";
import type { DatabaseSync } from "node:sqlite";
import { fileURLToPath } from "node:url";
import Fastify, { type FastifyInstance } from "fastify";
import cookie from "@fastify/cookie";
import cors from "@fastify/cors";
import fastifyStatic from "@fastify/static";
import websocket from "@fastify/websocket";
import { ZodError } from "zod";
import {
  AuditRepository,
  CompetitionRepository,
  DriverRepository,
  FederationRepository,
  IntegrationRepository,
  LapRepository,
  LeaderboardRepository,
  openVenueDatabase,
  OpenTrackRepository,
  RigRepository,
  SessionRepository,
  TrafficRepository,
  VenueRepository,
  type LapRecord,
} from "@openpit/database";
import { toPublicDriver, type TrafficScoreEvent } from "@openpit/protocol";
import { registerAuthPlugin } from "./auth/plugin.js";
import { AppError } from "./errors.js";
import { VenueMcpServer } from "./mcp/server.js";
import { registerAuthRoutes } from "./routes/auth.js";
import { registerChallengeRoutes } from "./routes/challenges.js";
import { registerContentRoutes } from "./routes/content.js";
import { registerDriverRoutes } from "./routes/drivers.js";
import { registerFederationRoutes } from "./routes/federation.js";
import { registerGroupRoutes } from "./routes/groups.js";
import { registerHealthRoutes } from "./routes/health.js";
import { registerIntegrationRoutes } from "./routes/integrations.js";
import { registerLapRoutes } from "./routes/laps.js";
import { registerLeaderboardRoutes } from "./routes/leaderboards.js";
import { registerLeagueRoutes } from "./routes/leagues.js";
import { registerMcpRoutes } from "./routes/mcp.js";
import { registerOpenTrackRoutes } from "./routes/open-track.js";
import { registerPresetRoutes } from "./routes/presets.js";
import { registerRecapRoutes } from "./routes/recaps.js";
import { registerRigRoutes } from "./routes/rigs.js";
import { registerSessionRoutes } from "./routes/sessions.js";
import { registerSimulatorRoutes } from "./routes/simulator.js";
import { registerVenueRoutes, type RegisteredRouteMeta } from "./routes/venue.js";
import {
  ChallengeService,
  GroupSessionService,
  LeagueService,
} from "./services/competitions.js";
import { ContentSyncService } from "./services/content-sync.js";
import { FederationClient } from "./services/federation-client.js";
import { broadcastLeaderboardInvalidation } from "./services/leaderboard-events.js";
import { OpenTrackService } from "./services/open-track.js";
import { RecapService, type RecapServiceOptions } from "./services/recap.js";
import { RigCoordinator } from "./services/rig-coordinator.js";
import {
  ServerSupervisor,
  type ServerSupervisorOptions,
} from "./services/server-supervisor.js";
import { SimulatorManager } from "./services/simulator-manager.js";
import { DiscordNotifier, WebhookDispatcher } from "./services/webhooks.js";
import type { VenueServerHooks, VenueServerRepos } from "./types.js";
import { WsHub } from "./ws/hub.js";

const DEFAULT_WEB_DIST_PATH = fileURLToPath(new URL("../../web/dist", import.meta.url));
const STATIC_ASSET_EXT_RE =
  /\.(?:js|mjs|cjs|css|map|png|jpe?g|gif|webp|svg|ico|woff2?|ttf|eot|otf|json|wasm|txt|xml|mp4|webm|mp3)$/i;

export interface CreateVenueServerOptions {
  dbPath?: string;
  logger?: boolean;
  trustProxy?: boolean;
  secureCookies?: boolean;
  corsOrigins?: boolean | string[];
  staticDir?: string;
  webDistPath?: string;
  contentDir?: string;
  recapOptions?: RecapServiceOptions;
  autoStartTimeoutMs?: number;
  autoStartTickIntervalMs?: number;
  telemetryFlushMs?: number;
  supervisorOptions?: ServerSupervisorOptions;
  now?: () => number;
  fetchFn?: typeof fetch;
  hooks?: VenueServerHooks;
}

export interface VenueServerInstance {
  app: FastifyInstance;
  db: DatabaseSync;
  repos: VenueServerRepos;
  wsHub: WsHub;
  coordinator: RigCoordinator;
  supervisor: ServerSupervisor;
  simulator: SimulatorManager;
  openTrack: OpenTrackService;
  groups: GroupSessionService;
  challenges: ChallengeService;
  leagues: LeagueService;
  webhooks: WebhookDispatcher;
  discord: DiscordNotifier;
  federation: FederationClient;
  mcp: VenueMcpServer;
  contentSync: ContentSyncService;
  recaps: RecapService;
  hooks: VenueServerHooks;
  close: () => Promise<void>;
}

export async function createVenueServer(
  options: CreateVenueServerOptions = {},
): Promise<VenueServerInstance> {
  const now = options.now ?? Date.now;
  const startedAtMs = now();
  const dbPath = options.dbPath ?? process.env.OPENPIT_DB_PATH ?? "./data/openpit-venue.sqlite";
  const secureCookies = options.secureCookies ?? false;

  const db = openVenueDatabase(dbPath);
  const repos: VenueServerRepos = {
    venue: new VenueRepository(db),
    rigs: new RigRepository(db),
    drivers: new DriverRepository(db),
    sessions: new SessionRepository(db),
    laps: new LapRepository(db),
    traffic: new TrafficRepository(db),
    openTrack: new OpenTrackRepository(db),
    competitions: new CompetitionRepository(db),
    leaderboards: new LeaderboardRepository(db),
    integrations: new IntegrationRepository(db),
    federation: new FederationRepository(db),
    audit: new AuditRepository(db),
  };

  const app = Fastify({
    logger: options.logger ?? false,
    trustProxy: options.trustProxy ?? false,
  });

  const registeredRoutes: RegisteredRouteMeta[] = [];
  app.addHook("onRoute", (routeOptions) => {
    const methods = Array.isArray(routeOptions.method)
      ? routeOptions.method
      : [routeOptions.method];
    for (const method of methods) {
      registeredRoutes.push({
        method: String(method),
        url: routeOptions.url,
      });
    }
  });

  app.setErrorHandler((err, _request, reply) => {
    if (err instanceof AppError) {
      return reply.code(err.statusCode).send({
        error: err.message,
        code: err.code,
        ...(err.details !== undefined ? { details: err.details } : {}),
      });
    }
    if (err instanceof ZodError) {
      return reply.code(400).send({
        error: "Validation failed",
        code: "VALIDATION_ERROR",
        issues: err.issues,
      });
    }
    const statusCode =
      typeof (err as { statusCode?: unknown }).statusCode === "number"
        ? (err as { statusCode: number }).statusCode
        : 500;
    if (statusCode >= 500) {
      app.log.error(err);
      return reply.code(500).send({ error: "Internal server error" });
    }
    return reply.code(statusCode).send({
      error: err instanceof Error ? err.message : "Request error",
    });
  });

  await app.register(cookie);
  await app.register(cors, {
    origin: options.corsOrigins ?? false,
    credentials: true,
  });
  await app.register(websocket);

  const rawStaticRoot = options.webDistPath ?? options.staticDir;
  const candidateStaticRoot = rawStaticRoot?.trim() || undefined;
  const staticRoot =
    candidateStaticRoot !== undefined
      ? candidateStaticRoot
      : existsSync(DEFAULT_WEB_DIST_PATH)
        ? DEFAULT_WEB_DIST_PATH
        : undefined;
  const hasStaticRoot = staticRoot !== undefined && existsSync(staticRoot);
  const hasStaticSpa = hasStaticRoot && existsSync(join(staticRoot, "index.html"));

  if (hasStaticRoot) {
    await app.register(fastifyStatic, {
      root: staticRoot,
      prefix: "/",
      wildcard: false,
    });
  }

  app.setNotFoundHandler((request, reply) => {
    const rawPath = (request.url ?? "/").split("?")[0] ?? "/";
    let decodedPath: string;
    try {
      decodedPath = decodeURIComponent(rawPath);
    } catch {
      return reply.code(404).send({
        error: `Route ${request.method}:${request.url} not found`,
        code: "NOT_FOUND",
      });
    }
    const lowerPath = decodedPath.replace(/\\/g, "/").toLowerCase();
    const hasTraversal = lowerPath.split("/").includes("..");
    const normalizedPath = posix.normalize(lowerPath);
    const isReservedPrefix =
      normalizedPath === "/api" ||
      normalizedPath.startsWith("/api/") ||
      normalizedPath === "/ws" ||
      normalizedPath.startsWith("/ws/") ||
      normalizedPath === "/mcp" ||
      normalizedPath.startsWith("/mcp/");
    const isStaticAssetRequest =
      normalizedPath.startsWith("/assets/") || STATIC_ASSET_EXT_RE.test(normalizedPath);
    const isBrowserNav = request.method === "GET" || request.method === "HEAD";

    if (
      hasStaticSpa &&
      isBrowserNav &&
      !hasTraversal &&
      !isReservedPrefix &&
      !isStaticAssetRequest
    ) {
      return reply.code(200).type("text/html; charset=utf-8").sendFile("index.html");
    }

    return reply.code(404).send({
      error: `Route ${request.method}:${request.url} not found`,
      code: "NOT_FOUND",
    });
  });

  registerAuthPlugin(app, repos, now);

  const userHooks: VenueServerHooks = { ...options.hooks };
  const webhooks = new WebhookDispatcher({
    repos: { integrations: repos.integrations },
    fetchFn: options.fetchFn,
    now,
  });
  const discord = new DiscordNotifier({
    repos: { integrations: repos.integrations },
    fetchFn: options.fetchFn,
    now,
  });
  const federation = new FederationClient({
    db,
    repos: {
      venue: repos.venue,
      federation: repos.federation,
      laps: repos.laps,
      drivers: repos.drivers,
    },
    fetchFn: options.fetchFn,
    now,
  });
  const notifiedTrafficRuns = new Set<string>();

  const handleIntegratedLapCompleted = (lap: LapRecord): void => {
    const driver = lap.driverId ? repos.drivers.getDriverById(lap.driverId) : null;
    try {
      federation.enqueueLapUpsert(lap, driver);
    } catch {
      // Keep lap ingestion resilient to federation outbox errors.
    }

    if (lap.isEventGuest || driver?.isEventGuest) {
      return;
    }

    const publicDriver = driver ? toPublicDriver(driver) : null;
    const basePayload: Record<string, unknown> = {
      lapId: lap.id,
      sessionId: lap.sessionId,
      rigId: lap.rigId,
      sim: lap.sim,
      trackSlug: lap.trackSlug,
      carSlug: lap.carSlug,
      carClass: lap.carClass,
      lapNumber: lap.lapNumber,
      lapTimeMs: lap.lapTimeMs,
      sectorTimesMs: lap.sectorTimesMs,
      isValid: lap.isValid,
      verifiedContent: lap.verifiedContent,
      fixedSetup: lap.fixedSetup,
      assistsUsed: lap.assistsUsed,
      recordedAt: lap.recordedAt,
      ...(publicDriver ? { driver: publicDriver } : {}),
    };

    void webhooks.dispatch("lap.completed", basePayload, { isEventGuest: false }).catch(() => {
      // Keep ingestion resilient to outbound webhook failures.
    });

    if (lap.isValid) {
      const priorComboLaps = repos.laps
        .listLaps({
          sim: lap.sim,
          trackSlug: lap.trackSlug,
          carSlug: lap.carSlug,
          isValid: true,
        })
        .filter((other) => other.id !== lap.id && !other.isEventGuest);

      const bestOverall = priorComboLaps.reduce<number>(
        (min, other) => Math.min(min, other.lapTimeMs),
        Number.POSITIVE_INFINITY,
      );
      const isRecord = lap.lapTimeMs < bestOverall;

      let isPb = isRecord;
      if (lap.driverId) {
        const bestDriver = priorComboLaps
          .filter((other) => other.driverId === lap.driverId)
          .reduce<number>(
            (min, other) => Math.min(min, other.lapTimeMs),
            Number.POSITIVE_INFINITY,
          );
        isPb = lap.lapTimeMs < bestDriver;
      }

      if (isPb || isRecord) {
        const pbPayload = { ...basePayload, isPb: true, isRecord };
        void webhooks.dispatch("lap.pb", pbPayload, { isEventGuest: false }).catch(() => {
          // Keep ingestion resilient to outbound webhook failures.
        });
        void discord.notify("lap.pb", pbPayload, { isEventGuest: false }).catch(() => {
          // Keep ingestion resilient to outbound Discord failures.
        });
      }
    }
  };

  const handleIntegratedLapUpdated = (lap: LapRecord): void => {
    const driver = lap.driverId ? repos.drivers.getDriverById(lap.driverId) : null;
    try {
      federation.enqueueLapUpsert(lap, driver);
    } catch {
      // Keep Lap Editor resilient to federation outbox errors.
    }
  };

  const handleIntegratedTrafficEvent = (event: TrafficScoreEvent): void => {
    const run = repos.traffic.listRuns({ sessionId: event.sessionId, rigId: event.rigId })[0];
    if (!run || run.isEventGuest || !run.isValid || event.totalScore <= 0) {
      return;
    }
    if (notifiedTrafficRuns.has(run.id)) {
      return;
    }
    const prevBest = repos.traffic
      .listRuns({ sim: run.sim, trackSlug: run.trackSlug, carSlug: run.carSlug, isValid: true })
      .filter((other) => other.id !== run.id && !other.isEventGuest)
      .reduce<number>((max, other) => Math.max(max, other.score), 0);

    if (event.totalScore <= prevBest) {
      return;
    }
    notifiedTrafficRuns.add(run.id);

    const driver = run.driverId ? repos.drivers.getDriverById(run.driverId) : null;
    if (driver?.isEventGuest) return;
    const publicDriver = driver ? toPublicDriver(driver) : null;
    const payload: Record<string, unknown> = {
      runId: run.id,
      sessionId: run.sessionId,
      rigId: run.rigId,
      sim: run.sim,
      trackSlug: run.trackSlug,
      carSlug: run.carSlug,
      score: event.totalScore,
      maxCombo: Math.max(run.maxCombo, event.combo),
      topSpeedKmh: Math.max(run.topSpeedKmh, event.speedKmh),
      ...(publicDriver ? { driver: publicDriver } : {}),
    };
    void webhooks.dispatch("traffic.high_score", payload, { isEventGuest: false }).catch(() => {
      // Keep simulation resilient to outbound webhook failures.
    });
    void discord.notify("traffic.high_score", payload, { isEventGuest: false }).catch(() => {
      // Keep simulation resilient to outbound Discord failures.
    });
  };

  const hooks: VenueServerHooks = {
    onLapCompleted: (lap) => {
      handleIntegratedLapCompleted(lap);
      return userHooks.onLapCompleted?.(lap);
    },
    onLapUpdated: (lap) => {
      handleIntegratedLapUpdated(lap);
      return userHooks.onLapUpdated?.(lap);
    },
    onTrafficEvent: (event) => {
      handleIntegratedTrafficEvent(event);
      return userHooks.onTrafficEvent?.(event);
    },
  };

  const wsHub = new WsHub(repos, now);
  let openTrack!: OpenTrackService;

  const coordinator = new RigCoordinator({
    repos,
    wsHub,
    autoStartTimeoutMs: options.autoStartTimeoutMs,
    telemetryFlushMs: options.telemetryFlushMs,
    now,
    hooks,
    onLapRecorded: (lap) => {
      openTrack.handleLapCompleted(lap);
      broadcastLeaderboardInvalidation(wsHub, repos.leaderboards, {
        sim: lap.sim,
        trackSlug: lap.trackSlug,
        carSlug: lap.carSlug,
      });
    },
  });
  const supervisor = new ServerSupervisor(options.supervisorOptions);
  const simulator = new SimulatorManager({
    repos,
    coordinator,
    wsHub,
    hooks,
    onTrafficRecorded: (event) => {
      openTrack.handleTrafficEvent(event);
      const run = repos.traffic.listRuns({ sessionId: event.sessionId, rigId: event.rigId })[0];
      broadcastLeaderboardInvalidation(wsHub, repos.leaderboards, {
        sim: run?.sim,
        trackSlug: run?.trackSlug,
        carSlug: run?.carSlug,
      });
    },
    now,
  });

  openTrack = new OpenTrackService({
    db,
    repos,
    coordinator,
    wsHub,
    now,
  });
  const groups = new GroupSessionService({
    repos,
    coordinator,
    supervisor,
    wsHub,
    now,
  });
  const challenges = new ChallengeService({
    repos,
    coordinator,
    now,
    onChallengeCompleted: (challenge) => {
      const board = challenge.leaderboardSlug
        ? repos.leaderboards.getBoardBySlug(challenge.leaderboardSlug)
        : null;
      const top = board ? repos.leaderboards.queryLeaderboard(board, { maxRows: 1 })[0] : undefined;
      const payload: Record<string, unknown> = {
        challengeId: challenge.id,
        title: challenge.title,
        sim: challenge.sim,
        trackSlug: challenge.trackSlug,
        carSlug: challenge.carSlug,
        ...(top ? { winnerHandle: top.driverHandle } : {}),
      };
      void webhooks.dispatch("challenge.completed", payload, { isEventGuest: false }).catch(() => {});
      void discord.notify("challenge.completed", payload, { isEventGuest: false }).catch(() => {});
    },
  });
  const leagues = new LeagueService({
    repos,
    now,
    onRoundCompleted: (league, round, standings) => {
      const payload: Record<string, unknown> = {
        leagueId: league.id,
        leagueName: league.name,
        roundId: round.id,
        roundNumber: round.roundNumber,
        roundName: round.name,
        sim: league.sim,
        trackSlug: round.trackSlug,
        carSlug: round.carSlug,
        standings: standings.slice(0, 10),
      };
      void webhooks
        .dispatch("league.round_complete", payload, { isEventGuest: false })
        .catch(() => {});
      void discord
        .notify("league.round_complete", payload, { isEventGuest: false })
        .catch(() => {});
    },
  });
  const mcp = new VenueMcpServer({
    repos: {
      venue: repos.venue,
      rigs: repos.rigs,
      drivers: repos.drivers,
      sessions: repos.sessions,
      leaderboards: repos.leaderboards,
      competitions: repos.competitions,
      audit: repos.audit,
    },
    coordinator,
    leagues,
    wsHub,
    now,
  });

  const contentSync = new ContentSyncService({
    contentDir: options.contentDir,
  });
  const recaps = new RecapService({
    ...options.recapOptions,
    now,
  });

  wsHub.setHandlers({
    onRigConnected: (rigId, remoteIp) => coordinator.handleRigConnected(rigId, remoteIp),
    onRigDisconnected: (rigId) => coordinator.handleRigDisconnected(rigId),
    onRigMessage: (rigId, msg, remoteIp) => coordinator.handleRigMessage(rigId, msg, remoteIp),
    getLauncherPolicy: (rigId) => coordinator.getRigPolicy(rigId),
    getRigZone: (rigId) => coordinator.getRigZone(rigId),
  });
  wsHub.registerRoutes(app);

  registerHealthRoutes(app, { wsHub, simulator, startedAtMs, now });
  registerAuthRoutes(app, { db, venue: repos.venue, secureCookies, now });
  registerRigRoutes(app, { repos, coordinator, wsHub, now });
  registerPresetRoutes(app, { rigs: repos.rigs, now });
  registerSessionRoutes(app, { repos, coordinator, supervisor });
  registerSimulatorRoutes(app, { simulator });
  registerOpenTrackRoutes(app, { openTrack });
  registerGroupRoutes(app, { groups, coordinator });
  registerChallengeRoutes(app, { challenges, coordinator });
  registerLeagueRoutes(app, { leagues });
  registerLapRoutes(app, { repos, openTrack, wsHub, hooks });
  registerLeaderboardRoutes(app, { repos, wsHub, now });
  registerDriverRoutes(app, { repos, now });
  registerIntegrationRoutes(app, { repos, webhooks, discord, now });
  registerFederationRoutes(app, { repos, federation, now });
  registerMcpRoutes(app, { repos, mcp });
  registerContentRoutes(app, { contentSync });
  registerRecapRoutes(app, { recaps });
  registerVenueRoutes(app, { db, repos, coordinator, registeredRoutes });

  const autoStartIntervalMs = options.autoStartTickIntervalMs ?? 0;
  let tickTimer: ReturnType<typeof setInterval> | null = null;
  if (autoStartIntervalMs > 0) {
    tickTimer = setInterval(() => {
      try {
        const currentMs = now();
        coordinator.tickAutoStart(currentMs);
        challenges.tickSchedule(currentMs);
      } catch {
        // Keep background tick resilient.
      }
    }, autoStartIntervalMs);
  }

  let closed = false;
  const close = async (): Promise<void> => {
    if (closed) return;
    closed = true;
    if (tickTimer !== null) {
      clearInterval(tickTimer);
      tickTimer = null;
    }
    recaps.dispose();
    simulator.dispose();
    coordinator.dispose();
    supervisor.dispose();
    wsHub.closeAll();
    await app.close();
    db.close();
  };

  return {
    app,
    db,
    repos,
    wsHub,
    coordinator,
    supervisor,
    simulator,
    openTrack,
    groups,
    challenges,
    leagues,
    webhooks,
    discord,
    federation,
    mcp,
    contentSync,
    recaps,
    hooks,
    close,
  };
}
