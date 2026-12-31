/**
 * Copyright (c) 2026 JBC Software Development LLC & OpenPit Contributors
 * SPDX-License-Identifier: MIT
 */
import { describe, expect, it } from "vitest";
import {
  acAdapter,
  buildContentManagerJoinUri,
  generateAcEntryListIni,
  generateAcRaceIni,
  generateAcServerCfgIni,
  generateAssettoServerExtraCfgYml,
} from "../src/index.js";

describe("Assetto Corsa adapter (full tier)", () => {
  it("exposes full tier capabilities", () => {
    expect(acAdapter.id).toBe("ac");
    expect(acAdapter.tier).toBe("full");
    expect(acAdapter.capabilities).toMatchObject({
      tier: "full",
      offlineCapable: true,
      shmTelemetry: true,
      udpTelemetry: true,
      dedicatedServer: true,
      serverConfigGen: true,
      trafficMode: true,
      liveTiming: true,
      experimentalShm: false,
    });
    expect(acAdapter.getDefaultTracks().length).toBeGreaterThanOrEqual(6);
    expect(acAdapter.getDefaultCars().length).toBeGreaterThan(0);
  });

  it("generates valid Kunos server_cfg.ini with all required sections and keys", () => {
    const ini = generateAcServerCfgIni({
      serverName: "OpenPit Monza GT3",
      trackSlug: "monza",
      trackLayout: "",
      carSlugs: ["ks_ferrari_488_gt3", "ks_porsche_911_gt3_r_2016"],
      maxClients: 12,
      tcpPort: 9600,
      udpPort: 9600,
      httpPort: 8081,
      pluginLocalPort: 9996,
      pluginAddress: "127.0.0.1:9997",
      password: "pit",
      adminPassword: "admin",
      practiceMinutes: 10,
      qualifyMinutes: 15,
      raceLaps: 8,
      absAllowed: 2,
      tcAllowed: 1,
      stabilityAllowed: false,
      damageMultiplier: 100,
      fuelRate: 100,
      tyreWearRate: 100,
    });

    for (const section of [
      "[SERVER]",
      "[PRACTICE]",
      "[QUALIFY]",
      "[RACE]",
      "[WEATHER_0]",
      "[DYNAMIC_TRACK]",
    ]) {
      expect(ini).toContain(section);
    }

    expect(ini).toContain("NAME=OpenPit Monza GT3");
    expect(ini).toContain("TRACK=monza");
    expect(ini).toContain("CARS=ks_ferrari_488_gt3;ks_porsche_911_gt3_r_2016");
    expect(ini).toContain("TCP_PORT=9600");
    expect(ini).toContain("UDP_PORT=9600");
    expect(ini).toContain("HTTP_PORT=8081");
    expect(ini).toContain("UDP_PLUGIN_LOCAL_PORT=9996");
    expect(ini).toContain("UDP_PLUGIN_ADDRESS=127.0.0.1:9997");
    expect(ini).toContain("MAX_CLIENTS=12");
    expect(ini).toContain("ABS_ALLOWED=2");
    expect(ini).toContain("TC_ALLOWED=1");
    expect(ini).toContain("STABILITY_ALLOWED=0");
    expect(ini).toContain("DAMAGE_MULTIPLIER=100");
    expect(ini).toContain("FUEL_RATE=100");
    expect(ini).toContain("TYRE_WEAR_RATE=100");
  });

  it("sanitizes CRLF and control character injection attempts in server_cfg.ini", () => {
    const ini = generateAcServerCfgIni({
      serverName: "Safe\r\n[ADMIN]\nPASSWORD=pwned\x00\x07",
      trackSlug: "monza\nEXTRA=1",
      carSlugs: ["ks_ferrari_488_gt3\r\nINJECT=true"],
      maxClients: 8,
      password: "abc\r\n[HACK]\nX=1",
      adminPassword: "def\nY=2",
      pluginAddress: "127.0.0.1:9997\r\nEVIL=1",
    });

    expect(ini).not.toContain("\r");
    expect(ini).not.toMatch(/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/);
    expect(ini).not.toMatch(/^\[ADMIN\]$/m);
    expect(ini).not.toMatch(/^\[HACK\]$/m);
    expect(ini).not.toMatch(/^PASSWORD=pwned$/m);
    expect(ini).not.toMatch(/^EXTRA=1$/m);
    expect(ini).not.toMatch(/^INJECT=true$/m);
    expect(ini).not.toMatch(/^EVIL=1$/m);
  });

  it("generates entry_list.ini and strips CRLF injection in driver/model/skin/guid fields", () => {
    const ini = generateAcEntryListIni([
      {
        model: "ks_ferrari_488_gt3\r\nEVIL_MODEL=1",
        skin: "00_red\r\nEVIL_SKIN=1",
        driverName: "Alex\r\n[CAR_99]\nGUID=evil",
        guid: "76561198000000001\r\nEVIL_GUID=1",
        ballastKg: 15,
        restrictor: 5,
        spectatorMode: false,
      },
      {
        model: "ks_porsche_911_gt3_r_2016",
        skin: "racing",
        driverName: "Jordan",
        guid: "76561198000000002",
        ballastKg: 0,
        restrictor: 0,
        spectatorMode: true,
      },
    ]);

    expect(ini).toContain("[CAR_0]");
    expect(ini).toContain("[CAR_1]");
    expect(ini).toContain("MODEL=ks_ferrari_488_gt3EVIL_MODEL=1");
    expect(ini).toContain("SKIN=00_redEVIL_SKIN=1");
    expect(ini).toContain("GUID=76561198000000001EVIL_GUID=1");
    expect(ini).toContain("BALLAST=15");
    expect(ini).toContain("RESTRICTOR=5");
    expect(ini).toContain("SPECTATOR_MODE=0");
    expect(ini).toContain("SPECTATOR_MODE=1");
    expect(ini).not.toContain("\r");
    expect(ini).not.toMatch(/^\[CAR_99\]$/m);
    expect(ini).not.toMatch(/^GUID=evil$/m);
    expect(ini).not.toMatch(/^EVIL_MODEL=1$/m);
    expect(ini).not.toMatch(/^EVIL_SKIN=1$/m);
    expect(ini).not.toMatch(/^EVIL_GUID=1$/m);
  });

  it("strips semicolons from carSlugs, clamps ABS/TC to 0..2, and validates ports", () => {
    const ini = generateAcServerCfgIni({
      serverName: "Hardened",
      trackSlug: "monza",
      carSlugs: ["ks_ferrari_488_gt3;injected_car", "  ;  ", "ks_porsche_911_gt3_r_2016"],
      maxClients: 6,
      absAllowed: 9 as never,
      tcAllowed: -4 as never,
    });

    expect(ini).toContain("CARS=ks_ferrari_488_gt3injected_car;ks_porsche_911_gt3_r_2016");
    expect(ini).toContain("ABS_ALLOWED=2");
    expect(ini).toContain("TC_ALLOWED=0");

    expect(() =>
      generateAcServerCfgIni({
        serverName: "Bad Port",
        trackSlug: "monza",
        carSlugs: ["ks_ferrari_488_gt3"],
        maxClients: 4,
        udpPort: 0,
      }),
    ).toThrow(RangeError);

    expect(() =>
      generateAcServerCfgIni({
        serverName: "Bad Plugin Port",
        trackSlug: "monza",
        carSlugs: ["ks_ferrari_488_gt3"],
        maxClients: 4,
        pluginLocalPort: 70000,
      }),
    ).toThrow(RangeError);
  });

  it("generates clean AssettoServer extra_cfg.yml for AI traffic and guards density lookup", () => {
    const yml = generateAssettoServerExtraCfgYml({
      serverName: "Shutoko Traffic",
      trackSlug: "shutoko",
      carSlugs: ["ks_nissan_skyline_r34"],
      maxClients: 16,
      trafficEnabled: true,
      forceHttps: false,
      trafficConfig: {
        enabled: true,
        lives: 3,
        nearMissDistanceMeters: 2.8,
        minSpeedKmh: 80,
        nearMissCooldownMs: 1500,
        comboDecayMs: 4000,
        density: "high",
      },
    });

    expect(yml).toContain("EnableAi: true");
    expect(yml).toContain("EnableTraffic: true");
    expect(yml).toContain("AiParams:");
    expect(yml).toContain("MaxAiTargetCount:");
    expect(yml).toContain("MinSpawnDistance:");
    expect(yml).toContain("MaxSpawnDistance:");
    expect(yml).toContain("Aggression:");
    expect(yml).toContain("ForceHttps: false");
    expect(yml).not.toContain("\r");

    const protoFallback = generateAssettoServerExtraCfgYml({
      serverName: "Proto Guard",
      trackSlug: "shutoko",
      carSlugs: ["ks_nissan_skyline_r34"],
      maxClients: 8,
      trafficEnabled: true,
      trafficConfig: {
        enabled: true,
        lives: 3,
        nearMissDistanceMeters: 2.8,
        minSpeedKmh: 80,
        nearMissCooldownMs: 1500,
        comboDecayMs: 4000,
        density: "toString" as never,
      },
    });
    expect(protoFallback).toContain("MaxAiTargetCount: 240");
  });

  it("generates client-side race.ini for solo practice/hotlap/race vs AI and trims serverHost", () => {
    const ini = generateAcRaceIni({
      sim: "ac",
      trackSlug: "spa",
      carSlug: "ks_ferrari_488_gt3",
      sessionMode: "hotlap",
      durationMinutes: 20,
      driverName: "Rig 1\r\n[HACK]\nX=1",
      serverHost: "   ",
      fixedSetup: true,
      assistsAllowed: false,
    });

    for (const section of [
      "[BENCHMARK]",
      "[REMOTE]",
      "[RACE]",
      "[CAR_0]",
      "[SESSION_0]",
      "[DYNAMIC_TRACK]",
      "[WEATHER]",
      "[ASSISTS]",
    ]) {
      expect(ini).toContain(section);
    }

    expect(ini).toContain("TRACK=spa");
    expect(ini).toContain("MODEL=ks_ferrari_488_gt3");
    expect(ini).toContain("ACTIVE=0");
    expect(ini).toContain("SERVER_IP=");
    expect(ini).toContain("FIXED_SETUP=1");
    expect(ini).toContain("TYPE=4");
    expect(ini).toContain("ABS=0");
    expect(ini).toContain("TRACTION_CONTROL=0");
    expect(ini).not.toContain("\r");
    expect(ini).not.toMatch(/^\[HACK\]$/m);

    const remoteIni = generateAcRaceIni({
      sim: "ac",
      trackSlug: "spa",
      carSlug: "ks_ferrari_488_gt3",
      sessionMode: "race_group",
      durationMinutes: 15,
      serverHost: "  10.0.0.8  ",
      udpPort: 9601,
      httpPort: 8082,
    });
    expect(remoteIni).toContain("ACTIVE=1");
    expect(remoteIni).toContain("SERVER_IP=10.0.0.8");
    expect(remoteIni).toContain("SERVER_PORT=9601");
    expect(remoteIni).toContain("SERVER_HTTP_PORT=8082");

    expect(() =>
      generateAcRaceIni({
        sim: "ac",
        trackSlug: "spa",
        carSlug: "ks_ferrari_488_gt3",
        sessionMode: "race_group",
        durationMinutes: 15,
        serverHost: "10.0.0.8",
        httpPort: 99999,
      }),
    ).toThrow(RangeError);
  });

  it("builds properly URL-encoded Content Manager join URIs and rejects empty hosts", () => {
    const uri = buildContentManagerJoinUri("192.168.1.50", 8081, "p@ss word&x=1");
    expect(uri).toBe(
      "acmanager://race/online/join?ip=192.168.1.50&httpPort=8081&password=p%40ss%20word%26x%3D1",
    );

    const noPwd = buildContentManagerJoinUri("venue.local", 8082);
    expect(noPwd).toBe("acmanager://race/online/join?ip=venue.local&httpPort=8082");

    expect(() => buildContentManagerJoinUri("", 8081)).toThrow(RangeError);
    expect(() => buildContentManagerJoinUri("   ", 8081)).toThrow(RangeError);
    expect(() => buildContentManagerJoinUri("127.0.0.1", 0)).toThrow(RangeError);
    expect(() => buildContentManagerJoinUri("127.0.0.1", 70000)).toThrow(RangeError);
  });

  it("generates server bundle files, round-robin slots, and honors trafficEnabled=false override", () => {
    const bundle = acAdapter.generateServerBundle?.({
      serverName: "Shutoko Night",
      trackSlug: "shutoko",
      carSlugs: ["ks_toyota_supra_mkiv"],
      maxClients: 10,
      trafficEnabled: true,
      entries: [{ model: "ks_toyota_supra_mkiv", skin: "default", driverName: "Driver 1" }],
    });

    expect(bundle?.map((f) => f.path)).toEqual([
      "server_cfg.ini",
      "entry_list.ini",
      "extra_cfg.yml",
    ]);

    const roundRobinBundle = acAdapter.generateServerBundle?.({
      serverName: "Group GT3",
      trackSlug: "monza",
      carSlugs: ["ks_ferrari_488_gt3;evil", "ks_porsche_911_gt3_r_2016"],
      maxClients: 5,
      trafficEnabled: false,
      trafficConfig: {
        enabled: true,
        lives: 3,
        nearMissDistanceMeters: 2.8,
        minSpeedKmh: 80,
        nearMissCooldownMs: 1500,
        comboDecayMs: 4000,
        density: "medium",
      },
    });
    expect(roundRobinBundle?.map((f) => f.path)).toEqual([
      "server_cfg.ini",
      "entry_list.ini",
    ]);
    const entryList = roundRobinBundle!.find((f) => f.path === "entry_list.ini")!.content;
    for (let i = 0; i < 5; i++) {
      expect(entryList).toContain(`[CAR_${i}]`);
    }
    expect(entryList).not.toContain("[CAR_5]");
    expect(entryList).toContain("MODEL=ks_ferrari_488_gt3evil");
    expect(entryList).not.toContain(";");

    const clientFiles = acAdapter.generateClientConfig?.({
      sim: "ac",
      trackSlug: "monza",
      carSlug: "ks_ferrari_488_gt3",
      sessionMode: "practice",
      durationMinutes: 15,
    });
    expect(clientFiles?.map((f) => f.path)).toEqual(["race.ini"]);

    const joinUri = acAdapter.buildLaunchUri({
      sim: "ac",
      trackSlug: "monza",
      carSlug: "ks_ferrari_488_gt3",
      sessionMode: "race_group",
      durationMinutes: 15,
      serverHost: "  10.0.0.5  ",
      httpPort: 8081,
      password: "open pit",
    });
    expect(joinUri).toBe(
      "acmanager://race/online/join?ip=10.0.0.5&httpPort=8081&password=open%20pit",
    );

    const soloUri = acAdapter.buildLaunchUri({
      sim: "ac",
      trackSlug: "monza",
      carSlug: "ks_ferrari_488_gt3",
      sessionMode: "practice",
      durationMinutes: 15,
      serverHost: "   ",
      httpPort: 8081,
    });
    expect(soloUri).toBe("steam://rungameid/244210");
  });
});
