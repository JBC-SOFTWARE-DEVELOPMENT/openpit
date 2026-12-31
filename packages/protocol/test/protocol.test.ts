/**
 * Copyright (c) 2026 JBC Software Development LLC & OpenPit Contributors
 * SPDX-License-Identifier: MIT
 */
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import {
  CarInfoSchema,
  ChallengeSchema,
  DriverPassportSchema,
  HubLapRetractionSchema,
  HubLapSubmissionSchema,
  HubOutboxEventSchema,
  HubVenueRegistrationSchema,
  IncidentEventSchema,
  InterVenueCompetitionSchema,
  LapSchema,
  LaunchPresetSchema,
  LeaderboardConfigSchema,
  LeaderboardEntrySchema,
  LeaderboardMode,
  LeaderboardOrientation,
  LeaderboardViewSchema,
  LeagueEntrySchema,
  LeagueFormat,
  LeagueResultSchema,
  LeagueRoundSchema,
  LeagueSchema,
  LiveBroadcastMessageSchema,
  McpActionApprovalStatus,
  McpApprovalSchema,
  McpAuditLogSchema,
  McpPublicDriverSchema,
  McpPublicRigSchema,
  McpToolDefinitionSchema,
  OpenTrackEventSchema,
  OpenTrackGuestSchema,
  OrganizationSchema,
  PublicDriverSchema,
  RigCheckResultSchema,
  RigCheckStatus,
  RigLauncherPolicy,
  RigSchema,
  RigStatus,
  RigToServerMessageSchema,
  SIM_IDS,
  ServerToRigMessageSchema,
  SessionMode,
  SessionRigSchema,
  SessionSchema,
  SessionStatus,
  SessionType,
  SignUpFormSchema,
  SimCapabilitiesSchema,
  SimId,
  TelemetryFrameSchema,
  TrackInfoSchema,
  TrafficConfigSchema,
  TrafficRunSchema,
  TrafficScoreEventSchema,
  VenueDriverSchema,
  WaiverSubmissionSchema,
  toPublicDriver,
} from "../src/index.js";

const __dirname = dirname(fileURLToPath(import.meta.url));
const srcDir = resolve(__dirname, "../src");
const nowIso = "2026-12-30T01:00:00.000Z";

describe("@openpit/protocol sims", () => {
  it("validates all 7 supported sim ids and rejects unknown sims", () => {
    expect(SIM_IDS).toEqual(["ac", "acc", "iracing", "ams2", "rf2", "lmu", "ac-evo"]);
    for (const sim of SIM_IDS) {
      expect(SimId.parse(sim)).toBe(sim);
    }
    expect(SimId.safeParse("gt7").success).toBe(false);
  });

  it("validates sim capabilities, track info, and car info", () => {
    const caps = SimCapabilitiesSchema.parse({
      tier: "full",
      offlineCapable: true,
      shmTelemetry: true,
      udpTelemetry: true,
      httpTelemetry: false,
      dedicatedServer: true,
      serverConfigGen: true,
      trafficMode: true,
      liveTiming: true,
    });
    expect(caps.experimentalShm).toBe(false);

    const track = TrackInfoSchema.parse({
      sim: "ac",
      slug: "monza",
      name: "Autodromo Nazionale Monza",
      lengthMeters: 5793,
      spline: [
        { x: 0.1, z: 0.2 },
        { x: 0.5, z: 0.8 },
      ],
    });
    expect(track.official).toBe(true);

    const car = CarInfoSchema.parse({
      sim: "ac",
      slug: "ks_porsche_911_gt3_r_2016",
      name: "Porsche 911 GT3 R",
      carClass: "GT3",
    });
    expect(car.official).toBe(true);
  });
});

