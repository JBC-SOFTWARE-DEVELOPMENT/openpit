/**
 * Copyright (c) 2026 JBC Software Development LLC & OpenPit Contributors
 * SPDX-License-Identifier: MIT
 */
import { SimCapabilitiesSchema } from "@openpit/protocol";
import { getCarsForSim } from "../catalog/cars.js";
import { getTracksForSim } from "../catalog/tracks.js";
import type { LaunchRequest, SimAdapter } from "../types.js";

const LMU_STEAM_APP_ID = 2399420;

const LMU_CAPABILITIES = SimCapabilitiesSchema.parse({
  tier: "starter",
  offlineCapable: true,
  shmTelemetry: true,
  udpTelemetry: false,
  httpTelemetry: true,
  dedicatedServer: true,
  serverConfigGen: false,
  trafficMode: false,
  liveTiming: true,
  experimentalShm: false,
  notes: "Starter adapter: HTTP telemetry at http://localhost:6397 with $rFactor2SMMP_*$ shared memory fallback.",
});

export interface LmuAdapter extends SimAdapter {
  readonly httpEndpoint: "http://localhost:6397";
  readonly httpPort: 6397;
  readonly shmFallbackPrefix: "$rFactor2SMMP_*$";
}

export const lmuAdapter: LmuAdapter = {
  id: "lmu",
  displayName: "Le Mans Ultimate",
  tier: "starter",
  capabilities: LMU_CAPABILITIES,
  httpEndpoint: "http://localhost:6397",
  httpPort: 6397,
  shmFallbackPrefix: "$rFactor2SMMP_*$",
  buildLaunchUri(_req: LaunchRequest): string {
    return `steam://rungameid/${LMU_STEAM_APP_ID}`;
  },
  getDefaultTracks() {
    return getTracksForSim("lmu");
  },
  getDefaultCars() {
    return getCarsForSim("lmu");
  },
};
