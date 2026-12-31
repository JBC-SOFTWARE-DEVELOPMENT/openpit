/**
 * Copyright (c) 2026 JBC Software Development LLC & OpenPit Contributors
 * SPDX-License-Identifier: MIT
 */
import { SimCapabilitiesSchema } from "@openpit/protocol";
import type { TrafficConfig } from "@openpit/protocol";
import { getCarsForSim } from "../catalog/cars.js";
import { getTracksForSim } from "../catalog/tracks.js";
import type {
  GeneratedFile,
  LaunchRequest,
  ServerBundleConfig,
  ServerEntry,
  SimAdapter,
} from "../types.js";

const AC_STEAM_APP_ID = 244210;

/**
 * Strip CR, LF, and ASCII control characters to prevent INI section/key injection.
 */
export function sanitizeIniValue(value: string): string {
  return value.replace(/[\r\n\x00-\x1f\x7f]/g, "");
}

function sanitizeCarSlug(value: string): string {
  return sanitizeIniValue(value).replace(/;/g, "").trim();
}

function toInt(value: number | undefined, fallback: number): number {
  if (typeof value !== "number" || !Number.isFinite(value)) {
    return fallback;
  }
  return Math.trunc(value);
}

function validatePort(port: number, label = "port"): number {
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new RangeError(`Invalid ${label}: ${port}`);
  }
  return port;
}

function resolvePort(port: number | undefined, fallback: number, label: string): number {
  if (port === undefined) {
    return fallback;
  }
  return validatePort(port, label);
}

function clampAssistMode(value: number | undefined, fallback: 0 | 1 | 2): 0 | 1 | 2 {
  const raw = toInt(value, fallback);
  return Math.min(2, Math.max(0, raw)) as 0 | 1 | 2;
}

function toBoolInt(value: boolean | undefined, fallback: boolean): number {
  return (value ?? fallback) ? 1 : 0;
}

function formatIni(sections: Array<[string, Array<[string, string | number]>]>): string {
  const lines: string[] = [];
  for (let i = 0; i < sections.length; i++) {
    const [header, pairs] = sections[i]!;
    if (i > 0) {
      lines.push("");
    }
    lines.push(`[${sanitizeIniValue(header)}]`);
    for (const [key, value] of pairs) {
      const rendered = typeof value === "number" ? String(value) : sanitizeIniValue(value);
      lines.push(`${sanitizeIniValue(key)}=${rendered}`);
    }
  }
  return `${lines.join("\n")}\n`;
}

