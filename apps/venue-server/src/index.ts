/**
 * Copyright (c) 2026 JBC Software Development LLC & OpenPit Contributors
 * SPDX-License-Identifier: MIT
 */
import { pathToFileURL } from "node:url";
import { createVenueServer } from "./app.js";

export { createVenueServer, type CreateVenueServerOptions, type VenueServerInstance } from "./app.js";
export { AppError } from "./errors.js";
export {
  hashPassword,
  verifyPassword,
  generateToken,
  hashToken,
  generatePairingCode,
} from "./auth/crypto.js";
export {
  requireAdmin,
  requireStaff,
  requireRead,
  requireReadOrRig,
  requireRig,
  requireRigOrStaff,
  type AuthContext,
  type AuthKind,
} from "./auth/plugin.js";
export { WsHub, type LiveChannel, type LiveBroadcastMeta } from "./ws/hub.js";
export {
  RigCoordinator,
  DEFAULT_AUTO_START_TIMEOUT_MS,
  type LaunchSessionInput,
  type LaunchSessionResult,
} from "./services/rig-coordinator.js";
export {
  ServerSupervisor,
  type ServerSupervisorOptions,
  type ExternalBundleResult,
  type ManagedServerInstance,
  type StartLocalServerResult,
} from "./services/server-supervisor.js";
export {
  SimulatorManager,
  type StartSimulatorOptions,
  type SimulatorStatus,
} from "./services/simulator-manager.js";
export {
  OpenTrackService,
  parseGuestCsv,
  type CreateOpenTrackEventServiceInput,
  type OpenTrackPublicGuest,
  type OpenTrackPublicView,
} from "./services/open-track.js";
export {
  GroupSessionService,
  ChallengeService,
  LeagueService,
  LEAGUE_ROUND_STAGES,
  type HostGroupInput,
  type CreateChallengeServiceInput,
  type PublicLeagueStandingRow,
} from "./services/competitions.js";
export {
  broadcastLeaderboardInvalidation,
  clampPagination,
  slugify,
} from "./services/leaderboard-events.js";
export {
  WebhookDispatcher,
  DiscordNotifier,
  formatDiscordEmbed,
  formatLapTimeMs,
  maskDiscordWebhookUrl,
  redactPiiText,
  type WebhookEventType,
  type DeliveryResult,
} from "./services/webhooks.js";
export {
  FederationClient,
  computeBackoffSeconds,
  type FederationClientDeps,
  type FlushResult,
  type PullGlobalTimesFilter,
  type PullGlobalTimesResult,
} from "./services/federation-client.js";
export {
  VenueMcpServer,
  MCP_TOOL_DEFINITIONS,
  MCP_PROTOCOL_VERSION,
  APPROVAL_TTL_MS,
  redactAuditArgs,
  toSafeApprovalResponse,
} from "./mcp/server.js";
export {
  ContentSyncService,
  CONTENT_CATEGORIES,
  DEFAULT_CHUNK_BYTES,
  MAX_CHUNK_BYTES,
  type ContentSyncServiceOptions,
  type ContentSyncPlanResult,
  type ReadContentChunkParams,
  type ReadContentChunkResult,
} from "./services/content-sync.js";
export {
  RecapService,
  buildFfmpegRecapArgs,
  type BuildFfmpegRecapArgsInput,
  type EnqueueVenueRecapInput,
  type RecapFfmpegRunner,
  type RecapRenderInvocation,
  type RecapServiceOptions,
} from "./services/recap.js";
export type { VenueServerHooks, VenueServerRepos } from "./types.js";

async function main(): Promise<void> {
  const port = Number.parseInt(process.env.OPENPIT_PORT ?? process.env.PORT ?? "4100", 10);
  const host = process.env.OPENPIT_HOST ?? "0.0.0.0";
  const corsEnv = process.env.OPENPIT_CORS_ORIGINS?.trim();
  const corsOrigins = corsEnv
    ? corsEnv.split(",").map((s) => s.trim()).filter(Boolean)
    : false;

  const server = await createVenueServer({
    dbPath: process.env.OPENPIT_DB_PATH ?? "./data/openpit-venue.sqlite",
    logger: true,
    secureCookies: process.env.OPENPIT_SECURE_COOKIES === "true",
    trustProxy: process.env.OPENPIT_TRUST_PROXY === "true",
    corsOrigins,
    staticDir: process.env.OPENPIT_STATIC_DIR?.trim() || undefined,
    contentDir: process.env.OPENPIT_CONTENT_DIR?.trim() || undefined,
    recapOptions: {
      outputDir: process.env.OPENPIT_RECAP_DIR?.trim() || undefined,
      inputDir: process.env.OPENPIT_RECAP_INPUT_DIR?.trim() || undefined,
      ffmpegBin: process.env.OPENPIT_FFMPEG_BIN?.trim() || undefined,
    },
    autoStartTickIntervalMs: 1000,
    supervisorOptions: {
      externalHost: process.env.OPENPIT_PUBLIC_HOST ?? "127.0.0.1",
      acServerBinaryPath: process.env.OPENPIT_AC_SERVER_BIN?.trim() || undefined,
    },
  });

  const shutdown = async () => {
    await server.close();
    process.exit(0);
  };
  process.once("SIGINT", () => void shutdown());
  process.once("SIGTERM", () => void shutdown());

  await server.app.listen({ port, host });
}

const isEntrypoint =
  typeof process.argv[1] === "string" &&
  import.meta.url === pathToFileURL(process.argv[1]).href;

if (isEntrypoint) {
  main().catch((err) => {
    console.error("Failed to start OpenPit venue server:", err);
    process.exit(1);
  });
}
