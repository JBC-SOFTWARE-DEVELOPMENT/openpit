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
  serializeCsv,
  neutralizeCsvFormula,
} from "../src/index.js";

function seedLapFixtures() {
  const db = openVenueDatabase(":memory:");
  const rigRepo = new RigRepository(db);
  const driverRepo = new DriverRepository(db);
  const sessionRepo = new SessionRepository(db);
  const lapRepo = new LapRepository(db);

  const rig = rigRepo.createRig({ name: "Rig 1", zone: "main" });
  const driverA = driverRepo.createDriver({
    displayName: '=CMD|"calc"!A0',
    handle: "driver_a",
    passportId: "pass-123",
    email: "secret-a@example.com",
    phone: "555-0100",
  });
  const driverB = driverRepo.createDriver({
    displayName: "Max, \"Flying\" Dutchman",
    handle: "max_v",
    email: "secret-b@example.com",
  });
  const session = sessionRepo.createSession({
    type: "solo",
    mode: "hotlap",
    status: "running",
    sim: "ac",
    trackSlug: "monza",
    carSlug: "gt3_ferrari",
    durationMinutes: 20,
  });

  return { db, rig, driverA, driverB, session, lapRepo, driverRepo };
}

describe("CSV serializer and formula neutralization", () => {
  it("neutralizes leading formula injection characters with apostrophe prefix", () => {
    expect(neutralizeCsvFormula("=SUM(A1:A2)")).toBe("'=SUM(A1:A2)");
    expect(neutralizeCsvFormula("+1+2")).toBe("'+1+2");
    expect(neutralizeCsvFormula("-2+3")).toBe("'-2+3");
    expect(neutralizeCsvFormula("@IMPORTXML('x')")).toBe("'@IMPORTXML('x')");
    expect(neutralizeCsvFormula("\tcmd")).toBe("'\tcmd");
    expect(neutralizeCsvFormula("\rcmd")).toBe("'\rcmd");
    expect(neutralizeCsvFormula("Normal Driver")).toBe("Normal Driver");
  });

  it("serializes RFC-4180 CSV with CRLF, proper quoting, and formula neutralization", () => {
    const csv = serializeCsv(
      ["name", "note", "score"],
      [
        ['=HYPERLINK("http://evil")', 'hello, "world"', 42],
        ["+danger", "line1\nline2", -5],
        ["-cmd", "\ttab", null],
      ],
    );

    const lines = csv.split("\r\n");
    expect(lines[0]).toBe("name,note,score");
    expect(lines[1]).toBe(`"'=HYPERLINK(""http://evil"")","hello, ""world""",42`);
    expect(lines[2]).toBe(`'+danger,"line1\nline2",-5`);
    expect(lines[3]).toBe(`'-cmd,'\ttab,`);
  });
});

