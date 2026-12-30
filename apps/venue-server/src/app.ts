/**
 * Copyright (c) 2026 JBC Software Development LLC & OpenPit Contributors
 * SPDX-License-Identifier: MIT
 */
import { existsSync } from "node:fs";
import type { DatabaseSync } from "node:sqlite";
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
} from "@openpit/database";
import { registerAuthPlugin } from "./auth/plugin.js";
import { AppError } from "./errors.js";
import { registerAuthRoutes } from "./routes/auth.js";
import { registerHealthRoutes } from "./routes/health.js";
import { registerPresetRoutes } from "./routes/presets.js";
import { registerRigRoutes } from "./routes/rigs.js";
import { registerSessionRoutes } from "./routes/sessions.js";
import { registerSimulatorRoutes } from "./routes/simulator.js";
import { RigCoordinator } from "./services/rig-coordinator.js";
import {
  ServerSupervisor,
  type ServerSupervisorOptions,
} from "./services/server-supervisor.js";
import { SimulatorManager } from "./services/simulator-manager.js";
import type { VenueServerHooks, VenueServerRepos } from "./types.js";
import { WsHub } from "./ws/hub.js";

export interface CreateVenueServerOptions {
  dbPath?: string;
  logger?: boolean;
  trustProxy?: boolean;
  secureCookies?: boolean;
  corsOrigins?: boolean | string[];
  staticDir?: string;
  autoStartTimeoutMs?: number;
  autoStartTickIntervalMs?: number;
  telemetryFlushMs?: number;
  supervisorOptions?: ServerSupervisorOptions;
  now?: () => number;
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
  const hooks: VenueServerHooks = { ...options.hooks };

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

  if (options.staticDir && existsSync(options.staticDir)) {
    await app.register(fastifyStatic, {
      root: options.staticDir,
      prefix: "/",
    });
  }

  registerAuthPlugin(app, repos, now);

  const wsHub = new WsHub(repos, now);
  const coordinator = new RigCoordinator({
    repos,
    wsHub,
    autoStartTimeoutMs: options.autoStartTimeoutMs,
    telemetryFlushMs: options.telemetryFlushMs,
    now,
    hooks,
  });
  const supervisor = new ServerSupervisor(options.supervisorOptions);
  const simulator = new SimulatorManager({
    repos,
    coordinator,
    wsHub,
    hooks,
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

  const autoStartIntervalMs = options.autoStartTickIntervalMs ?? 0;
  let tickTimer: ReturnType<typeof setInterval> | null = null;
  if (autoStartIntervalMs > 0) {
    tickTimer = setInterval(() => {
      try {
        coordinator.tickAutoStart(now());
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
    hooks,
    close,
  };
}
