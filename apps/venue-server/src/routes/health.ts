/**
 * Copyright (c) 2026 JBC Software Development LLC & OpenPit Contributors
 * SPDX-License-Identifier: MIT
 */
import type { FastifyInstance } from "fastify";
import type { SimulatorManager } from "../services/simulator-manager.js";
import { SERVER_VERSION } from "../types.js";
import type { WsHub } from "../ws/hub.js";

export function registerHealthRoutes(
  app: FastifyInstance,
  deps: { wsHub: WsHub; simulator: SimulatorManager; startedAtMs: number; now: () => number },
): void {
  app.get("/api/v1/health", async () => {
    const nowMs = deps.now();
    return {
      status: "ok",
      version: SERVER_VERSION,
      uptimeMs: Math.max(0, nowMs - deps.startedAtMs),
      timestamp: new Date(nowMs).toISOString(),
      connectedRigs: deps.wsHub.getConnectedRigIds().length,
      liveClients: deps.wsHub.getLiveClientCount(),
      simulatorActive: deps.simulator.getStatus().active,
    };
  });
}