describe("@openpit/protocol rigs and presets", () => {
  it("validates rig enums, check results, rigs, and launch presets", () => {
    expect(RigStatus.options).toEqual([
      "offline",
      "idle",
      "demo",
      "waiting_start",
      "running",
      "paused",
      "ending",
    ]);
    expect(RigLauncherPolicy.options).toEqual([
      "locked_to_staff",
      "walkup_presets",
      "full_self_service",
    ]);
    expect(RigCheckStatus.options).toEqual(["ready", "ready_with_warnings", "not_ready"]);

    const check = RigCheckResultSchema.parse({
      rigId: "rig-1",
      status: "ready",
      checkedAt: nowIso,
      items: [{ name: "wheel", status: "ok", message: "Connected" }],
    });
    expect(check.status).toBe("ready");

    const rig = RigSchema.parse({
      id: "rig-1",
      name: "Rig 1",
      number: 1,
      status: "idle",
      launcherPolicy: "walkup_presets",
      createdAt: nowIso,
      updatedAt: nowIso,
    });
    expect(rig.zone).toBe("main");
    expect(rig.enabled).toBe(true);

    const preset = LaunchPresetSchema.parse({
      id: "preset-gt3",
      name: "GT3 Monza",
      sim: "ac",
      trackSlug: "monza",
      carSlug: "gt3_car",
      sessionMode: "hotlap",
      durationMinutes: 15,
      createdAt: nowIso,
      updatedAt: nowIso,
    });
    expect(preset.startClockWhenReady).toBe(true);
  });
});

describe("@openpit/protocol sessions, telemetry, and traffic", () => {
  it("validates session enums and traffic lives bounds (1-9)", () => {
    expect(SessionType.options).toEqual([
      "solo",
      "group",
      "open_track",
      "challenge",
      "league",
      "demo",
    ]);
    expect(SessionMode.options).toEqual([
      "practice",
      "hotlap",
      "race_ai",
      "race_group",
      "traffic",
    ]);
    expect(SessionStatus.options).toContain("waiting_start");

    expect(TrafficConfigSchema.parse({ lives: 1 }).lives).toBe(1);
    expect(TrafficConfigSchema.parse({ lives: 9 }).lives).toBe(9);
    expect(TrafficConfigSchema.safeParse({ lives: 0 }).success).toBe(false);
    expect(TrafficConfigSchema.safeParse({ lives: 10 }).success).toBe(false);
  });

  it("validates session, session rig, open track, lap, traffic run, incident, and score event", () => {
    const session = SessionSchema.parse({
      id: "sess-1",
      type: "group",
      mode: "race_group",
      status: "waiting_start",
      sim: "ac",
      trackSlug: "spa",
      carSlug: "gt3_car",
      durationMinutes: 20,
      createdAt: nowIso,
      updatedAt: nowIso,
    });
    expect(session.zone).toBe("main");

    const sr = SessionRigSchema.parse({
      id: "sr-1",
      sessionId: "sess-1",
      rigId: "rig-1",
      carSlug: "gt3_car",
      status: "waiting_start",
    });
    expect(sr.extendedSeconds).toBe(0);

    const otEvent = OpenTrackEventSchema.parse({
      id: "ot-1",
      name: "Friday Party",
      slug: "friday-party",
      sim: "ac",
      trackSlug: "srp",
      carSlug: "jdm_car",
      mode: "traffic",
      durationMinutes: 10,
      rigIds: ["rig-1", "rig-2"],
      status: "active",
      createdAt: nowIso,
      updatedAt: nowIso,
    });
    expect(otEvent.mode).toBe("traffic");

    const guest = OpenTrackGuestSchema.parse({
      id: "guest-1",
      eventId: "ot-1",
      displayName: "Alex",
      status: "queued",
      queuePosition: 0,
      createdAt: nowIso,
      updatedAt: nowIso,
    });
    expect(guest.runsCompleted).toBe(0);

    const lap = LapSchema.parse({
      id: "lap-1",
      sessionId: "sess-1",
      rigId: "rig-1",
      sim: "ac",
      trackSlug: "spa",
      carSlug: "gt3_car",
      lapNumber: 2,
      lapTimeMs: 138420,
      sectorTimesMs: [40100, 62200, 36120],
      isValid: true,
      recordedAt: nowIso,
    });
    expect(lap.version).toBe(1);

    const run = TrafficRunSchema.parse({
      id: "tr-1",
      sessionId: "sess-1",
      rigId: "rig-1",
      score: 12500,
      maxCombo: 6,
      nearMissCount: 14,
      crashCount: 3,
      livesInitial: 3,
      livesRemaining: 0,
      topSpeedKmh: 245.5,
      endedByZeroLives: true,
      startedAt: nowIso,
    });
    expect(run.endedByZeroLives).toBe(true);

    const incident = IncidentEventSchema.parse({
      rigId: "rig-1",
      sim: "ac",
      type: "cut",
      timestampMs: 1000,
    });
    expect(incident.severity).toBe("minor");

    const scoreEvt = TrafficScoreEventSchema.parse({
      sessionId: "sess-1",
      rigId: "rig-1",
      type: "near_miss",
      pointsDelta: 500,
      totalScore: 1500,
      combo: 3,
      livesRemaining: 3,
      speedKmh: 160,
      timestampMs: 2000,
    });
    expect(scoreEvt.pointsDelta).toBe(500);
  });

  it("validates TelemetryFrameSchema bounds and optional sim-specific fields", () => {
    const valid = TelemetryFrameSchema.parse({
      rigId: "rig-1",
      sim: "ac",
      timestampMs: 1700000000000,
      trackSlug: "monza",
      carSlug: "gt3_car",
      speedKmh: 215.4,
      rpm: 7800,
      gear: 5,
      throttle: 0.95,
      brake: 0,
      steer: -0.12,
      lapNumber: 3,
      currentLapMs: 45123,
      lastLapMs: null,
      bestLapMs: 108200,
      sectorIndex: 1,
      normalizedSplinePos: 0.42,
      worldX: 120.5,
      worldZ: -33.2,
      isValidLap: true,
      inPit: false,
      flags: ["green"],
    });
    expect(valid.normalizedSplinePos).toBe(0.42);
    expect(valid.fixedSetup).toBeUndefined();

    expect(
      TelemetryFrameSchema.safeParse({
        ...valid,
        normalizedSplinePos: 1.05,
      }).success,
    ).toBe(false);

    expect(
      TelemetryFrameSchema.safeParse({
        ...valid,
        normalizedSplinePos: -0.01,
      }).success,
    ).toBe(false);
  });
});