export function generateAcServerCfgIni(config: ServerBundleConfig): string {
  const cars = config.carSlugs
    .map(sanitizeCarSlug)
    .filter((slug) => slug.length > 0);
  const absAllowed = clampAssistMode(config.absAllowed, 2);
  const tcAllowed = clampAssistMode(config.tcAllowed, 2);

  return formatIni([
    [
      "SERVER",
      [
        ["NAME", config.serverName],
        ["CARS", cars.join(";")],
        ["CONFIG_TRACK", config.trackLayout ?? ""],
        ["TRACK", config.trackSlug],
        ["SUN_ANGLE", 48],
        ["PASSWORD", config.password ?? ""],
        ["ADMIN_PASSWORD", config.adminPassword ?? ""],
        ["UDP_PORT", resolvePort(config.udpPort, 9600, "UDP port")],
        ["TCP_PORT", resolvePort(config.tcpPort, 9600, "TCP port")],
        ["HTTP_PORT", resolvePort(config.httpPort, 8081, "HTTP port")],
        ["MAX_CLIENTS", Math.max(1, toInt(config.maxClients, 12))],
        ["REGISTER_TO_LOBBY", toBoolInt(config.registerToLobby, false)],
        ["PICKUP_MODE_ENABLED", 1],
        ["LOCKED_ENTRY_LIST", 0],
        ["LOOP_MODE", toBoolInt(config.loopMode, true)],
        ["SLEEP_TIME", 1],
        ["CLIENT_SEND_INTERVAL_HZ", 18],
        ["SEND_BUFFER_SIZE", 0],
        ["RECV_BUFFER_SIZE", 0],
        ["RACE_OVER_TIME", 180],
        ["KICK_QUORUM", 85],
        ["VOTING_QUORUM", 80],
        ["VOTE_DURATION", 20],
        ["BLACKLIST_MODE", 1],
        ["FUEL_RATE", Math.max(0, toInt(config.fuelRate, 100))],
        ["DAMAGE_MULTIPLIER", Math.max(0, toInt(config.damageMultiplier, 100))],
        ["TYRE_WEAR_RATE", Math.max(0, toInt(config.tyreWearRate, 100))],
        ["ALLOWED_TYRES_OUT", 2],
        ["ABS_ALLOWED", absAllowed],
        ["TC_ALLOWED", tcAllowed],
        ["STABILITY_ALLOWED", toBoolInt(config.stabilityAllowed, false)],
        ["AUTOCLUTCH_ALLOWED", toBoolInt(config.autoClutchAllowed, true)],
        ["TYRE_BLANKETS_ALLOWED", toBoolInt(config.tyreBlanketsAllowed, true)],
        ["FORCE_VIRTUAL_MIRROR", 0],
        ["START_RULE", 2],
        ["RACE_GAS_PENALTY_DISABLED", 0],
        ["RESULT_SCREEN_TIME", 60],
        ["MAX_BALLAST_KG", 100],
        ["QUALIFY_MAX_WAIT_PERC", 120],
        ["RACE_PIT_WINDOW_START", 0],
        ["RACE_PIT_WINDOW_END", 0],
        ["REVERSED_GRID_RACE_POSITIONS", 0],
        ["NUM_THREADS", 2],
        ["UDP_PLUGIN_LOCAL_PORT", resolvePort(config.pluginLocalPort, 9996, "UDP plugin local port")],
        ["UDP_PLUGIN_ADDRESS", config.pluginAddress ?? "127.0.0.1:9997"],
        ["WELCOME_MESSAGE", ""],
      ],
    ],
    [
      "PRACTICE",
      [
        ["NAME", "Practice"],
        ["TIME", Math.max(0, toInt(config.practiceMinutes, 10))],
        ["IS_OPEN", 1],
      ],
    ],
    [
      "QUALIFY",
      [
        ["NAME", "Qualify"],
        ["TIME", Math.max(0, toInt(config.qualifyMinutes, 15))],
        ["IS_OPEN", 1],
      ],
    ],
    [
      "RACE",
      [
        ["NAME", "Race"],
        ["LAPS", Math.max(0, toInt(config.raceLaps, 5))],
        ["TIME", Math.max(0, toInt(config.raceMinutes, 0))],
        ["WAIT_TIME", 60],
        ["IS_OPEN", 1],
      ],
    ],
    [
      "WEATHER_0",
      [
        ["GRAPHICS", config.weatherGraphic ?? "3_clear"],
        ["BASE_TEMPERATURE_AMBIENT", toInt(config.ambientTempC, 24)],
        ["BASE_TEMPERATURE_ROAD", toInt(config.roadTempC, 32)],
        ["VARIATION_AMBIENT", 1],
        ["VARIATION_ROAD", 1],
      ],
    ],
    [
      "DYNAMIC_TRACK",
      [
        ["SESSION_START", toInt(config.dynamicTrackSessionStart, 95)],
        ["RANDOMNESS", toInt(config.dynamicTrackRandomness, 2)],
        ["SESSION_TRANSFER", toInt(config.dynamicTrackSessionTransfer, 90)],
        ["LAP_GAIN", toInt(config.dynamicTrackLapGain, 10)],
      ],
    ],
  ]);
}

export function generateAcEntryListIni(entries: readonly ServerEntry[]): string {
  const sections: Array<[string, Array<[string, string | number]>]> = entries.map(
    (entry, index) => [
      `CAR_${index}`,
      [
        ["MODEL", entry.model],
        ["SKIN", entry.skin ?? ""],
        ["SPECTATOR_MODE", toBoolInt(entry.spectatorMode, false)],
        ["DRIVERNAME", entry.driverName ?? ""],
        ["TEAM", entry.team ?? ""],
        ["GUID", entry.guid ?? ""],
        ["BALLAST", Math.max(0, toInt(entry.ballastKg, 0))],
        ["RESTRICTOR", Math.max(0, toInt(entry.restrictor, 0))],
      ],
    ],
  );
  return sections.length === 0 ? "" : formatIni(sections);
}

const TRAFFIC_DENSITY_PRESETS: Record<
  TrafficConfig["density"],
  {
    maxAiTargetCount: number;
    aiPerPlayerTargetCount: number;
    trafficDensity: number;
    aggression: number;
    defaultSpeedKmh: number;
  }
> = {
  low: {
    maxAiTargetCount: 120,
    aiPerPlayerTargetCount: 24,
    trafficDensity: 0.35,
    aggression: 0.15,
    defaultSpeedKmh: 95,
  },
  medium: {
    maxAiTargetCount: 240,
    aiPerPlayerTargetCount: 40,
    trafficDensity: 0.6,
    aggression: 0.25,
    defaultSpeedKmh: 105,
  },
  high: {
    maxAiTargetCount: 360,
    aiPerPlayerTargetCount: 60,
    trafficDensity: 0.85,
    aggression: 0.35,
    defaultSpeedKmh: 115,
  },
  extreme: {
    maxAiTargetCount: 500,
    aiPerPlayerTargetCount: 80,
    trafficDensity: 1.0,
    aggression: 0.45,
    defaultSpeedKmh: 125,
  },
};

