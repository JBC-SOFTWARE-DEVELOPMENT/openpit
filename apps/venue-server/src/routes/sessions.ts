/**
 * Copyright (c) 2026 JBC Software Development LLC & OpenPit Contributors
 * SPDX-License-Identifier: MIT
 */
import { randomUUID } from "node:crypto";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import {
  SessionMode,
  SessionStatus,
  SessionType,
  SimId,
  TrafficConfigSchema,
} from "@openpit/protocol";
import { isStaffAuth, requireAdmin, requireRead, requireStaff } from "../auth/plugin.js";
import { redactJoinUri } from "../dto.js";
import { AppError } from "../errors.js";
import type { RigCoordinator } from "../services/rig-coordinator.js";
import type { ServerSupervisor } from "../services/server-supervisor.js";
import type { VenueServerRepos } from "../types.js";

const LaunchSessionBodySchema = z.object({
  type: SessionType.optional(),
  mode: SessionMode,
  sim: SimId,
  trackSlug: z.string().min(1),
  carSlug: z.string().min(1),
  durationMinutes: z.number().int().positive().max(480),
  presetId: z.string().min(1).nullable().optional(),
  title: z.string().max(120).nullable().optional(),
  zone: z.string().min(1).max(64).optional(),
  startClockWhenReady: z.boolean().optional(),
  synchronizedGroupStart: z.boolean().optional(),
  fixedSetup: z.boolean().optional(),
  assistsAllowed: z.boolean().optional(),
  trafficConfig: TrafficConfigSchema.nullable().optional(),
  serverMode: z.enum(["external", "local"]).nullable().optional(),
  serverHost: z.string().nullable().optional(),
  serverPort: z.number().int().positive().max(65535).nullable().optional(),
  joinUri: z.string().nullable().optional(),
  password: z.string().optional(),
  rigAssignments: z
    .array(
      z.object({
        rigId: z.string().min(1),
        driverId: z.string().min(1).nullable().optional(),
        carSlug: z.string().min(1).optional(),
      }),
    )
    .min(1),
});

const ServerBundleBodySchema = z.object({
  sim: SimId,
  serverName: z.string().trim().min(1).max(100),
  trackSlug: z.string().trim().min(1),
  trackLayout: z.string().optional(),
  carSlugs: z.array(z.string().min(1)).min(1),
  maxClients: z.number().int().min(1).max(64).default(12),
  serverHost: z.string().optional(),
  udpPort: z.number().int().min(1).max(65535).optional(),
  tcpPort: z.number().int().min(1).max(65535).optional(),
  httpPort: z.number().int().min(1).max(65535).optional(),
  pluginLocalPort: z.number().int().min(1).max(65535).optional(),
  pluginAddress: z.string().optional(),
  password: z.string().optional(),
  trafficEnabled: z.boolean().optional(),
  trafficConfig: TrafficConfigSchema.optional(),
});

const StartLocalServerBodySchema = ServerBundleBodySchema.extend({
  sessionId: z.string().min(1),
}).strict();

const EndSessionBodySchema = z.object({
  reason: z.string().max(200).default("ended"),
  showScoreCard: z.boolean().default(true),
});

