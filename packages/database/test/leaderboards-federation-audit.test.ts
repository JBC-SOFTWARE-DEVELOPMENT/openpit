/**
 * Copyright (c) 2026 JBC Software Development LLC & OpenPit Contributors
 * SPDX-License-Identifier: MIT
 */
import { describe, expect, it } from "vitest";
import {
  openVenueDatabase,
  RigRepository,
  DriverRepository,
  SessionRepository,
  LapRepository,
  TrafficRepository,
  LeaderboardRepository,
  FederationRepository,
  AuditRepository,
} from "../src/index.js";

describe("LeaderboardRepository filtering and global cache merging", () => {
  it("deduplicates best lap per driver, filters by org/sim/track/car/class/dateRange, and merges global cache", () => {
    const db = openVenueDatabase(":memory:");
    try {
      const rigRepo = new RigRepository(db);
      const driverRepo = new DriverRepository(db);
      const sessionRepo = new SessionRepository(db);
      const lapRepo = new LapRepository(db);
      const boardRepo = new LeaderboardRepository(db);
      const fedRepo = new FederationRepository(db);

      const rig = rigRepo.createRig({ name: "Rig 1" });
      const orgA = driverRepo.createOrganization({ name: "Team Apex", slug: "team-apex" });
      const orgB = driverRepo.createOrganization({ name: "Team Drift", slug: "team-drift" });

      const alice = driverRepo.createDriver({
        displayName: "Alice",
        handle: "alice",
        organizationId: orgA.id,
        email: "alice@private.test",
      });
      const bob = driverRepo.createDriver({
        displayName: "Bob",
        handle: "bob",
        organizationId: orgB.id,
        email: "bob@private.test",
      });

      const session = sessionRepo.createSession({
        type: "solo",
        mode: "hotlap",
        status: "running",
        sim: "ac",
        trackSlug: "spa",
        carSlug: "gt3_porsche",
        durationMinutes: 30,
      });

      // Alice: 2 valid laps (best 136000) + 1 invalid faster lap
      lapRepo.createLap({
        sessionId: session.id,
        rigId: rig.id,
        driverId: alice.id,
        sim: "ac",
        trackSlug: "spa",
        carSlug: "gt3_porsche",
        carClass: "GT3",
        lapNumber: 1,
        lapTimeMs: 138000,
        recordedAt: "2026-12-20T10:00:00.000Z",
      });
      lapRepo.createLap({
        sessionId: session.id,
        rigId: rig.id,
        driverId: alice.id,
        sim: "ac",
        trackSlug: "spa",
        carSlug: "gt3_porsche",
        carClass: "GT3",
        lapNumber: 2,
        lapTimeMs: 136000,
        recordedAt: "2026-12-21T10:00:00.000Z",
      });
      lapRepo.createLap({
        sessionId: session.id,
        rigId: rig.id,
        driverId: alice.id,
        sim: "ac",
        trackSlug: "spa",
        carSlug: "gt3_porsche",
        carClass: "GT3",
        lapNumber: 3,
        lapTimeMs: 130000,
        isValid: false,
        invalidReason: "cut",
        recordedAt: "2026-12-21T10:05:00.000Z",
      });

      // Bob: 1 valid lap (135500)
      lapRepo.createLap({
        sessionId: session.id,
        rigId: rig.id,
        driverId: bob.id,
        sim: "ac",
        trackSlug: "spa",
        carSlug: "gt3_porsche",
        carClass: "GT3",
        lapNumber: 1,
        lapTimeMs: 135500,
        recordedAt: "2026-12-22T10:00:00.000Z",
      });

      // Global hub cached lap (fastest overall: 134900)
      fedRepo.upsertGlobalCacheEntry({
        id: "hub-lap-1",
        hubId: "hub-main",
        venueSlug: "tokyo-sim",
        venueName: "Tokyo Sim Lounge",
        driverPublicId: "pub-kenji",
        driverHandle: "kenji",
        passportId: "pass-kenji",
        sim: "ac",
        trackSlug: "spa",
        carSlug: "gt3_porsche",
        carClass: "GT3",
        lapTimeMs: 134900,
        sectorTimesMs: [40000, 54000, 40900],
        verifiedContent: true,
        fixedSetup: true,
        assistsUsed: [],
        recordedAt: "2026-12-23T08:00:00.000Z",
      });

      const board = boardRepo.createBoard({
        slug: "spa-gt3",
        title: "Spa GT3",
        mode: "laps",
        includeGlobalTimes: true,
        filters: { sim: "ac", trackSlug: "spa", carClass: "GT3" },
        maxRows: 10,
      });

      const merged = boardRepo.queryLeaderboard(board);
      expect(merged).toHaveLength(3);
      expect(merged[0].driverHandle).toBe("kenji");
      expect(merged[0].isGlobal).toBe(true);
      expect(merged[0].venueSlug).toBe("tokyo-sim");
      expect(merged[0].rank).toBe(1);
      expect(merged[0].gapMs).toBe(0);

      expect(merged[1].driverHandle).toBe("bob");
      expect(merged[1].isGlobal).toBe(false);
      expect(merged[1].gapMs).toBe(600);

      expect(merged[2].driverHandle).toBe("alice");
      expect(merged[2].lapTimeMs).toBe(136000);
      expect(merged[2].gapMs).toBe(1100);
      expect("email" in (merged[2] as object)).toBe(false);

      // Filter by organization -> local org only, exclude global
      const orgOnly = boardRepo.queryLeaderboard(board, {
        organizationId: orgA.id,
        includeGlobalTimes: false,
      });
      expect(orgOnly).toHaveLength(1);
      expect(orgOnly[0].driverHandle).toBe("alice");

      // Filter by dateRange
      const dateFiltered = boardRepo.queryLeaderboard(board, {
        from: "2026-12-22T00:00:00.000Z",
        to: "2026-12-22T23:59:59.000Z",
        includeGlobalTimes: false,
      });
      expect(dateFiltered).toHaveLength(1);
      expect(dateFiltered[0].driverHandle).toBe("bob");

      // Retract global entry and verify gone
      expect(fedRepo.retractGlobalCacheEntry("hub-lap-1")).toBe(true);
      const afterRetract = boardRepo.queryLeaderboard(board);
      expect(afterRetract.map((e) => e.driverHandle)).toEqual(["bob", "alice"]);
    } finally {
      db.close();
    }
  });

  it("queries best traffic score per driver for traffic leaderboards", () => {
    const db = openVenueDatabase(":memory:");
    try {
      const rigRepo = new RigRepository(db);
      const driverRepo = new DriverRepository(db);
      const sessionRepo = new SessionRepository(db);
      const trafficRepo = new TrafficRepository(db);
      const boardRepo = new LeaderboardRepository(db);

      const rig = rigRepo.createRig({ name: "Rig 1" });
      const d1 = driverRepo.createDriver({ displayName: "Kai", handle: "kai" });
      const d2 = driverRepo.createDriver({ displayName: "Mia", handle: "mia" });
      const session = sessionRepo.createSession({
        type: "solo",
        mode: "traffic",
        status: "running",
        sim: "ac",
        trackSlug: "shuto",
        carSlug: "supra",
        durationMinutes: 15,
      });

      trafficRepo.createRun({
        sessionId: session.id,
        rigId: rig.id,
        driverId: d1.id,
        sim: "ac",
        trackSlug: "shuto",
        carSlug: "supra",
        score: 12000,
        maxCombo: 8,
        nearMisses: 15,
        topSpeedKmh: 265,
      });
      trafficRepo.createRun({
        sessionId: session.id,
        rigId: rig.id,
        driverId: d1.id,
        sim: "ac",
        trackSlug: "shuto",
        carSlug: "supra",
        score: 19000,
        maxCombo: 12,
        nearMisses: 22,
        topSpeedKmh: 280,
      });
      trafficRepo.createRun({
        sessionId: session.id,
        rigId: rig.id,
        driverId: d2.id,
        sim: "ac",
        trackSlug: "shuto",
        carSlug: "supra",
        score: 15000,
        maxCombo: 10,
        nearMisses: 18,
        topSpeedKmh: 270,
      });

      const board = boardRepo.createBoard({
        slug: "shuto-traffic",
        title: "Shuto No Hesi",
        mode: "traffic",
        filters: { sim: "ac", trackSlug: "shuto" },
      });

      const rows = boardRepo.queryLeaderboard(board);
      expect(rows).toHaveLength(2);
      expect(rows[0].driverHandle).toBe("kai");
      expect(rows[0].score).toBe(19000);
      expect(rows[1].driverHandle).toBe("mia");
      expect(rows[1].score).toBe(15000);
    } finally {
      db.close();
    }
  });
});

