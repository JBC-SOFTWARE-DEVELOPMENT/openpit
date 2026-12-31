/**
 * Copyright (c) 2026 JBC Software Development LLC & OpenPit Contributors
 * SPDX-License-Identifier: MIT
 */
import { describe, expect, it } from "vitest";
import {
  acEvoAdapter,
  accAdapter,
  ams2Adapter,
  generateAccBroadcastingJson,
  generateAccEventJson,
  iracingAdapter,
  lmuAdapter,
  rf2Adapter,
} from "../src/index.js";

const BASE_REQ = {
  trackSlug: "monza",
  carSlug: "gt3",
  sessionMode: "practice" as const,
  durationMinutes: 15,
};

describe("Starter sim adapters", () => {
  it("ACC generates broadcasting.json, event.json, and uses Steam AppID 805550", () => {
    expect(accAdapter.id).toBe("acc");
    expect(accAdapter.tier).toBe("starter");
    expect(accAdapter.capabilities.udpTelemetry).toBe(true);
    expect(accAdapter.capabilities.shmTelemetry).toBe(true);
    expect(accAdapter.buildLaunchUri({ sim: "acc", ...BASE_REQ })).toBe(
      "steam://rungameid/805550",
    );

    const broadcasting = JSON.parse(generateAccBroadcastingJson(9000, "secret"));
    // Kunos ACC expects the literal key "updListenerPort" (upstream typo).
    expect(broadcasting).toMatchObject({
      updListenerPort: 9000,
      connectionPassword: "secret",
    });
    expect(() => generateAccBroadcastingJson(0, "secret")).toThrow(RangeError);
    expect(() => generateAccBroadcastingJson(65536, "secret")).toThrow(RangeError);

    const event = JSON.parse(
      generateAccEventJson({
        trackSlug: "monza",
        practiceMinutes: 10,
        qualifyMinutes: 15,
        raceMinutes: 20,
        ambientTempC: 24,
      }),
    );
    expect(event.track).toBe("monza");
    expect(event.ambientTemp).toBe(24);
    expect(Array.isArray(event.sessions)).toBe(true);
    expect(event.sessions.length).toBeGreaterThanOrEqual(1);
    expect(accAdapter.generateClientConfig?.({ sim: "acc", ...BASE_REQ })[0]?.path).toBe(
      "broadcasting.json",
    );
    expect(
      accAdapter.generateServerBundle?.({
        serverName: "ACC GT3",
        trackSlug: "monza",
        carSlugs: ["ferrari_296_gt3"],
        maxClients: 12,
      })[0]?.path,
    ).toBe("event.json");
  });

  it("iRacing enforces offlineCapable=false, shared_memory telemetry, fixed setup flag, and explicit notes", () => {
    expect(iracingAdapter.id).toBe("iracing");
    expect(iracingAdapter.tier).toBe("starter");
    expect(iracingAdapter.capabilities.offlineCapable).toBe(false);
    expect(iracingAdapter.capabilities.shmTelemetry).toBe(true);
    expect(iracingAdapter.telemetrySource).toBe("shared_memory");
    expect(iracingAdapter.supportsFixedSetupDetection).toBe(true);
    expect(iracingAdapter.capabilities.notes?.toLowerCase()).toContain("hosted");
    expect(iracingAdapter.capabilities.notes?.toLowerCase()).toContain("per-rig");
    expect(iracingAdapter.buildLaunchUri({ sim: "iracing", ...BASE_REQ })).toBeTruthy();
  });

  it("AMS2 exposes $pcars2$ shm / UDP 5606 metadata and Steam AppID 1066890", () => {
    expect(ams2Adapter.id).toBe("ams2");
    expect(ams2Adapter.tier).toBe("starter");
    expect(ams2Adapter.capabilities.shmTelemetry).toBe(true);
    expect(ams2Adapter.capabilities.udpTelemetry).toBe(true);
    expect(ams2Adapter.shmName).toBe("$pcars2$");
    expect(ams2Adapter.udpPort).toBe(5606);
    expect(ams2Adapter.buildLaunchUri({ sim: "ams2", ...BASE_REQ })).toBe(
      "steam://rungameid/1066890",
    );
  });

  it("rF2 exposes $rFactor2SMMP_*$ shm metadata and Steam AppID 365960", () => {
    expect(rf2Adapter.id).toBe("rf2");
    expect(rf2Adapter.tier).toBe("starter");
    expect(rf2Adapter.capabilities.shmTelemetry).toBe(true);
    expect(rf2Adapter.shmPrefix).toBe("$rFactor2SMMP_*$");
    expect(rf2Adapter.buildLaunchUri({ sim: "rf2", ...BASE_REQ })).toBe(
      "steam://rungameid/365960",
    );
  });

  it("LMU exposes HTTP localhost:6397 + rF2 shm fallback metadata and Steam AppID 2399420", () => {
    expect(lmuAdapter.id).toBe("lmu");
    expect(lmuAdapter.tier).toBe("starter");
    expect(lmuAdapter.capabilities.httpTelemetry).toBe(true);
    expect(lmuAdapter.capabilities.shmTelemetry).toBe(true);
    expect(lmuAdapter.httpEndpoint).toBe("http://localhost:6397");
    expect(lmuAdapter.shmFallbackPrefix).toBe("$rFactor2SMMP_*$");
    expect(lmuAdapter.buildLaunchUri({ sim: "lmu", ...BASE_REQ })).toBe(
      "steam://rungameid/2399420",
    );
  });

  it("AC EVO sets experimentalShm=true, acevo_pmf_* metadata, and Steam AppID 3058630", () => {
    expect(acEvoAdapter.id).toBe("ac-evo");
    expect(acEvoAdapter.tier).toBe("starter");
    expect(acEvoAdapter.capabilities.experimentalShm).toBe(true);
    expect(acEvoAdapter.capabilities.shmTelemetry).toBe(true);
    expect(acEvoAdapter.shmPrefix).toBe("acevo_pmf_*");
    expect(acEvoAdapter.buildLaunchUri({ sim: "ac-evo", ...BASE_REQ })).toBe(
      "steam://rungameid/3058630",
    );
  });
});
