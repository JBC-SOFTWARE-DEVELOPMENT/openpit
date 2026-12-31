/**
 * Copyright (c) 2026 JBC Software Development LLC & OpenPit Contributors
 * SPDX-License-Identifier: MIT
 */
import type { FastifyInstance, FastifyRequest } from "fastify";
import type { WebSocket } from "ws";
import {
  RigToServerMessageSchema,
  type LiveBroadcastMessage,
  type RigLauncherPolicy,
  type RigToServerMessage,
  type ServerToRigMessage,
} from "@openpit/protocol";
import { hashToken } from "../auth/crypto.js";
import {
  extractBearerToken,
  isStaffAuth,
  resolveAuthFromRequest,
} from "../auth/plugin.js";
import { sanitizeLiveBroadcastMessage } from "../dto.js";
import { SERVER_VERSION, type VenueServerRepos } from "../types.js";

export type LiveChannel =
  | "all"
  | "rigs"
  | "telemetry"
  | "boards"
  | "open_track"
  | "ai";

const VALID_CHANNELS = new Set<LiveChannel>([
  "all",
  "rigs",
  "telemetry",
  "boards",
  "open_track",
  "ai",
]);

interface LiveClient {
  socket: WebSocket;
  channel: LiveChannel;
  sessionId: string | null;
  zone: string | null;
  isStaff: boolean;
  rigId: string | null;
}

export interface WsHubHandlers {
  onRigConnected?: (rigId: string, remoteIp: string | null) => void;
  onRigDisconnected?: (rigId: string) => void;
  onRigMessage?: (rigId: string, msg: RigToServerMessage, remoteIp: string | null) => void;
  getLauncherPolicy?: (rigId: string) => RigLauncherPolicy;
  getRigZone?: (rigId: string) => string | null;
}

export interface LiveBroadcastMeta {
  sessionId?: string | null;
  zone?: string | null;
}

function getMessageChannel(msg: LiveBroadcastMessage): LiveChannel {
  switch (msg.type) {
    case "rig.updated":
    case "rig.input_nav":
      return "rigs";
    case "telemetry.batch":
      return "telemetry";
    case "lap.completed":
    case "traffic.updated":
    case "leaderboard.invalidated":
    case "incident.recorded":
      return "boards";
    case "open_track.queue_updated":
      return "open_track";
    case "ai.approval_requested":
    case "ai.approval_resolved":
      return "ai";
  }
}

function extractRigToken(request: FastifyRequest): string | undefined {
  const headerToken = request.headers["x-rig-token"];
  if (typeof headerToken === "string" && headerToken.trim().length > 0) {
    return headerToken.trim();
  }
  if (Array.isArray(headerToken) && headerToken[0] && headerToken[0].trim().length > 0) {
    return headerToken[0].trim();
  }
  const bearer = extractBearerToken(request.headers);
  if (bearer) return bearer;
  const query = request.query as Record<string, unknown> | undefined;
  if (query && typeof query.token === "string" && query.token.trim().length > 0) {
    return query.token.trim();
  }
  return undefined;
}

function messageToString(raw: unknown): string {
  if (typeof raw === "string") return raw;
  if (Buffer.isBuffer(raw)) return raw.toString("utf8");
  if (raw instanceof ArrayBuffer) return Buffer.from(raw).toString("utf8");
  if (Array.isArray(raw)) {
    return Buffer.concat(raw.map((chunk) => (Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)))).toString(
      "utf8",
    );
  }
  return String(raw);
}

const WS_OPEN = 1;

export class WsHub {
  private readonly rigSockets = new Map<string, WebSocket>();
  private readonly liveClients = new Set<LiveClient>();
  private handlers: WsHubHandlers = {};

  constructor(
    private readonly repos: Pick<VenueServerRepos, "venue" | "rigs">,
    private readonly now: () => number = Date.now,
  ) {}

  setHandlers(handlers: WsHubHandlers): void {
    this.handlers = handlers;
  }