describe("FederationRepository outbox retries and delivery", () => {
  it("enqueues for enabled publish_laps peers, retries with backoff, marks dead, and marks delivered", () => {
    const db = openVenueDatabase(":memory:");
    try {
      const fedRepo = new FederationRepository(db);
      const peer1 = fedRepo.createPeer({
        hubName: "Main Hub",
        hubUrl: "https://hub1.openpit.local",
        venueSlug: "miami",
        sharedSecret: "secret-1",
        enabled: true,
        publishLaps: true,
      });
      const peer2 = fedRepo.createPeer({
        hubName: "Backup Hub",
        hubUrl: "https://hub2.openpit.local",
        venueSlug: "miami",
        sharedSecret: "secret-2",
        enabled: true,
        publishLaps: true,
      });
      fedRepo.createPeer({
        hubName: "ReadOnly Hub",
        hubUrl: "https://hub3.openpit.local",
        venueSlug: "miami",
        sharedSecret: "secret-3",
        enabled: true,
        publishLaps: false,
      });

      const payload = {
        eventId: "evt-100",
        version: 1,
        venueSlug: "miami",
        lapId: "lap-100",
        driverPublicId: "pub-1",
        driverHandle: "racer1",
        sim: "ac" as const,
        trackSlug: "monza",
        carSlug: "gt3_ferrari",
        lapTimeMs: 108000,
        sectorTimesMs: [35000, 36000, 37000],
        isValid: true,
        verifiedContent: true,
        fixedSetup: false,
        assistsUsed: [],
        recordedAt: "2026-12-30T00:00:00.000Z",
      };

      const enqueued = fedRepo.enqueueForAllPeers({
        eventId: "evt-100",
        eventType: "lap.upsert",
        entityId: "lap-100",
        payload,
      });
      expect(enqueued).toHaveLength(2);
      expect(enqueued.map((e) => e.peerId).sort()).toEqual([peer1.id, peer2.id].sort());

      // Rejects PII inside lap.upsert payload via strict HubLapSubmissionSchema
      expect(() =>
        fedRepo.enqueueForAllPeers({
          eventId: "evt-pii",
          eventType: "lap.upsert",
          entityId: "lap-pii",
          payload: { ...payload, email: "leak@example.com" },
        }),
      ).toThrow();

      const batch = fedRepo.claimPendingBatch(10, "2099-01-01T00:00:00.000Z");
      expect(batch).toHaveLength(2);

      // Deliver first event
      const delivered = fedRepo.markDelivered(batch[0].id);
      expect(delivered?.status).toBe("delivered");
      expect(delivered?.deliveredAt).toBeTruthy();

      // Fail second event repeatedly until dead
      const fail1 = fedRepo.markFailed(batch[1].id, "timeout", {
        maxAttempts: 2,
        retryDelayMs: 1000,
        nowIso: "2026-12-30T00:00:00.000Z",
      });
      expect(fail1?.status).toBe("pending");
      expect(fail1?.attempts).toBe(1);
      expect(fail1?.lastError).toBe("timeout");
      expect(fail1?.nextRetryAt).toBe("2026-12-30T00:00:01.000Z");

      // Not due yet before retry timestamp
      const notDue = fedRepo.claimPendingBatch(10, "2026-12-30T00:00:00.500Z");
      expect(notDue).toHaveLength(0);

      const fail2 = fedRepo.markFailed(batch[1].id, "502 bad gateway", {
        maxAttempts: 2,
        retryDelayMs: 1000,
        nowIso: "2026-12-30T00:00:02.000Z",
      });
      expect(fail2?.status).toBe("dead");
      expect(fail2?.attempts).toBe(2);
      expect(fail2?.lastError).toBe("502 bad gateway");
    } finally {
      db.close();
    }
  });
});

