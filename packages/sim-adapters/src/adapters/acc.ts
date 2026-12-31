/**
 * Copyright (c) 2026 JBC Software Development LLC & OpenPit Contributors
 * SPDX-License-Identifier: MIT
 */
import { SimCapabilitiesSchema } from "@openpit/protocol";
import { getCarsForSim } from "../catalog/cars.js";
import { getTracksForSim } from "../catalog/tracks.js";
import type { GeneratedFile, LaunchRequest, ServerBundleConfig, SimAdapter } from "../types.js";

const ACC_STEAM_APP_ID = 805550;

export interface AccEventConfig {
  trackSlug: string;
  preRaceWaitingTimeSeconds?: number;
  sessionOverTimeSeconds?: number;
  ambientTempC?: number;
  cloudLevel?: number;
  rain?: number;
  weatherRandomness?: number;
  practiceMinutes?: number;
  qualifyMinutes?: number;
  raceMinutes?: number;
}

export function generateAccBroadcastingJson(
  port: number,
  password: string,
  commandPassword = "",
): string {
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new RangeError(`Invalid broadcasting UDP port: ${port}`);
  }
  // Kunos ACC's public broadcasting.json format spells this key "updListenerPort".
  return `${JSON.stringify(
    {
      updListenerPort: port,
      connectionPassword: password,
      commandPassword,
    },
    null,
    2,
  )}\n`;
}

export function generateAccEventJson(config: AccEventConfig): string {
  const sessions: Array<{
    hourOfDay: number;
    dayOfWeekend: number;
    timeMultiplier: number;
    sessionType: "P" | "Q" | "R";
    sessionDurationMinutes: number;
  }> = [];

  if ((config.practiceMinutes ?? 10) > 0) {
    sessions.push({
      hourOfDay: 14,
      dayOfWeekend: 1,
      timeMultiplier: 1,
      sessionType: "P",
      sessionDurationMinutes: config.practiceMinutes ?? 10,
    });
  }
  if ((config.qualifyMinutes ?? 15) > 0) {
    sessions.push({
      hourOfDay: 15,
      dayOfWeekend: 2,
      timeMultiplier: 1,
      sessionType: "Q",
      sessionDurationMinutes: config.qualifyMinutes ?? 15,
    });
  }
  if ((config.raceMinutes ?? 20) > 0) {
    sessions.push({
      hourOfDay: 16,
      dayOfWeekend: 3,
      timeMultiplier: 1,
      sessionType: "R",
      sessionDurationMinutes: config.raceMinutes ?? 20,
    });
  }

  return `${JSON.stringify(
    {
      track: config.trackSlug,
      preRaceWaitingTimeSeconds: config.preRaceWaitingTimeSeconds ?? 60,
      sessionOverTimeSeconds: config.sessionOverTimeSeconds ?? 120,
      ambientTemp: config.ambientTempC ?? 24,
      cloudLevel: config.cloudLevel ?? 0.2,
      rain: config.rain ?? 0.0,
      weatherRandomness: config.weatherRandomness ?? 1,
      sessions,
      configVersion: 1,
    },
    null,
    2,
  )}\n`;
}

const ACC_CAPABILITIES = SimCapabilitiesSchema.parse({
  tier: "starter",
  offlineCapable: true,
  shmTelemetry: true,
  udpTelemetry: true,
  httpTelemetry: false,
  dedicatedServer: true,
  serverConfigGen: true,
  trafficMode: false,
  liveTiming: true,
  experimentalShm: false,
  notes: "Starter adapter: UDP broadcasting port 9000 + SHM fallback, broadcasting.json and event.json generation.",
});

export const accAdapter: SimAdapter = {
  id: "acc",
  displayName: "Assetto Corsa Competizione",
  tier: "starter",
  capabilities: ACC_CAPABILITIES,
  buildLaunchUri(_req: LaunchRequest): string {
    return `steam://rungameid/${ACC_STEAM_APP_ID}`;
  },
  generateClientConfig(req: LaunchRequest): GeneratedFile[] {
    return [
      {
        path: "broadcasting.json",
        content: generateAccBroadcastingJson(req.udpPort ?? 9000, req.password ?? ""),
        contentType: "application/json",
      },
    ];
  },
  generateServerBundle(req: ServerBundleConfig): GeneratedFile[] {
    return [
      {
        path: "event.json",
        content: generateAccEventJson({
          trackSlug: req.trackSlug,
          ambientTempC: req.ambientTempC,
          practiceMinutes: req.practiceMinutes,
          qualifyMinutes: req.qualifyMinutes,
          raceMinutes: req.raceMinutes,
        }),
        contentType: "application/json",
      },
    ];
  },
  getDefaultTracks() {
    return getTracksForSim("acc");
  },
  getDefaultCars() {
    return getCarsForSim("acc");
  },
};