describe("LapRepository editing, versioning, bulk updates, and CSV export", () => {
  it("creates laps, increments version on every edit, and handles invalidate/restore/reassign/fix", () => {
    const { db, rig, driverA, driverB, session, lapRepo } = seedLapFixtures();
    try {
      const lap = lapRepo.createLap({
        sessionId: session.id,
        rigId: rig.id,
        driverId: driverA.id,
        sim: "ac",
        trackSlug: "monza",
        carSlug: "gt3_ferrari",
        carClass: "GT3",
        lapNumber: 1,
        lapTimeMs: 108450,
        sectorTimesMs: [35000, 37000, 36450],
        isValid: true,
        verifiedContent: true,
        fixedSetup: false,
        assistsUsed: ["abs"],
      });

      expect(lap.version).toBe(1);
      expect(lap.isValid).toBe(true);
      expect(lap.verifiedContent).toBe(true);
      expect(lap.fixedSetup).toBe(false);
      expect(lap.sectorTimesMs).toEqual([35000, 37000, 36450]);

      const invalidated = lapRepo.invalidateLap(lap.id, "+track_cut");
      expect(invalidated?.isValid).toBe(false);
      expect(invalidated?.invalidReason).toBe("+track_cut");
      expect(invalidated?.version).toBe(2);

      const restored = lapRepo.restoreLap(lap.id);
      expect(restored?.isValid).toBe(true);
      expect(restored?.invalidReason).toBeNull();
      expect(restored?.version).toBe(3);

      const reassigned = lapRepo.reassignDriver(lap.id, driverB.id);
      expect(reassigned?.driverId).toBe(driverB.id);
      expect(reassigned?.version).toBe(4);

      const fixed = lapRepo.fixCarOrTrack(lap.id, {
        trackSlug: "monza_gp",
        carSlug: "gt3_porsche",
        carClass: "GT3_PRO",
      });
      expect(fixed?.trackSlug).toBe("monza_gp");
      expect(fixed?.carSlug).toBe("gt3_porsche");
      expect(fixed?.carClass).toBe("GT3_PRO");
      expect(fixed?.version).toBe(5);
    } finally {
      db.close();
    }
  });

  it("bulk updates laps atomically and bumps version for each row", () => {
    const { db, rig, driverA, driverB, session, lapRepo } = seedLapFixtures();
    try {
      const lap1 = lapRepo.createLap({
        sessionId: session.id,
        rigId: rig.id,
        driverId: driverA.id,
        sim: "ac",
        trackSlug: "spa",
        carSlug: "gt3_bmw",
        lapNumber: 1,
        lapTimeMs: 138000,
      });
      const lap2 = lapRepo.createLap({
        sessionId: session.id,
        rigId: rig.id,
        driverId: driverA.id,
        sim: "ac",
        trackSlug: "spa",
        carSlug: "gt3_bmw",
        lapNumber: 2,
        lapTimeMs: 137500,
      });

      const updated = lapRepo.bulkUpdateLaps([lap1.id, lap2.id], {
        driverId: driverB.id,
        fixedSetup: true,
        isValid: false,
        invalidReason: "wrong rig",
      });

      expect(updated).toHaveLength(2);
      for (const row of updated) {
        expect(row.driverId).toBe(driverB.id);
        expect(row.fixedSetup).toBe(true);
        expect(row.isValid).toBe(false);
        expect(row.invalidReason).toBe("wrong rig");
        expect(row.version).toBe(2);
      }
    } finally {
      db.close();
    }
  });

  it("exports laps CSV without PII and with RFC-4180 escaping and formula neutralization", () => {
    const { db, rig, driverA, driverB, session, lapRepo } = seedLapFixtures();
    try {
      lapRepo.createLap({
        sessionId: session.id,
        rigId: rig.id,
        driverId: driverA.id,
        sim: "ac",
        trackSlug: "monza",
        carSlug: "gt3_ferrari",
        lapNumber: 1,
        lapTimeMs: 108000,
        isValid: false,
        invalidReason: "=BAD_REASON()",
      });
      lapRepo.createLap({
        sessionId: session.id,
        rigId: rig.id,
        driverId: driverB.id,
        sim: "ac",
        trackSlug: "monza",
        carSlug: "gt3_ferrari",
        lapNumber: 2,
        lapTimeMs: 107500,
      });

      const csv = lapRepo.exportLapsCsv({ sim: "ac", trackSlug: "monza" });
      expect(csv).not.toContain("secret-a@example.com");
      expect(csv).not.toContain("secret-b@example.com");
      expect(csv).not.toContain("555-0100");
      expect(csv).toContain(`"'=CMD|""calc""!A0"`);
      expect(csv).toContain("'=BAD_REASON()");
      expect(csv).toContain(`"Max, ""Flying"" Dutchman"`);

      // limit: 0 must return empty array / header-only CSV, not unlimited
      expect(lapRepo.listLaps({ limit: 0 })).toEqual([]);
      const headerOnlyCsv = lapRepo.exportLapsCsv({ limit: 0 });
      expect(headerOnlyCsv.split("\r\n")).toHaveLength(1);
    } finally {
      db.close();
    }
  });

  it("builds zero-PII HubLapSubmission and HubLapRetraction payloads", () => {
    const { db, rig, driverA, session, lapRepo } = seedLapFixtures();
    try {
      const lap = lapRepo.createLap({
        sessionId: session.id,
        rigId: rig.id,
        driverId: driverA.id,
        sim: "ac",
        trackSlug: "monza",
        carSlug: "gt3_ferrari",
        carClass: "GT3",
        lapNumber: 1,
        lapTimeMs: 108123,
        verifiedContent: true,
        fixedSetup: true,
      });

      const sub = lapRepo.toHubLapSubmission(lap.id, "miami-flagship", "evt-1");
      expect(sub).not.toBeNull();
      expect(sub?.eventId).toBe("evt-1");
      expect(sub?.driverPublicId).toBe(driverA.publicId);
      expect(sub?.driverHandle).toBe("driver_a");
      expect(sub?.passportId).toBe("pass-123");
      expect("email" in (sub as object)).toBe(false);
      expect("phone" in (sub as object)).toBe(false);

      const ret = lapRepo.toHubLapRetraction(lap.id, "miami-flagship", "invalidated", "evt-2");
      expect(ret?.eventId).toBe("evt-2");
      expect(ret?.lapId).toBe(lap.id);
      expect(ret?.reason).toBe("invalidated");
    } finally {
      db.close();
    }
  });
});