describe("AuditRepository approvals and strictly append-only audit logs", () => {
  it("supports approval lifecycle and forbids updating or deleting ai_audit_logs", () => {
    const db = openVenueDatabase(":memory:");
    try {
      const auditRepo = new AuditRepository(db);
      expect("updateLog" in (auditRepo as object)).toBe(false);
      expect("deleteLog" in (auditRepo as object)).toBe(false);

      const approval = auditRepo.createApproval({
        toolName: "session.stop",
        args: { sessionId: "s-1" },
        impactSummary: "Stops active session s-1",
        confirmationTokenHash: "tok-hash",
      });
      expect(approval.status).toBe("pending");

      const resolved = auditRepo.resolveApproval(approval.id, {
        status: "approved",
        resolvedBy: "admin-1",
        result: { stopped: true },
      });
      expect(resolved?.status).toBe("approved");
      expect(resolved?.resolvedBy).toBe("admin-1");
      expect(resolved?.result).toEqual({ stopped: true });

      const log = auditRepo.appendLog({
        actor: "mcp-agent",
        toolName: "session.stop",
        argsRedacted: { sessionId: "s-1", token: "[REDACTED]" },
        outcome: "approved",
        approvalId: approval.id,
      });

      const logs = auditRepo.listLogs({ actor: "mcp-agent" });
      expect(logs).toHaveLength(1);
      expect(logs[0].id).toBe(log.id);
      expect(logs[0].argsRedacted).toEqual({ sessionId: "s-1", token: "[REDACTED]" });

      // Enforced at SQLite trigger level as well
      expect(() =>
        db.prepare("UPDATE ai_audit_logs SET outcome = ? WHERE id = ?").run("tampered", log.id),
      ).toThrow();
      expect(() => db.prepare("DELETE FROM ai_audit_logs WHERE id = ?").run(log.id)).toThrow();

      // limit: 0 must return empty array, not unlimited
      expect(auditRepo.listLogs({ limit: 0 })).toEqual([]);
    } finally {
      db.close();
    }
  });

  it("enforces valid ai_action_approvals state transitions in SQL", () => {
    const db = openVenueDatabase(":memory:");
    try {
      const auditRepo = new AuditRepository(db);

      const app1 = auditRepo.createApproval({
        toolName: "rig.restart",
        args: { rigId: "r-1" },
        impactSummary: "Restart rig 1",
      });
      // Cannot jump directly from pending -> executed
      expect(auditRepo.resolveApproval(app1.id, { status: "executed" })).toBeNull();
      expect(auditRepo.getApprovalById(app1.id)?.status).toBe("pending");

      const approved = auditRepo.resolveApproval(app1.id, {
        status: "approved",
        resolvedBy: "admin-1",
      });
      expect(approved?.status).toBe("approved");
      // Cannot transition approved -> rejected or approved -> expired
      expect(auditRepo.resolveApproval(app1.id, { status: "rejected" })).toBeNull();
      expect(auditRepo.resolveApproval(app1.id, { status: "expired" })).toBeNull();

      const executed = auditRepo.resolveApproval(app1.id, {
        status: "executed",
        result: { ok: true },
      });
      expect(executed?.status).toBe("executed");
      // Cannot transition executed -> approved
      expect(auditRepo.resolveApproval(app1.id, { status: "approved" })).toBeNull();
      expect(auditRepo.getApprovalById(app1.id)?.status).toBe("executed");

      const app2 = auditRepo.createApproval({
        toolName: "session.cancel",
        args: { sessionId: "s-2" },
        impactSummary: "Cancel session",
      });
      expect(auditRepo.resolveApproval(app2.id, { status: "rejected" })?.status).toBe("rejected");
      expect(auditRepo.resolveApproval(app2.id, { status: "approved" })).toBeNull();
      expect(auditRepo.getApprovalById(app2.id)?.status).toBe("rejected");

      const app3 = auditRepo.createApproval({
        toolName: "session.cancel",
        args: { sessionId: "s-3" },
        impactSummary: "Cancel session",
      });
      expect(auditRepo.resolveApproval(app3.id, { status: "expired" })?.status).toBe("expired");
      expect(auditRepo.resolveApproval(app3.id, { status: "approved" })).toBeNull();
      expect(auditRepo.getApprovalById(app3.id)?.status).toBe("expired");
    } finally {
      db.close();
    }
  });
});