export function generateAssettoServerExtraCfgYml(config: ServerBundleConfig): string {
  const enableTraffic = config.trafficEnabled ?? config.trafficConfig?.enabled ?? true;
  const density = config.trafficConfig?.density ?? "medium";
  const preset = Object.hasOwn(TRAFFIC_DENSITY_PRESETS, density)
    ? TRAFFIC_DENSITY_PRESETS[density]
    : TRAFFIC_DENSITY_PRESETS.medium;
  const forceHttps = config.forceHttps ?? false;

  const lines = [
    `EnableAi: ${enableTraffic ? "true" : "false"}`,
    `EnableTraffic: ${enableTraffic ? "true" : "false"}`,
    "EnableClientMessages: true",
    `ForceHttps: ${forceHttps ? "true" : "false"}`,
    "ForceChecksumCheck: false",
    "EnableNewCollisions: true",
    "AiParams:",
    `  MaxAiTargetCount: ${preset.maxAiTargetCount}`,
    `  AiPerPlayerTargetCount: ${preset.aiPerPlayerTargetCount}`,
    `  TrafficDensity: ${preset.trafficDensity}`,
    `  DefaultTrafficSpeedKmh: ${preset.defaultSpeedKmh}`,
    `  Aggression: ${preset.aggression}`,
    "  MinSpawnDistance: 200",
    "  MaxSpawnDistance: 800",
    "  MaxDistance: 1200",
    "  PlayerRadiusMeters: 200",
    "  TyreDiameterMeters: 0.65",
    "  EnableAiOvertaking: true",
    "  IgnoreObstacles: false",
  ];
  return `${lines.join("\n")}\n`;
}

function resolveAcSessionType(mode: LaunchRequest["sessionMode"]): number {
  switch (mode) {
    case "hotlap":
      return 4;
    case "race_ai":
    case "race_group":
      return 3;
    case "practice":
    case "traffic":
    default:
      return 1;
  }
}

function resolveAcSpawnSet(mode: LaunchRequest["sessionMode"]): string {
  switch (mode) {
    case "hotlap":
      return "HOTLAP_START";
    case "race_ai":
    case "race_group":
      return "START";
    case "practice":
    case "traffic":
    default:
      return "PIT";
  }
}

export function generateAcRaceIni(req: LaunchRequest): string {
  const serverHost = req.serverHost?.trim() ?? "";
  const isRemote = serverHost.length > 0;
  const assistsEnabled = req.assistsAllowed ?? true;
  const aiCount = req.sessionMode === "race_ai" ? Math.max(1, toInt(req.aiOpponents, 7)) : 0;

  return formatIni([
    ["BENCHMARK", [["ACTIVE", 0]]],
    [
      "REMOTE",
      [
        ["ACTIVE", isRemote ? 1 : 0],
        ["SERVER_IP", serverHost],
        ["SERVER_PORT", isRemote ? resolvePort(req.udpPort ?? req.tcpPort, 9600, "server port") : 0],
        ["SERVER_HTTP_PORT", isRemote ? resolvePort(req.httpPort, 8081, "HTTP port") : 0],
        ["NAME", req.driverName ?? "OpenPit Driver"],
        ["TEAM", ""],
        ["GUID", ""],
        ["REQUESTED_CAR", req.carSlug],
        ["PASSWORD", req.password ?? ""],
      ],
    ],
    [
      "RACE",
      [
        ["TRACK", req.trackSlug],
        ["CONFIG_TRACK", ""],
        ["MODEL", req.carSlug],
        ["SKIN", ""],
        ["CARS", aiCount + 1],
        ["AI_LEVEL", 95],
        ["FIXED_SETUP", toBoolInt(req.fixedSetup, false)],
        ["PENALTIES", 1],
        ["DRIFT_MODE", 0],
        ["RACE_LAPS", Math.max(0, toInt(req.maxLaps, 0))],
        ["JUMP_START_PENALTY", 0],
      ],
    ],
    [
      "CAR_0",
      [
        ["SETUP", ""],
        ["SKIN", ""],
        ["MODEL", req.carSlug],
        ["MODEL_CONFIG", ""],
        ["BALLAST", 0],
        ["RESTRICTOR", 0],
        ["DRIVER_NAME", req.driverName ?? "OpenPit Driver"],
        ["NATIONALITY", ""],
      ],
    ],
    [
      "SESSION_0",
      [
        ["NAME", req.sessionMode],
        ["DURATION_MINUTES", Math.max(1, toInt(req.durationMinutes, 15))],
        ["SPAWN_SET", resolveAcSpawnSet(req.sessionMode)],
        ["TYPE", resolveAcSessionType(req.sessionMode)],
        ["LAPS", Math.max(0, toInt(req.maxLaps, 0))],
      ],
    ],
    [
      "DYNAMIC_TRACK",
      [
        ["SESSION_START", 95],
        ["RANDOMNESS", 2],
        ["SESSION_TRANSFER", 90],
        ["LAP_GAIN", 10],
      ],
    ],
    [
      "WEATHER",
      [
        ["NAME", req.weather ?? "3_clear"],
      ],
    ],
    [
      "ASSISTS",
      [
        ["IDEAL_LINE", 0],
        ["AUTO_BLIP", assistsEnabled ? 1 : 0],
        ["STABILITY_CONTROL", 0],
        ["AUTO_BRAKE", 0],
        ["AUTO_SHIFTER", 0],
        ["ABS", assistsEnabled ? 1 : 0],
        ["TRACTION_CONTROL", assistsEnabled ? 1 : 0],
        ["AUTO_CLUTCH", assistsEnabled ? 1 : 0],
        ["VISUALDAMAGE", 1],
        ["DAMAGE", 100],
        ["FUEL_RATE", 100],
        ["TYRE_WEAR", 100],
        ["TYRE_BLANKETS", 1],
        ["SLIPSTREAM", 1],
      ],
    ],
  ]);
}

