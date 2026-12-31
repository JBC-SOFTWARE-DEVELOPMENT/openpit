/**
 * Copyright (c) 2026 JBC Software Development LLC & OpenPit Contributors
 * SPDX-License-Identifier: MIT
 */
import { SimCapabilitiesSchema } from "@openpit/protocol";
import { getCarsForSim } from "../catalog/cars.js";
import { getTracksForSim } from "../catalog/tracks.js";
import type { LaunchRequest, SimAdapter } from "../types.js";

const RF2_STEAM_APP_ID = 365960;

const RF2_CAPABILITIES = SimCapabilitiesSchema.parse({
  tier: "starter",
  offlineCapable: true,
  shmTelemetry: true,
  udpTelemetry: false,
  httpTelemetry: false,
  dedicatedServer: true,
  serverConfigGen: false,
  trafficMode: false,
  liveTiming: true,
  experimentalShm: false,
  notes: "Starter adapter: $rFactor2SMMP_*$ shared memory telemetry buffers.",
});

export interface Rf2Adapter extends SimAdapter {
  readonly shmPrefix: "$rFactor2SMMP_*$";
}

export const rf2Adapter: Rf2Adapter = {
  id: "rf2",
  displayName: "rFactor 2",
  tier: "starter",
  capabilities: RF2_CAPABILITIES,
  shmPrefix: "$rFactor2SMMP_*$",
  buildLaunchUri(_req: LaunchRequest): string {
    return `steam://rungameid/${RF2_STEAM_APP_ID}`;
  },
  getDefaultTracks() {
    return getTracksForSim("rf2");
  },
  getDefaultCars() {
    return getCarsForSim("rf2");
  },
};
