/**
 * Copyright (c) 2026 JBC Software Development LLC & OpenPit Contributors
 * SPDX-License-Identifier: MIT
 */
import { describe, expect, it } from "vitest";
import {
  openVenueDatabase,
  VenueRepository,
  RigRepository,
  DriverRepository,
  SessionRepository,
  OpenTrackRepository,
  CompetitionRepository,
  IntegrationRepository,
} from "../src/index.js";

describe("Venue, Rig, Driver, Session, OpenTrack, Competition, and Integration repositories", () => {
  it("handles venue settings, admin auth/sessions, device pairings, and api keys", () => {
    const db = openVenueDatabase(":memory:");
    try {
      const repo = new VenueRepository(db);
      const updated = repo.updateSettings({
        name: "OpenPit Miami",
        slug: "openpit-miami",
        mcpApprovalMode: "in_band",
        rigLauncherPolicy: "walkup_presets",
      });
      expect(updated.mcpApprovalMode).toBe("in_band");
      expect(updated.rigLauncherPolicy).toBe("walkup_presets");

      const admin = repo.createAdminUser({
        username: "boss",
        passwordHash: "scrypt$hash",
        role: "owner",
      });
      expect(repo.getAdminUserByUsername("boss")?.id).toBe(admin.id);

      const sess = repo.createAdminSession({
        tokenHash: "sess-hash-1",
        adminUserId: admin.id,
        expiresAt: "2027-01-01T00:00:00.000Z",
      });
      expect(repo.getAdminSession(sess.tokenHash)?.adminUserId).toBe(admin.id);
      expect(repo.deleteAdminSession(sess.tokenHash)).toBe(true);
      expect(repo.getAdminSession(sess.tokenHash)).toBeNull();

      const pairing = repo.createDevicePairing({
        kind: "tv",
        label: "Lobby TV 1",
        pairingCode: "AB12CD",
        pairingExpiresAt: "2026-12-30T02:00:00.000Z",
      });
      expect(repo.getDevicePairingByCode("AB12CD")?.id).toBe(pairing.id);
      const paired = repo.completeDevicePairing(pairing.id, "tv-tok-hash");
      expect(paired?.tokenHash).toBe("tv-tok-hash");
      // Cannot re-pair an already-paired device
      expect(repo.completeDevicePairing(pairing.id, "tv-tok-hijack")).toBeNull();
      expect(repo.getDevicePairingById(pairing.id)?.tokenHash).toBe("tv-tok-hash");
      expect(repo.revokeDevicePairing(pairing.id)?.revokedAt).toBeTruthy();

      // Cannot pair a revoked device
      const revokedPairing = repo.createDevicePairing({
        kind: "kiosk",
        label: "Front Kiosk",
        pairingCode: "XY99ZZ",
      });
      repo.revokeDevicePairing(revokedPairing.id);
      expect(repo.completeDevicePairing(revokedPairing.id, "kiosk-tok")).toBeNull();
      expect(repo.getDevicePairingById(revokedPairing.id)?.tokenHash).toBeNull();

      const key = repo.createApiKey({
        label: "MCP Key",
        scope: "mcp",
        keyPrefix: "op_mcp_",
        keyHash: "key-hash-1",
      });
      expect(repo.getApiKeyByHash("key-hash-1")?.id).toBe(key.id);
      repo.touchApiKeyLastUsed(key.id, "2026-12-30T01:00:00.000Z");
      expect(repo.getApiKeyById(key.id)?.lastUsedAt).toBe("2026-12-30T01:00:00.000Z");
      expect(repo.revokeApiKey(key.id)?.revokedAt).toBeTruthy();
    } finally {
      db.close();
    }
  });

  it("handles rigs, presets, sessions, session_rigs, signup forms, waivers, and sponsor CSV export", () => {
    const db = openVenueDatabase(":memory:");
    try {
      const rigRepo = new RigRepository(db);
      const driverRepo = new DriverRepository(db);
      const sessionRepo = new SessionRepository(db);

      const rig = rigRepo.createRig({ name: "Sim 01", zone: "vip", sortOrder: 1 });
      const preset = rigRepo.createLaunchPreset({
        name: "Monza GT3",
        sim: "acc",
        mode: "hotlap",
        trackSlug: "monza",
        carSlug: "ferrari_296_gt3",
        durationMinutes: 15,
        startClockWhenReady: true,
        assists: { tc: 3, abs: 2 },
      });
      expect(preset.startClockWhenReady).toBe(true);
      expect(preset.assists).toEqual({ tc: 3, abs: 2 });

      const form = driverRepo.createSignupForm({
        slug: "walkin-waiver",
        title: "OpenPit Waiver",
        waiverText: "Drive safe",
        waiverVersion: "1.0",
        sponsorName: "Apex Energy",
        active: true,
      });
      const optedInDriver = driverRepo.createDriver({
        displayName: "Elena",
        handle: "elena",
        email: "elena@example.com",
        phone: "555-0001",
        tags: ["vip"],
      });
      const optedOutDriver = driverRepo.createDriver({
        displayName: "Noah",
        handle: "noah",
        email: "noah@example.com",
      });

      const pub = driverRepo.getPublicDriverById(optedInDriver.id);
      expect(pub).toEqual({
        publicId: optedInDriver.publicId,
        displayName: "Elena",
        handle: "elena",
        passportId: null,
        organizationName: null,
      });

      driverRepo.createWaiverSubmission({
        formId: form.id,
        driverId: optedInDriver.id,
        answers: { experience: "intermediate" },
        consentText: "I agree",
        waiverVersion: "1.0",
        sponsorOptIn: true,
      });
      driverRepo.createWaiverSubmission({
        formId: form.id,
        driverId: optedOutDriver.id,
        answers: { experience: "beginner" },
        consentText: "I agree",
        waiverVersion: "1.0",
        sponsorOptIn: false,
      });

      const sponsorCsv = driverRepo.exportSponsorOptInCsv(form.id);
      expect(sponsorCsv).toContain("elena@example.com");
      expect(sponsorCsv).not.toContain("noah@example.com");

      const session = sessionRepo.createSession({
        type: "group",
        mode: "race_group",
        status: "waiting_start",
        sim: "acc",
        trackSlug: "monza",
        carSlug: "ferrari_296_gt3",
        durationMinutes: 20,
        isPublicRemoteJoin: true,
        remoteSeats: 4,
      });
      expect(session.isPublicRemoteJoin).toBe(true);

      const sr = sessionRepo.assignRig({
        sessionId: session.id,
        rigId: rig.id,
        driverId: optedInDriver.id,
        carSlug: "ferrari_296_gt3",
      });
      expect(sr.rigId).toBe(rig.id);
      expect(sessionRepo.markRigLeft(session.id, rig.id)?.leftAt).toBeTruthy();
    } finally {
      db.close();
    }
  });

  it("handles open track queue reorder/move/pause/advance", () => {
    const db = openVenueDatabase(":memory:");
    try {
      const rigRepo = new RigRepository(db);
      const otRepo = new OpenTrackRepository(db);

      const rig = rigRepo.createRig({ name: "Bay 1" });
      const ev = otRepo.createEvent({
        name: "Friday Night Open Track",
        mode: "laps",
        sim: "ac",
        trackSlug: "monza",
        carSlug: "mx5",
        rigIds: [rig.id],
        minutesPerGuest: 5,
        autoAdvance: true,
      });
      expect(ev.autoAdvance).toBe(true);

      const g1 = otRepo.addGuest({ eventId: ev.id, guestName: "Guest 1" });
      const g2 = otRepo.addGuest({ eventId: ev.id, guestName: "Guest 2" });
      const g3 = otRepo.addGuest({ eventId: ev.id, guestName: "Guest 3" });

      const reordered = otRepo.reorderGuests(ev.id, [g3.id, g1.id, g2.id]);
      expect(reordered.map((g) => g.guestName)).toEqual(["Guest 3", "Guest 1", "Guest 2"]);

      const moved = otRepo.moveGuest(g2.id, 0);
      expect(moved.map((g) => g.guestName)).toEqual(["Guest 2", "Guest 3", "Guest 1"]);

      const step1 = otRepo.advanceRig(ev.id, rig.id);
      expect(step1.completed).toBeNull();
      expect(step1.assigned?.id).toBe(g2.id);
      expect(step1.assigned?.status).toBe("assigned");

      const paused = otRepo.pauseGuest(g2.id, 120000);
      expect(paused?.status).toBe("paused");
      expect(paused?.remainingMs).toBe(120000);

      // Re-assign g2 to rig and advance to g3
      otRepo.updateGuest(g2.id, { status: "racing", assignedRigId: rig.id });
      const step2 = otRepo.advanceRig(ev.id, rig.id);
      expect(step2.completed?.id).toBe(g2.id);
      expect(step2.completed?.status).toBe("done");
      expect(step2.completed?.runsCompleted).toBe(1);
      expect(step2.assigned?.id).toBe(g3.id);
    } finally {
      db.close();
    }
  });

  it("handles challenges, leagues, standings computation, and integrations", () => {
    const db = openVenueDatabase(":memory:");
    try {
      const driverRepo = new DriverRepository(db);
      const compRepo = new CompetitionRepository(db);
      const intRepo = new IntegrationRepository(db);

      const d1 = driverRepo.createDriver({ displayName: "Driver 1", handle: "d1" });
      const d2 = driverRepo.createDriver({ displayName: "Driver 2", handle: "d2" });

      const ch = compRepo.createChallenge({
        title: "December Time Attack",
        sim: "acc",
        trackSlug: "imola",
        carSlug: "gt3_porsche",
        startsAt: "2026-12-01T00:00:00.000Z",
        endsAt: "2026-12-31T23:59:59.000Z",
        accessScope: "both",
        status: "active",
      });
      expect(ch.accessScope).toBe("both");

      const league = compRepo.createLeague({
        name: "Winter GT3",
        sim: "acc",
        format: "classic",
        points: [25, 18, 15],
        status: "active",
      });
      compRepo.addLeagueEntry({ leagueId: league.id, driverId: d1.id, checkedIn: true });
      compRepo.addLeagueEntry({ leagueId: league.id, driverId: d2.id, checkedIn: true });

      const r1 = compRepo.createLeagueRound({
        leagueId: league.id,
        roundNumber: 1,
        name: "Round 1",
        trackSlug: "monza",
        stage: "complete",
      });
      const r2 = compRepo.createLeagueRound({
        leagueId: league.id,
        roundNumber: 2,
        name: "Round 2",
        trackSlug: "spa",
        stage: "complete",
      });

      compRepo.recordLeagueResult({
        roundId: r1.id,
        leagueId: league.id,
        driverId: d1.id,
        position: 1,
        bestLapMs: 107000,
        pointsAwarded: 25,
      });
      compRepo.recordLeagueResult({
        roundId: r1.id,
        leagueId: league.id,
        driverId: d2.id,
        position: 2,
        bestLapMs: 107500,
        pointsAwarded: 18,
      });
      compRepo.recordLeagueResult({
        roundId: r2.id,
        leagueId: league.id,
        driverId: d1.id,
        position: 2,
        bestLapMs: 135000,
        disqualified: true,
        pointsAwarded: 18,
      });
      compRepo.recordLeagueResult({
        roundId: r2.id,
        leagueId: league.id,
        driverId: d2.id,
        position: 1,
        bestLapMs: 135500,
        pointsAwarded: 25,
      });

      const standings = compRepo.computeStandings(league.id);
      expect(standings[0].driverId).toBe(d2.id);
      expect(standings[0].points).toBe(43);
      expect(standings[0].wins).toBe(1);
      expect(standings[1].driverId).toBe(d1.id);
      expect(standings[1].points).toBe(25); // DSQ excluded

      const wh = intRepo.createWebhook({
        label: "Site Hook",
        url: "https://example.com/hook",
        secret: "s3cr3t",
        events: ["lap.created"],
        enabled: true,
      });
      expect(wh.enabled).toBe(true);
      expect(intRepo.listWebhooks(true)).toHaveLength(1);

      const disc = intRepo.createDiscordIntegration({
        label: "Alerts",
        webhookUrl: "https://discord.com/api/webhooks/1/a",
        events: ["challenge.record"],
        enabled: false,
      });
      expect(disc.enabled).toBe(false);
      expect(intRepo.listDiscordIntegrations(true)).toHaveLength(0);
    } finally {
      db.close();
    }
  });
});