describe("@openpit/protocol competitions and leaderboards", () => {
  it("validates league formats and competition schemas", () => {
    expect(LeagueFormat.options).toEqual([
      "classic",
      "sprint_feature",
      "double_header",
      "heats_mains",
      "custom",
    ]);

    ChallengeSchema.parse({
      id: "ch-1",
      name: "Monza Hotlap",
      slug: "monza-hotlap",
      sim: "ac",
      trackSlug: "monza",
      carSlug: "gt3_car",
      fixedSetup: true,
      assistsAllowed: false,
      startsAt: nowIso,
      endsAt: nowIso,
      active: true,
      createdAt: nowIso,
      updatedAt: nowIso,
    });

    LeagueSchema.parse({
      id: "lg-1",
      name: "Spring GT3",
      slug: "spring-gt3",
      sim: "ac",
      format: "heats_mains",
      fixedSetup: false,
      pointsTable: [25, 18, 15, 12, 10],
      status: "active",
      createdAt: nowIso,
      updatedAt: nowIso,
    });

    LeagueEntrySchema.parse({
      id: "le-1",
      leagueId: "lg-1",
      driverId: "drv-1",
      driverPublicId: "pub-1",
      displayName: "Jordan",
      status: "confirmed",
      createdAt: nowIso,
    });

    LeagueRoundSchema.parse({
      id: "lr-1",
      leagueId: "lg-1",
      roundNumber: 1,
      name: "Round 1",
      trackSlug: "monza",
      status: "scheduled",
      createdAt: nowIso,
    });

    LeagueResultSchema.parse({
      id: "res-1",
      roundId: "lr-1",
      leagueId: "lg-1",
      entryId: "le-1",
      driverPublicId: "pub-1",
      displayName: "Jordan",
      position: 1,
      lapsCompleted: 10,
      points: 25,
      status: "finished",
      createdAt: nowIso,
    });
  });

  it("validates leaderboard schemas", () => {
    expect(LeaderboardOrientation.options).toEqual(["landscape", "portrait"]);
    expect(LeaderboardMode.options).toContain("global_merged");

    const config = LeaderboardConfigSchema.parse({
      id: "lb-1",
      slug: "main-tv",
      title: "Fastest Laps",
      sim: "ac",
      mode: "hotlap",
      orientation: "landscape",
      createdAt: nowIso,
      updatedAt: nowIso,
    });

    const entry = LeaderboardEntrySchema.parse({
      rank: 1,
      driverPublicId: "pub-1",
      displayName: "Jordan",
      handle: "jordan_r",
      sim: "ac",
      trackSlug: "monza",
      carSlug: "gt3_car",
      lapTimeMs: 108500,
      recordedAt: nowIso,
    });

    const view = LeaderboardViewSchema.parse({
      config,
      entries: [entry],
      generatedAt: nowIso,
      totalEntries: 1,
    });
    expect(view.entries).toHaveLength(1);
  });
});

