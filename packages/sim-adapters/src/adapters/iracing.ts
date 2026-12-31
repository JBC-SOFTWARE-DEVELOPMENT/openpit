/**
 * Copyright (c) 2026 JBC Software Development LLC & OpenPit Contributors
 * SPDX-License-Identifier: MIT
 */
import { SimCapabilitiesSchema } from "@openpit/protocol";
import { getCarsForSim } from "../catalog/cars.js";
import { getTracksForSim } from "../catalog/tracks.js";
import type { LaunchRequest, SimAdapter } from "../types.js";

const IRACING_CAPABILITIES = SimCapabilitiesSchema.parse({
  tier: "starter",
  offlineCapable: false,
  shmTelemetry: true,
  udpTelemetry: false,
  httpTelemetry: false,
  dedicatedServer: false,
  serverConfigGen: false,
  trafficMode: false,
  liveTiming: true,
  experimentalShm: false,
  notes: "Starter adapter (online only): requires iRacing cloud hosted sessions and per-rig accounts. Telemetry uses Local\\IRSDKMemMapFileName shared memory with YAML session info and fixed-setup detection.",
});

export interface IRacingAdapter extends SimAdapter {
  readonly telemetrySource: "shared_memory";
  readonly shmName: string;
  readonly supportsFixedSetupDetection: true;
}

export const iracingAdapter: IRacingAdapter = {
  id: "iracing",
  displayName: "iRacing",
  tier: "starter",
  capabilities: IRACING_CAPABILITIES,
  telemetrySource: "shared_memory",
  shmName: "Local\\IRSDKMemMapFileName",
  supportsFixedSetupDetection: true,
  buildLaunchUri(_req: LaunchRequest): string {
    return "iracing://";
  },
  getDefaultTracks() {
    return getTracksForSim("iracing");
  },
  getDefaultCars() {
    return getCarsForSim("iracing");
  },
};