describe("FederationRepository review hardening", () => {
  it("rejects unknown eventType, guards delivered/dead states, leases claimed batches, and respects limit: 0", () => {
    const db = openVenueDatabase(":memory:");
    try {
      const fedRepo = new FederationRepository(db);
      fedRepo.createPeer({
        hubName: "Main Hub",
        hubUrl: "https://hub.openpit.local",
        venueSlug: "miami",
        sharedSecret: "secret-1",
      });

      // Unknown eventType must throw to prevent zero-PII bypass
      expect(() =>
        fedRepo.enqueueForAllPeers({
          eventId: "evt-unknown",
          eventType: "driver.sync" as "lap.upsert",
          entityId: "drv-1",
          payload: { email: "leak@example.com" },
        }),
      ).toThrow(/eventType|Unsupported/i);

      const payload = {
        eventId: "evt-lease",
        version: 1,
        venueSlug: "miami",
        lapId: "lap-lease",
        driverPublicId: "pub-1",
        driverHandle: "racer1",
        sim: "ac" as const,
        trackSlug: "monza",
        carSlug: "gt3_ferrari",
        lapTimeMs: 108000,
        sectorTimesMs: [35000, 36000, 37000],
        isValid: true,
        verifiedContent: true,
        fixedSetup: false,
        assistsUsed: [],
        recordedAt: "2026-12-30T00:00:00.000Z",
      };

      fedRepo.enqueueForAllPeers({
        eventId: "evt-lease",
        eventType: "lap.upsert",
        entityId: "lap-lease",
        payload,
        nextRetryAt: "2026-12-30T00:00:00.000Z",
      });

      // First claim leases the row forward by 60_000ms
      const claimed1 = fedRepo.claimPendingBatch(10, "2026-12-30T00:00:05.000Z");
      expect(claimed1).toHaveLength(1);
      expect(claimed1[0].nextRetryAt).toBe("2026-12-30T00:01:05.000Z");

      // Immediate second claim must return empty
      const claimed2 = fedRepo.claimPendingBatch(10, "2026-12-30T00:00:10.000Z");
      expect(claimed2).toEqual([]);

      // After lease expires it becomes claimable again
      const claimed3 = fedRepo.claimPendingBatch(10, "2026-12-30T00:01:05.000Z");
      expect(claimed3).toHaveLength(1);

      // Deliver and ensure late markFailed is ignored
      const delivered = fedRepo.markDelivered(claimed3[0].id);
      expect(delivered?.status).toBe("delivered");
      expect(fedRepo.markFailed(claimed3[0].id, "late network error")).toBeNull();
      expect(fedRepo.getOutboxById(claimed3[0].id)?.status).toBe("delivered");
      expect(fedRepo.getOutboxById(claimed3[0].id)?.attempts).toBe(0);
      expect(fedRepo.getOutboxById(claimed3[0].id)?.lastError).toBeNull();

      // Dead row ignores late markDelivered and markFailed
      const [deadCandidate] = fedRepo.enqueueForAllPeers({
        eventId: "evt-dead",
        eventType: "lap.retract",
        entityId: "lap-dead",
        payload: {
          eventId: "evt-dead",
          version: 2,
          venueSlug: "miami",
          lapId: "lap-dead",
          reason: "cut",
          retractedAt: "2026-12-30T00:00:00.000Z",
        },
        nextRetryAt: "2026-12-30T00:00:00.000Z",
      });
      fedRepo.markFailed(deadCandidate.id, "fatal", { maxAttempts: 1 });
      expect(fedRepo.getOutboxById(deadCandidate.id)?.status).toBe("dead");
      expect(fedRepo.markDelivered(deadCandidate.id)).toBeNull();
      expect(fedRepo.markFailed(deadCandidate.id, "again")).toBeNull();
      expect(fedRepo.getOutboxById(deadCandidate.id)?.attempts).toBe(1);

      // queryGlobalCache respects limit: 0
      fedRepo.upsertGlobalCacheEntry({
        id: "gc-1",
        hubId: "hub-1",
        venueSlug: "london",
        venueName: "London Sim",
        driverPublicId: "pub-l",
        driverHandle: "oliver",
        sim: "ac",
        trackSlug: "monza",
        carSlug: "gt3_ferrari",
        lapTimeMs: 108500,
        recordedAt: "2026-12-30T00:00:00.000Z",
      });
      expect(fedRepo.queryGlobalCache({ limit: 0 })).toEqual([]);
    } finally {
      db.close();
    }
  });
});