describe("@openpit/protocol zero-PII enforcement", () => {
  const privateVenueDriver = {
    id: "drv-internal-1",
    publicId: "pub-abc-123",
    displayName: "Sam Driver",
    handle: "sam_d",
    passportId: "pp-xyz",
    organizationId: "org-1",
    organizationName: "Apex Club",
    email: "sam@example.com",
    phone: "+1-555-0199",
    waiverSignedAt: nowIso,
    waiverVersion: "v1.0",
    waiverConsentText: "I agree to terms.",
    tags: ["vip", "minor-flagged"],
    isEventGuest: false,
    createdAt: nowIso,
  };

  it("validates VenueDriverSchema, OrganizationSchema, SignUpFormSchema, and WaiverSubmissionSchema", () => {
    OrganizationSchema.parse({
      id: "org-1",
      name: "Apex Club",
      slug: "apex-club",
      createdAt: nowIso,
      updatedAt: nowIso,
    });
    const parsedDriver = VenueDriverSchema.parse(privateVenueDriver);
    expect(parsedDriver.email).toBe("sam@example.com");

    SignUpFormSchema.parse({
      id: "form-1",
      slug: "walkup",
      title: "Walk-Up Waiver",
      waiverVersion: "v1.0",
      waiverConsentText: "I agree.",
      requireEmail: true,
      requirePhone: false,
      active: true,
      createdAt: nowIso,
      updatedAt: nowIso,
    });

    WaiverSubmissionSchema.parse({
      formSlug: "walkup",
      displayName: "Sam Driver",
      email: "sam@example.com",
      waiverVersion: "v1.0",
      waiverAccepted: true,
      signatureName: "Sam Driver",
    });
  });

  it("strictly rejects PII fields on PublicDriverSchema", () => {
    const base = {
      publicId: "pub-1",
      displayName: "Sam",
      handle: "sam_d",
      passportId: "pp-1",
      organizationName: "Apex",
    };
    expect(PublicDriverSchema.safeParse(base).success).toBe(true);

    for (const [k, v] of [
      ["email", "sam@example.com"],
      ["phone", "555-0100"],
      ["waiverSignedAt", nowIso],
      ["waiverVersion", "v1"],
      ["waiverConsentText", "text"],
      ["tags", ["vip"]],
      ["id", "drv-1"],
      ["isEventGuest", true],
    ] as const) {
      expect(PublicDriverSchema.safeParse({ ...base, [k]: v }).success, `should reject ${k}`).toBe(
        false,
      );
    }
  });

  it("toPublicDriver strips every private field and validates strictly", () => {
    const pub = toPublicDriver(privateVenueDriver);
    expect(pub).toEqual({
      publicId: "pub-abc-123",
      displayName: "Sam Driver",
      handle: "sam_d",
      passportId: "pp-xyz",
      organizationName: "Apex Club",
    });
    expect("email" in pub).toBe(false);
    expect("phone" in pub).toBe(false);
    expect("waiverSignedAt" in pub).toBe(false);
    expect("waiverVersion" in pub).toBe(false);
    expect("waiverConsentText" in pub).toBe(false);
    expect("tags" in pub).toBe(false);
    expect("id" in pub).toBe(false);
  });

  it("strictly rejects PII fields on HubLapSubmissionSchema and HubLapRetractionSchema", () => {
    const validSubmission = {
      eventId: "evt-1",
      version: 1,
      venueSlug: "miami-hq",
      lapId: "lap-1",
      driverPublicId: "pub-1",
      passportId: "pp-1",
      driverHandle: "sam_d",
      sim: "ac",
      trackSlug: "monza",
      carSlug: "gt3_car",
      carClass: "GT3",
      lapTimeMs: 108450,
      sectorTimesMs: [35000, 38000, 35450],
      isValid: true,
      verifiedContent: true,
      fixedSetup: false,
      assistsUsed: [],
      recordedAt: nowIso,
    };
    expect(HubLapSubmissionSchema.safeParse(validSubmission).success).toBe(true);

    const { lapId: _omittedLapId, ...submissionWithoutLapId } = validSubmission;
    expect(HubLapSubmissionSchema.safeParse(submissionWithoutLapId).success).toBe(false);
    expect(HubLapSubmissionSchema.safeParse({ ...validSubmission, lapId: "" }).success).toBe(
      false,
    );

    for (const [k, v] of [
      ["email", "a@b.com"],
      ["phone", "555-1234"],
      ["waiverSignedAt", nowIso],
      ["waiverVersion", "v1"],
      ["waiverConsentText", "consent"],
      ["tags", ["vip"]],
    ] as const) {
      expect(
        HubLapSubmissionSchema.safeParse({ ...validSubmission, [k]: v }).success,
        `HubLapSubmissionSchema should reject ${k}`,
      ).toBe(false);
    }

    const validRetraction = {
      eventId: "evt-2",
      version: 2,
      venueSlug: "miami-hq",
      lapId: "lap-1",
      reason: "track_limits_cut",
      retractedAt: nowIso,
    };
    expect(HubLapRetractionSchema.safeParse(validRetraction).success).toBe(true);

    for (const [k, v] of [
      ["email", "a@b.com"],
      ["phone", "555-1234"],
      ["waiver_signed_at", nowIso],
      ["tags", ["vip"]],
    ] as const) {
      expect(
        HubLapRetractionSchema.safeParse({ ...validRetraction, [k]: v }).success,
        `HubLapRetractionSchema should reject ${k}`,
      ).toBe(false);
    }

    const outboxBase = {
      id: "out-1",
      peerId: "peer-1",
      eventId: "evt-1",
      status: "pending" as const,
      nextAttemptAt: nowIso,
      createdAt: nowIso,
      updatedAt: nowIso,
    };
    HubOutboxEventSchema.parse({
      ...outboxBase,
      eventType: "lap.upsert",
      payload: validSubmission,
    });
    HubOutboxEventSchema.parse({
      ...outboxBase,
      eventId: "evt-2",
      eventType: "lap.retract",
      payload: validRetraction,
    });
    expect(
      HubOutboxEventSchema.safeParse({
        ...outboxBase,
        eventType: "lap.upsert",
        payload: validRetraction,
      }).success,
    ).toBe(false);
    expect(
      HubOutboxEventSchema.safeParse({
        ...outboxBase,
        eventType: "lap.retract",
        payload: validSubmission,
      }).success,
    ).toBe(false);

    HubVenueRegistrationSchema.parse({
      venueSlug: "miami-hq",
      name: "Miami Sim HQ",
      createdAt: nowIso,
    });

    InterVenueCompetitionSchema.parse({
      id: "ivc-1",
      name: "Global GT3 Cup",
      slug: "global-gt3-cup",
      inviteCode: "OPENPIT2026",
      sim: "ac",
      trackSlug: "spa",
      carSlug: "gt3_car",
      status: "open",
      createdAt: nowIso,
    });

    DriverPassportSchema.parse({
      passportId: "pp-1",
      handle: "sam_d",
      displayName: "Sam D",
      createdAt: nowIso,
    });
  });

  it("strictly rejects PII fields on MCP public DTOs", () => {
    expect(McpActionApprovalStatus.options).toEqual([
      "pending",
      "approved",
      "rejected",
      "expired",
    ]);

    McpToolDefinitionSchema.parse({
      name: "rig.end_session",
      description: "Ends an active session on a rig",
      requiresApproval: true,
      inputSchema: { type: "object" },
    });

    McpApprovalSchema.parse({
      id: "apr-1",
      toolName: "rig.end_session",
      summary: "End Rig 1 session",
      args: { rigId: "rig-1" },
      status: "pending",
      requestedBy: "mcp-agent",
      createdAt: nowIso,
      expiresAt: nowIso,
    });

    McpAuditLogSchema.parse({
      id: "aud-1",
      actor: "mcp-agent",
      toolName: "rig.end_session",
      argsSummary: { rigId: "rig-1" },
      outcome: "pending_approval",
      approvalId: "apr-1",
      createdAt: nowIso,
    });

    const pubRig = {
      id: "rig-1",
      name: "Rig 1",
      zone: "main",
      number: 1,
      status: "idle",
    };
    expect(McpPublicRigSchema.safeParse(pubRig).success).toBe(true);
    expect(McpPublicRigSchema.safeParse({ ...pubRig, ipAddress: "10.0.0.5" }).success).toBe(false);

    const pubDriver = {
      publicId: "pub-1",
      displayName: "Sam",
      handle: "sam_d",
    };
    expect(McpPublicDriverSchema.safeParse(pubDriver).success).toBe(true);
    expect(
      McpPublicDriverSchema.safeParse({ ...pubDriver, email: "sam@example.com" }).success,
    ).toBe(false);
    expect(McpPublicDriverSchema.safeParse({ ...pubDriver, phone: "555-0100" }).success).toBe(
      false,
    );
    expect(
      McpPublicDriverSchema.safeParse({ ...pubDriver, waiverSignedAt: nowIso }).success,
    ).toBe(false);
    expect(McpPublicDriverSchema.safeParse({ ...pubDriver, tags: ["vip"] }).success).toBe(false);
  });
});

