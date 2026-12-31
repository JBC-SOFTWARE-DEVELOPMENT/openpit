/**
 * Copyright (c) 2026 JBC Software Development LLC & OpenPit Contributors
 * SPDX-License-Identifier: MIT
 */
import { SimCapabilitiesSchema } from "@openpit/protocol";
import { getCarsForSim } from "../catalog/cars.js";
import { getTracksForSim } from "../catalog/tracks.js";
import type { LaunchRequest, SimAdapter } from "../types.js";

const AMS2_STEAM_APP_ID = 1066890;

const AMS2_CAPABILITIES = SimCapabilitiesSchema.parse({
  tier: "starter",
  offlineCapable: true,
  shmTelemetry: true,
  udpTelemetry: true,
  httpTelemetry: false,
  dedicatedServer: true,
  serverConfigGen: false,
  trafficMode: false,
  liveTiming: true,
  experimentalShm: false,
  notes: "Starter adapter: $pcars2$ shared memory telemetry with UDP 5606 listener metadata.",
});

export interface Ams2Adapter extends SimAdapter {
  readonly shmName: "$pcars2$";
  readonly udpPort: 5606;
}

export const ams2Adapter: Ams2Adapter = {
  id: "ams2",
  displayName: "Automobilista 2",
  tier: "starter",
  capabilities: AMS2_CAPABILITIES,
  shmName: "$pcars2$",
  udpPort: 5606,
  buildLaunchUri(_req: LaunchRequest): string {
    return `steam://rungameid/${AMS2_STEAM_APP_ID}`;
  },
  getDefaultTracks() {
    return getTracksForSim("ams2");
  },
  getDefaultCars() {
    return getCarsForSim("ams2");
  },
};