export function buildContentManagerJoinUri(
  host: string,
  httpPort: number,
  password?: string,
): string {
  validatePort(httpPort, "HTTP port");
  const cleanHost = host.trim();
  if (cleanHost.length === 0) {
    throw new RangeError("Host must not be empty");
  }
  const base = `acmanager://race/online/join?ip=${encodeURIComponent(cleanHost)}&httpPort=${encodeURIComponent(String(httpPort))}`;
  if (password !== undefined && password.length > 0) {
    return `${base}&password=${encodeURIComponent(password)}`;
  }
  return base;
}

const AC_CAPABILITIES = SimCapabilitiesSchema.parse({
  tier: "full",
  offlineCapable: true,
  shmTelemetry: true,
  udpTelemetry: true,
  httpTelemetry: false,
  dedicatedServer: true,
  serverConfigGen: true,
  trafficMode: true,
  liveTiming: true,
  experimentalShm: false,
  notes: "Full v1 support: SHM + UDP 9996 plugin, race.ini/Content Manager URI, acServer/AssettoServer config generation, and Traffic+Lives.",
});

export const acAdapter: SimAdapter = {
  id: "ac",
  displayName: "Assetto Corsa",
  tier: "full",
  capabilities: AC_CAPABILITIES,
  buildLaunchUri(req: LaunchRequest): string {
    const serverHost = req.serverHost?.trim();
    if (serverHost && req.httpPort !== undefined) {
      return buildContentManagerJoinUri(serverHost, req.httpPort, req.password);
    }
    return `steam://rungameid/${AC_STEAM_APP_ID}`;
  },
  generateClientConfig(req: LaunchRequest): GeneratedFile[] {
    return [
      {
        path: "race.ini",
        content: generateAcRaceIni(req),
        contentType: "text/plain",
      },
    ];
  },
  generateServerBundle(req: ServerBundleConfig): GeneratedFile[] {
    const sanitizedCars = req.carSlugs
      .map(sanitizeCarSlug)
      .filter((slug) => slug.length > 0);
    const slotCount = Math.max(1, toInt(req.maxClients, 12));
    const entries: ServerEntry[] =
      req.entries ??
      (sanitizedCars.length === 0
        ? []
        : Array.from({ length: slotCount }, (_, i) => ({
            model: sanitizedCars[i % sanitizedCars.length]!,
          })));

    const files: GeneratedFile[] = [
      {
        path: "server_cfg.ini",
        content: generateAcServerCfgIni(req),
        contentType: "text/plain",
      },
      {
        path: "entry_list.ini",
        content: generateAcEntryListIni(entries),
        contentType: "text/plain",
      },
    ];

    if (req.trafficEnabled ?? req.trafficConfig?.enabled ?? false) {
      files.push({
        path: "extra_cfg.yml",
        content: generateAssettoServerExtraCfgYml(req),
        contentType: "application/yaml",
      });
    }

    return files;
  },
  getDefaultTracks() {
    return getTracksForSim("ac");
  },
  getDefaultCars() {
    return getCarsForSim("ac");
  },
};