describe("@openpit/protocol WebSocket discriminated unions", () => {
  it("parses all RigToServerMessageSchema variants and rejects unknown type", () => {
    const messages = [
      { type: "rig.hello", rigId: "rig-1", agentVersion: "0.1.0", simsAvailable: ["ac"] },
      { type: "rig.heartbeat", rigId: "rig-1", status: "idle", timestampMs: 1000 },
      {
        type: "rig.check",
        rigId: "rig-1",
        result: { rigId: "rig-1", status: "ready", checkedAt: nowIso, items: [] },
      },
      {
        type: "rig.telemetry",
        rigId: "rig-1",
        frame: {
          rigId: "rig-1",
          sim: "ac",
          timestampMs: 1000,
          trackSlug: "monza",
          carSlug: "gt3_car",
          speedKmh: 180,
          rpm: 6500,
          gear: 4,
          throttle: 1,
          brake: 0,
          steer: 0,
          lapNumber: 1,
          currentLapMs: 12000,
          sectorIndex: 0,
          normalizedSplinePos: 0.2,
          worldX: 0,
          worldZ: 0,
          isValidLap: true,
          inPit: false,
          flags: [],
        },
      },
      {
        type: "rig.lap_completed",
        rigId: "rig-1",
        lap: {
          id: "lap-1",
          sessionId: "sess-1",
          rigId: "rig-1",
          sim: "ac",
          trackSlug: "monza",
          carSlug: "gt3_car",
          lapNumber: 1,
          lapTimeMs: 110000,
          isValid: true,
          recordedAt: nowIso,
        },
      },
      {
        type: "rig.incident",
        rigId: "rig-1",
        incident: { rigId: "rig-1", sim: "ac", type: "collision", timestampMs: 2000 },
      },
      {
        type: "rig.session_state",
        rigId: "rig-1",
        state: "running",
        timestampMs: 3000,
      },
      {
        type: "rig.input_nav",
        rigId: "rig-1",
        action: "confirm",
        timestampMs: 4000,
      },
    ];

    for (const msg of messages) {
      expect(RigToServerMessageSchema.parse(msg).type).toBe(msg.type);
    }
    expect(RigToServerMessageSchema.safeParse({ type: "rig.unknown" }).success).toBe(false);
  });

  it("parses all ServerToRigMessageSchema variants and rejects unknown type", () => {
    const messages = [
      {
        type: "server.welcome",
        rigId: "rig-1",
        serverVersion: "0.1.0",
        launcherPolicy: "walkup_presets",
        serverTimeMs: 1000,
      },
      {
        type: "rig.launch",
        sessionId: "sess-1",
        sim: "ac",
        trackSlug: "monza",
        carSlug: "gt3_car",
        sessionMode: "hotlap",
        durationMinutes: 15,
      },
      {
        type: "rig.start_clock",
        sessionId: "sess-1",
        clockStartedAt: nowIso,
        clockEndsAt: nowIso,
      },
      {
        type: "rig.extend_time",
        sessionId: "sess-1",
        addSeconds: 300,
        clockEndsAt: nowIso,
      },
      { type: "rig.pause", sessionId: "sess-1" },
      { type: "rig.resume", sessionId: "sess-1" },
      { type: "rig.end_session", sessionId: "sess-1" },
      { type: "rig.run_check", requestId: "req-1" },
      { type: "rig.message", text: "Box this lap" },
      { type: "rig.demo_control", action: "start" },
    ];

    for (const msg of messages) {
      expect(ServerToRigMessageSchema.parse(msg).type).toBe(msg.type);
    }
    expect(ServerToRigMessageSchema.safeParse({ type: "server.unknown" }).success).toBe(false);
  });

  it("parses all LiveBroadcastMessageSchema variants and rejects unknown type", () => {
    const messages = [
      {
        type: "rig.updated",
        rig: {
          id: "rig-1",
          name: "Rig 1",
          number: 1,
          status: "idle",
          launcherPolicy: "locked_to_staff",
          createdAt: nowIso,
          updatedAt: nowIso,
        },
      },
      { type: "telemetry.batch", frames: [], sentAtMs: 1000 },
      {
        type: "lap.completed",
        lap: {
          id: "lap-1",
          sessionId: "sess-1",
          rigId: "rig-1",
          sim: "ac",
          trackSlug: "monza",
          carSlug: "gt3_car",
          lapNumber: 1,
          lapTimeMs: 108000,
          isValid: true,
          recordedAt: nowIso,
        },
      },
      {
        type: "traffic.updated",
        event: {
          sessionId: "sess-1",
          rigId: "rig-1",
          type: "near_miss",
          pointsDelta: 300,
          totalScore: 300,
          combo: 1,
          livesRemaining: 3,
          speedKmh: 150,
          timestampMs: 1000,
        },
      },
      { type: "leaderboard.invalidated", leaderboardIds: ["lb-1"] },
      { type: "open_track.queue_updated", eventId: "ot-1", guests: [] },
      {
        type: "ai.approval_requested",
        approval: {
          id: "apr-1",
          toolName: "rig.end_session",
          summary: "End Rig 1",
          args: {},
          status: "pending",
          requestedBy: "mcp",
          createdAt: nowIso,
          expiresAt: nowIso,
        },
      },
      {
        type: "ai.approval_resolved",
        approval: {
          id: "apr-1",
          toolName: "rig.end_session",
          summary: "End Rig 1",
          args: {},
          status: "approved",
          requestedBy: "mcp",
          resolvedBy: "admin",
          createdAt: nowIso,
          expiresAt: nowIso,
          resolvedAt: nowIso,
        },
      },
      {
        type: "incident.recorded",
        incident: { rigId: "rig-1", sim: "ac", type: "spin", timestampMs: 5000 },
      },
    ];

    for (const msg of messages) {
      expect(LiveBroadcastMessageSchema.parse(msg).type).toBe(msg.type);
    }
    expect(LiveBroadcastMessageSchema.safeParse({ type: "live.unknown" }).success).toBe(false);
  });
});

