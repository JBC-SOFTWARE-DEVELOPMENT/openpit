/**
 * Copyright (c) 2026 JBC Software Development LLC & OpenPit Contributors
 * SPDX-License-Identifier: MIT
 */
import { SimCapabilitiesSchema } from "@openpit/protocol";
import { getCarsForSim } from "../catalog/cars.js";
import { getTracksForSim } from "../catalog/tracks.js";
import type { LaunchRequest, SimAdapter } from "../types.js";

const AC_EVO_STEAM_APP_ID = 3058630;

const AC_EVO_CAPABILITIES = SimCapabilitiesSchema.parse({
  tier: "starter",
  offlineCapable: true,
  shmTelemetry: true,
  udpTelemetry: false,
  httpTelemetry: false,
  dedicatedServer: false,
  serverConfigGen: false,
  trafficMode: false,
  liveTiming: true,
  experimentalShm: true,
  notes: "Starter adapter (experimental): relies on early-access acevo_pmf_* shared memory mappings subject to upstream layout changes.",
});

export interface AcEvoAdapter extends SimAdapter {
  readonly shmPrefix: "acevo_pmf_*";
}

export const acEvoAdapter: AcEvoAdapter = {
  id: "ac-evo",
  displayName: "Assetto Corsa EVO",
  tier: "starter",
  capabilities: AC_EVO_CAPABILITIES,
  shmPrefix: "acevo_pmf_*",
  buildLaunchUri(_req: LaunchRequest): string {
    return `steam://rungameid/${AC_EVO_STEAM_APP_ID}`;
  },
  getDefaultTracks() {
    return getTracksForSim("ac-evo");
  },
  getDefaultCars() {
    return getCarsForSim("ac-evo");
  },
};