  registerRoutes(app: FastifyInstance): void {
    app.get(
      "/ws/rig",
      {
        websocket: true,
        preValidation: async (request, reply) => {
          const rawToken = extractRigToken(request);
          if (!rawToken) {
            reply.code(401).send({ error: "Missing rig token" });
            return;
          }
          const rig = this.repos.rigs.getRigByTokenHash(hashToken(rawToken));
          if (!rig) {
            reply.code(401).send({ error: "Invalid rig token" });
            return;
          }
          request.auth = {
            kind: "rig",
            id: rig.id,
            rigId: rig.id,
          };
        },
      },
      (socket, request) => {
        const rigId = request.auth.rigId;
        if (!rigId) {
          socket.close(4401, "unauthorized");
          return;
        }

        const remoteIp = request.ip ?? request.socket?.remoteAddress ?? null;
        const previous = this.rigSockets.get(rigId);
        if (previous && previous !== socket && previous.readyState === WS_OPEN) {
          previous.close(4000, "replaced");
        }
        this.rigSockets.set(rigId, socket);
        this.handlers.onRigConnected?.(rigId, remoteIp);

        const launcherPolicy =
          this.handlers.getLauncherPolicy?.(rigId) ??
          this.repos.venue.getSettings().rigLauncherPolicy;

        const welcome: ServerToRigMessage = {
          type: "server.welcome",
          rigId,
          serverVersion: SERVER_VERSION,
          launcherPolicy,
          serverTimeMs: this.now(),
        };
        if (socket.readyState === WS_OPEN) {
          socket.send(JSON.stringify(welcome));
        }

        socket.on("message", (raw: unknown) => {
          let decoded: unknown;
          try {
            decoded = JSON.parse(messageToString(raw));
          } catch {
            return;
          }
          const parsed = RigToServerMessageSchema.safeParse(decoded);
          if (!parsed.success) return;
          // Enforce rig identity pinning so a token cannot spoof another rig.
          if (parsed.data.rigId !== rigId) return;
          try {
            this.handlers.onRigMessage?.(rigId, parsed.data, remoteIp);
          } catch {
            // Keep WS handler resilient against unexpected per-message errors.
          }
        });

        const handleClose = () => {
          if (this.rigSockets.get(rigId) === socket) {
            this.rigSockets.delete(rigId);
            this.handlers.onRigDisconnected?.(rigId);
          }
        };

        socket.on("close", handleClose);
        socket.on("error", handleClose);
      },
    );

    app.get(
      "/ws/live",
      { websocket: true },
      (socket, request) => {
        const query = (request.query ?? {}) as Record<string, unknown>;
        const rawChannel = typeof query.channel === "string" ? query.channel : "all";
        const channel: LiveChannel = VALID_CHANNELS.has(rawChannel as LiveChannel)
          ? (rawChannel as LiveChannel)
          : "all";
        const sessionId =
          typeof query.sessionId === "string" && query.sessionId.trim().length > 0
            ? query.sessionId.trim()
            : null;
        const zone =
          typeof query.zone === "string" && query.zone.trim().length > 0
            ? query.zone.trim()
            : null;
        const queryToken =
          typeof query.token === "string" && query.token.trim().length > 0
            ? query.token.trim()
            : undefined;

        const auth = resolveAuthFromRequest(this.repos, {
          headers: request.headers,
          cookies: request.cookies,
          queryToken,
          nowMs: this.now(),
        });

        const client: LiveClient = {
          socket,
          channel,
          sessionId,
          zone,
          isStaff: isStaffAuth(auth),
          rigId: auth.kind === "rig" ? (auth.rigId ?? null) : null,
        };

        this.liveClients.add(client);

        const cleanup = () => {
          this.liveClients.delete(client);
        };
        socket.on("close", cleanup);
        socket.on("error", cleanup);
      },
    );
  }