export function registerSessionRoutes(
  app: FastifyInstance,
  deps: {
    repos: Pick<VenueServerRepos, "sessions" | "rigs">;
    coordinator: RigCoordinator;
    supervisor: ServerSupervisor;
  },
): void {
  const { repos, coordinator, supervisor } = deps;

  function serializeSession<T extends { joinUri: string | null }>(
    session: T,
    staffView: boolean,
  ): T {
    if (staffView) return session;
    return { ...session, joinUri: redactJoinUri(session.joinUri) };
  }

  app.get("/api/v1/sessions", { preHandler: requireRead }, async (request) => {
    const query = (request.query ?? {}) as Record<string, unknown>;
    const statusParsed =
      typeof query.status === "string" ? SessionStatus.safeParse(query.status) : null;
    const typeParsed = typeof query.type === "string" ? SessionType.safeParse(query.type) : null;
    const simParsed = typeof query.sim === "string" ? SimId.safeParse(query.sim) : null;
    const zone = typeof query.zone === "string" && query.zone.trim() ? query.zone.trim() : undefined;
    const staffView = isStaffAuth(request.auth);

    const sessions = repos.sessions
      .listSessions({
        status: statusParsed?.success ? statusParsed.data : undefined,
        type: typeParsed?.success ? typeParsed.data : undefined,
        sim: simParsed?.success ? simParsed.data : undefined,
        zone,
      })
      .map((session) => serializeSession(session, staffView));
    return { sessions };
  });

  app.get("/api/v1/sessions/:id", { preHandler: requireRead }, async (request, reply) => {
    const { id } = request.params as { id: string };
    const session = repos.sessions.getSessionById(id);
    if (!session) return reply.code(404).send({ error: "Session not found" });
    const staffView = isStaffAuth(request.auth);
    const rigs = repos.sessions.listSessionRigs(id).map((sr) => {
      if (staffView) return sr;
      const { driverId: _driverId, ...rest } = sr;
      return rest;
    });
    return { session: serializeSession(session, staffView), rigs };
  });

  app.post("/api/v1/sessions/launch", { preHandler: requireStaff }, async (request, reply) => {
    const body = LaunchSessionBodySchema.parse(request.body);
    const staffView = isStaffAuth(request.auth);

    if (body.serverMode === "local" && request.auth.kind !== "admin") {
      return reply
        .code(403)
        .send({ error: "Admin privileges required to start a local dedicated server" });
    }

    let sessionId: string | undefined = undefined;
    let serverHost = body.serverHost ?? null;
    let serverPort = body.serverPort ?? null;
    let joinUri = body.joinUri ?? null;
    let serverBundle: unknown = undefined;
    let localServer: ReturnType<ServerSupervisor["startLocalServer"]> | undefined = undefined;

    if (body.serverMode === "external") {
      const carSlugs = [
        ...new Set([
          body.carSlug,
          ...body.rigAssignments.map((a) => a.carSlug).filter((c): c is string => Boolean(c)),
        ]),
      ];
      const bundle = supervisor.prepareExternalBundle({
        sim: body.sim,
        serverName: body.title ?? `OpenPit ${body.trackSlug}`,
        trackSlug: body.trackSlug,
        carSlugs,
        maxClients: Math.max(2, body.rigAssignments.length),
        serverHost: body.serverHost ?? undefined,
        password: body.password,
        trafficEnabled: body.mode === "traffic",
        trafficConfig: body.trafficConfig ?? undefined,
      });
      serverHost = bundle.serverHost;
      serverPort = bundle.udpPort;
      joinUri = bundle.joinUri;
      serverBundle = bundle;
    } else if (body.serverMode === "local") {
      sessionId = randomUUID();
      const carSlugs = [
        ...new Set([
          body.carSlug,
          ...body.rigAssignments.map((a) => a.carSlug).filter((c): c is string => Boolean(c)),
        ]),
      ];
      localServer = supervisor.startLocalServer({
        sessionId,
        sim: body.sim,
        serverName: body.title ?? `OpenPit ${body.trackSlug}`,
        trackSlug: body.trackSlug,
        carSlugs,
        maxClients: Math.max(2, body.rigAssignments.length),
        password: body.password,
        trafficEnabled: body.mode === "traffic",
        trafficConfig: body.trafficConfig ?? undefined,
      });
      if (!localServer.started) {
        return reply.code(503).send({
          error: localServer.error ?? "Failed to start local dedicated server",
          localServer,
        });
      }
      serverHost = body.serverHost ?? supervisor.getExternalHost();
      serverPort = localServer.instance.ports.udpPort;
      joinUri = localServer.instance.joinUri;
    }

    let result;
    try {
      result = coordinator.launchSession({
        ...body,
        id: sessionId,
        serverHost,
        serverPort,
        joinUri,
        source: "staff",
      });
    } catch (err) {
      if (localServer?.started) {
        supervisor.stopInstance(localServer.instance.id);
      }
      throw err;
    }

    return reply.code(201).send({
      session: serializeSession(result.session, staffView),
      rigs: result.rigs.map((r) => coordinator.toRigDto(r, staffView)),
      autoStartDeadlineAt: result.autoStartDeadlineAt,
      preemptedRigIds: result.preemptedRigIds,
      ...(serverBundle ? { serverBundle } : {}),
      ...(localServer ? { localServer } : {}),
    });
  });

  app.post(
    "/api/v1/sessions/:id/start-clock",
    { preHandler: requireStaff },
    async (request) => {
      const { id } = request.params as { id: string };
      const staffView = isStaffAuth(request.auth);
      const rigs = coordinator.startGroupClock(id);
      return { rigs: rigs.map((r) => coordinator.toRigDto(r, staffView)) };
    },
  );

  app.post("/api/v1/sessions/:id/end", { preHandler: requireStaff }, async (request, reply) => {
    const { id } = request.params as { id: string };
    const session = repos.sessions.getSessionById(id);
    if (!session) return reply.code(404).send({ error: "Session not found" });
    const body = EndSessionBodySchema.parse(request.body ?? {});

    const activeRigs = repos.rigs.listRigs().filter((rig) => rig.activeSessionId === id);
    const endedRigIds: string[] = [];
    for (const rig of activeRigs) {
      coordinator.endSession(rig.id, body.reason, body.showScoreCard);
      endedRigIds.push(rig.id);
    }

    const updatedSession =
      repos.sessions.getSessionById(id)?.status === "completed"
        ? repos.sessions.getSessionById(id)
        : repos.sessions.updateSession(id, {
            status: "completed",
            endedAt: new Date().toISOString(),
          });

    return {
      session: updatedSession
        ? serializeSession(updatedSession, isStaffAuth(request.auth))
        : null,
      endedRigIds,
    };
  });

  app.post("/api/v1/servers/bundle", { preHandler: requireStaff }, async (request) => {
    const body = ServerBundleBodySchema.parse(request.body);
    return supervisor.prepareExternalBundle(body);
  });

  app.post(
    "/api/v1/servers/local/start",
    { preHandler: requireAdmin },
    async (request, reply) => {
      const raw = request.body as Record<string, unknown> | undefined;
      if (raw && typeof raw === "object" && "binaryPath" in raw) {
        throw new AppError(
          "INVALID_FIELD",
          "binaryPath cannot be specified over HTTP; configure OPENPIT_AC_SERVER_BIN on the server",
          400,
        );
      }
      const body = StartLocalServerBodySchema.parse(request.body);
      const result = supervisor.startLocalServer(body);
      if (!result.started) {
        return reply.code(503).send(result);
      }
      return reply.code(201).send(result);
    },
  );

  app.post(
    "/api/v1/servers/local/:id/stop",
    { preHandler: requireAdmin },
    async (request, reply) => {
      const { id } = request.params as { id: string };
      if (!supervisor.stopInstance(id)) {
        return reply.code(404).send({ error: "Server instance not found" });
      }
      return { ok: true, instance: supervisor.getInstance(id) };
    },
  );

  app.get("/api/v1/servers", { preHandler: requireStaff }, async () => {
    return { instances: supervisor.listInstances() };
  });
}