describe("@openpit/protocol browser-safety invariant", () => {
  it("contains zero node:* or Node built-in imports anywhere reachable from src/index.ts", () => {
    const visited = new Set<string>();
    const queue = [resolve(srcDir, "index.ts")];
    const importRegex = /(?:import|export)\s+(?:type\s+)?(?:[\s\S]*?\s+from\s+)?["']([^"']+)["']/g;
    const forbidden = new Set(["crypto", "fs", "path", "http", "https", "net", "os", "sqlite"]);

    while (queue.length > 0) {
      const file = queue.pop()!;
      if (visited.has(file)) continue;
      visited.add(file);

      const content = readFileSync(file, "utf8");
      for (const match of content.matchAll(importRegex)) {
        const spec = match[1];
        expect(spec.startsWith("node:"), `${file} must not import ${spec}`).toBe(false);
        expect(forbidden.has(spec), `${file} must not import Node builtin ${spec}`).toBe(false);
        expect(spec.includes("hmac"), `${file} must not export/import hmac module`).toBe(false);

        if (spec.startsWith(".")) {
          const tsPath = resolve(dirname(file), spec.replace(/\.js$/, ".ts"));
          queue.push(tsPath);
        }
      }
    }

    expect(visited.size).toBeGreaterThanOrEqual(9);
  });
});