  sendToRig(rigId: string, msg: ServerToRigMessage): boolean {
    const socket = this.rigSockets.get(rigId);
    if (!socket || socket.readyState !== WS_OPEN) {
      return false;
    }
    socket.send(JSON.stringify(msg));
    return true;
  }

  disconnectRig(rigId: string, code = 4401, reason = "token_revoked"): boolean {
    let disconnected = false;
    const socket = this.rigSockets.get(rigId);
    if (socket) {
      this.rigSockets.delete(rigId);
      try {
        socket.close(code, reason);
      } catch {
        // ignore close errors during revocation
      }
      this.handlers.onRigDisconnected?.(rigId);
      disconnected = true;
    }

    for (const client of [...this.liveClients]) {
      if (client.rigId !== rigId) continue;
      this.liveClients.delete(client);
      try {
        client.socket.close(code, reason);
      } catch {
        // ignore close errors during revocation
      }
      disconnected = true;
    }

    return disconnected;
  }

  isRigConnected(rigId: string): boolean {
    const socket = this.rigSockets.get(rigId);
    return socket !== undefined && socket.readyState === WS_OPEN;
  }

  getConnectedRigIds(): string[] {
    const ids: string[] = [];
    for (const [rigId, socket] of this.rigSockets) {
      if (socket.readyState === WS_OPEN) ids.push(rigId);
    }
    return ids;
  }

  getLiveClientCount(): number {
    return this.liveClients.size;
  }

  broadcastLive(msg: LiveBroadcastMessage, meta?: LiveBroadcastMeta): void {
    const msgChannel = getMessageChannel(msg);

    for (const client of this.liveClients) {
      if (client.socket.readyState !== WS_OPEN) {
        this.liveClients.delete(client);
        continue;
      }

      if (client.channel !== "all" && client.channel !== msgChannel) {
        continue;
      }

      if (msg.type === "rig.input_nav" && !client.isStaff && client.rigId !== msg.rigId) {
        continue;
      }

      if (client.sessionId) {
        if (msg.type === "lap.completed" && msg.lap.sessionId !== client.sessionId) continue;
        if (msg.type === "traffic.updated" && msg.event.sessionId !== client.sessionId) continue;
        if (msg.type === "incident.recorded" && msg.incident.sessionId !== client.sessionId) continue;
        if (msg.type === "rig.input_nav" && meta?.sessionId !== client.sessionId) continue;
        if (
          msg.type === "rig.updated" &&
          msg.rig.activeSessionId !== client.sessionId &&
          meta?.sessionId !== client.sessionId
        ) {
          continue;
        }
        if (msg.type === "telemetry.batch" && meta?.sessionId && meta.sessionId !== client.sessionId) {
          continue;
        }
      }

      let outgoingMsg: LiveBroadcastMessage = msg;
      if (client.zone) {
        if (msg.type === "rig.updated" && msg.rig.zone !== client.zone) continue;
        if (meta?.zone && meta.zone !== client.zone) continue;
        if (msg.type === "telemetry.batch" && this.handlers.getRigZone) {
          const filtered = msg.frames.filter(
            (frame) => this.handlers.getRigZone?.(frame.rigId) === client.zone,
          );
          if (filtered.length === 0) continue;
          outgoingMsg = { ...msg, frames: filtered };
        }
      }

      const sanitized = sanitizeLiveBroadcastMessage(outgoingMsg, client.isStaff);
      if (!sanitized) continue;

      client.socket.send(JSON.stringify(sanitized));
    }
  }

  closeAll(): void {
    for (const socket of this.rigSockets.values()) {
      try {
        socket.close(1001, "server shutdown");
      } catch {
        // ignore close errors during shutdown
      }
    }
    this.rigSockets.clear();

    for (const client of this.liveClients) {
      try {
        client.socket.close(1001, "server shutdown");
      } catch {
        // ignore close errors during shutdown
      }
    }
    this.liveClients.clear();
  }
}