describe("LeaderboardRepository undefined option merging and maxRows: 0", () => {
  it("preserves board filters when option keys are explicitly undefined and returns [] when maxRows <= 0", () => {
    const db = openVenueDatabase(":memory:");
    try {
      const rigRepo = new RigRepository(db);
      const driverRepo = new DriverRepository(db);
      const sessionRepo = new SessionRepository(db);
      const lapRepo = new LapRepository(db);
      const trafficRepo = new TrafficRepository(db);
      const boardRepo = new LeaderboardRepository(db);

      const rig = rigRepo.createRig({ name: "Rig 1" });
      const d1 = driverRepo.createDriver({ displayName: "One", handle: "one" });
      const session = sessionRepo.createSession({
        type: "solo",
        mode: "hotlap",
        status: "running",
        sim: "ac",
        trackSlug: "monza",
        carSlug: "gt3_bmw",
        durationMinutes: 10,
      });

      lapRepo.createLap({
        sessionId: session.id,
        rigId: rig.id,
        driverId: d1.id,
        sim: "ac",
        trackSlug: "monza",
        carSlug: "gt3_bmw",
        lapNumber: 1,
        lapTimeMs: 108000,
      });
      lapRepo.createLap({
        sessionId: session.id,
        rigId: rig.id,
        driverId: d1.id,
        sim: "ac",
        trackSlug: "monza",
        carSlug: "gt3_audi",
        lapNumber: 1,
        lapTimeMs: 107000,
      });

      trafficRepo.createRun({
        sessionId: session.id,
        rigId: rig.id,
        driverId: d1.id,
        sim: "ac",
        trackSlug: "monza",
        carSlug: "gt3_bmw",
        score: 500,
      });

      const board = boardRepo.createBoard({
        slug: "monza-bmw",
        title: "Monza BMW",
        mode: "laps",
        filters: { sim: "ac", trackSlug: "monza", carSlug: "gt3_bmw" },
      });

      // Explicit undefined must NOT overwrite board.filters.carSlug
      const rows = boardRepo.queryLeaderboard(board, { carSlug: undefined });
      expect(rows).toHaveLength(1);
      expect(rows[0].carSlug).toBe("gt3_bmw");

      expect(boardRepo.queryLeaderboard(board, { maxRows: 0 })).toEqual([]);
      expect(trafficRepo.listRuns({ limit: 0 })).toEqual([]);
      expect(
        trafficRepo.getLayoutLeaderboard({ sim: "ac", trackSlug: "monza", limit: 0 }),
      ).toEqual([]);
    } finally {
      db.close();
    }
  });
});
