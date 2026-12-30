/**
 * Copyright (c) 2026 JBC Software Development LLC & OpenPit Contributors
 * SPDX-License-Identifier: MIT
 */
import { afterEach, describe, expect, it } from "vitest";
import { createVenueServer, type VenueServerInstance } from "../src/app.js";

let server: VenueServerInstance | null = null;

afterEach(async () => {
  if (server) {
    await server.close();
    server = null;
  }
});

async function setupAdmin(srv: VenueServerInstance): Promise<string> {
  const res = await srv.app.inject({
    method: "POST",
    url: "/api/v1/auth/setup",
    payload: { username: "admin", password: "TrackDayPassword!1" },
  });
  expect(res.statusCode).toBe(201);
  const raw = Array.isArray(res.headers["set-cookie"])
    ? res.headers["set-cookie"][0]!
    : String(res.headers["set-cookie"]);
  return raw.split(";")[0]!;
}

describe("QR Waivers, Public Drivers, Branding, Backup & OpenAPI", () => {
  it("submits QR waiver storing exact consent text and optional Passport ID, exports sponsor opt-in CSV, and strips ALL PII on public driver profiles", async () => {
    server = await createVenueServer({ dbPath: ":memory:" });
    const cookie = await setupAdmin(server);

    const exactConsentText = "I assume all risks of sim racing (v2.1).";
    const createForm = await server.app.inject({
      method: "POST",
      url: "/api/v1/forms",
      headers: { cookie },
      payload: {
        slug: "track-day-waiver",
        title: "Track Day Waiver",
        waiverText: exactConsentText,
        waiverVersion: "2.1",
        sponsorName: "Apex Tires",
        defaultTags: ["trackday-2026"],
      },
    });
    expect(createForm.statusCode).toBe(201);
    const formId = createForm.json().form.id as string;

    // Public GET form works without auth and omits defaultTags
    const publicForm = await server.app.inject({
      method: "GET",
      url: "/api/v1/public/forms/track-day-waiver",
    });
    expect(publicForm.statusCode).toBe(200);
    expect(publicForm.json().form.waiverText).toBe(exactConsentText);
    expect(publicForm.body).not.toContain("defaultTags");

    // Submit with sponsorOptIn = true and passportId (attempting to spoof consentText ignored!)
    const submit1 = await server.app.inject({
      method: "POST",
      url: "/api/v1/public/forms/track-day-waiver/submit",
      payload: {
        displayName: "Max OptIn",
        handle: "max_optin",
        email: "max@example.com",
        phone: "555-1234",
        passportId: "OP-PASSPORT-001",
        waiverAccepted: true,
        waiverVersion: "2.1",
        consentText: "spoofed consent",
        sponsorOptIn: true,
      },
    });
    expect(submit1.statusCode).toBe(201);
    const maxPublicId = submit1.json().driver.publicId as string;
    expect(submit1.body).not.toContain("max@example.com");
    expect(submit1.body).not.toContain("555-1234");
    expect(submit1.body).not.toContain(exactConsentText);
    expect(submit1.body).not.toContain("trackday-2026");

    // Verify stored exact consent text & passport ID in DB
    const maxRecord = server.repos.drivers.getDriverByPublicId(maxPublicId)!;
    expect(maxRecord.waiverConsentText).toBe(exactConsentText);
    expect(maxRecord.passportId).toBe("OP-PASSPORT-001");
    expect(maxRecord.tags).toContain("trackday-2026");
    const submissions = server.repos.drivers.listWaiverSubmissions({ formId });
    expect(submissions).toHaveLength(1);
    expect(submissions[0]!.consentText).toBe(exactConsentText);

    // Submit second driver with sponsorOptIn = false
    const submit2 = await server.app.inject({
      method: "POST",
      url: "/api/v1/public/forms/track-day-waiver/submit",
      payload: {
        displayName: "No Sponsor",
        handle: "no_sponsor",
        email: "nosponsor@example.com",
        waiverAccepted: true,
        waiverVersion: "2.1",
        sponsorOptIn: false,
      },
    });
    expect(submit2.statusCode).toBe(201);

    // Sponsor opt-in CSV export contains ONLY opted-in driver
    const sponsorCsv = await server.app.inject({
      method: "GET",
      url: `/api/v1/forms/${formId}/sponsors.csv`,
      headers: { cookie },
    });
    expect(sponsorCsv.statusCode).toBe(200);
    expect(sponsorCsv.headers["content-type"]).toContain("text/csv");
    expect(sponsorCsv.body).toContain("max@example.com");
    expect(sponsorCsv.body).not.toContain("nosponsor@example.com");

    // Public driver endpoints strip ALL PII
    for (const url of [
      `/api/v1/public/drivers/${maxPublicId}`,
      `/api/v1/drivers/public/${maxPublicId}`,
    ]) {
      const pubDriver = await server.app.inject({ method: "GET", url });
      expect(pubDriver.statusCode).toBe(200);
      expect(pubDriver.body).not.toContain("max@example.com");
      expect(pubDriver.body).not.toContain("555-1234");
      expect(pubDriver.body).not.toContain("waiverConsentText");
      expect(pubDriver.body).not.toContain("tags");
      expect(pubDriver.json().driver).toEqual({
        publicId: maxPublicId,
        displayName: "Max OptIn",
        handle: "max_optin",
        passportId: "OP-PASSPORT-001",
        organizationName: null,
      });
    }
  });

  it("updates venue branding, serves safe public venue subset, downloads SQLite VACUUM INTO backup, and serves OpenAPI 3.1 spec", async () => {
    server = await createVenueServer({ dbPath: ":memory:" });
    const cookie = await setupAdmin(server);

    const patchRes = await server.app.inject({
      method: "PATCH",
      url: "/api/v1/venue/settings",
      headers: { cookie },
      payload: {
        name: "Miami Sim GP",
        slug: "miami-sim-gp",
        primaryColor: "#00D4FF",
        accentColor: "#FF2A85",
        theme: "miami-neon",
        idleHeadline: "Race Tonight",
        mcpApprovalMode: "in_band",
      },
    });
    expect(patchRes.statusCode).toBe(200);
    expect(patchRes.json().settings.name).toBe("Miami Sim GP");

    const pubVenue = await server.app.inject({
      method: "GET",
      url: "/api/v1/public/venue",
    });
    expect(pubVenue.statusCode).toBe(200);
    expect(pubVenue.json().venue).toMatchObject({
      name: "Miami Sim GP",
      slug: "miami-sim-gp",
      primaryColor: "#00D4FF",
      accentColor: "#FF2A85",
      theme: "miami-neon",
      idleHeadline: "Race Tonight",
    });
    expect(pubVenue.body).not.toContain("mcpApprovalMode");

    // Backup requires admin auth
    const backupUnauth = await server.app.inject({
      method: "GET",
      url: "/api/v1/venue/backup",
    });
    expect(backupUnauth.statusCode).toBe(401);

    const backupRes = await server.app.inject({
      method: "GET",
      url: "/api/v1/venue/backup",
      headers: { cookie },
    });
    expect(backupRes.statusCode).toBe(200);
    expect(backupRes.headers["content-type"]).toContain("sqlite");
    expect(backupRes.headers["content-disposition"]).toContain("attachment");
    expect(backupRes.rawPayload.subarray(0, 16).toString("utf8")).toBe("SQLite format 3\0");

    // OpenAPI 3.1 JSON spec documents all /api/v1/* routes
    const openApiRes = await server.app.inject({
      method: "GET",
      url: "/api/v1/openapi.json",
    });
    expect(openApiRes.statusCode).toBe(200);
    const spec = openApiRes.json() as {
      openapi: string;
      info: { title: string; version: string };
      paths: Record<string, Record<string, unknown>>;
    };
    expect(spec.openapi).toBe("3.1.0");
    expect(spec.info.title).toContain("OpenPit");
    for (const expectedPath of [
      "/api/v1/health",
      "/api/v1/open-track",
      "/api/v1/public/open-track/{id}",
      "/api/v1/groups",
      "/api/v1/challenges",
      "/api/v1/leagues",
      "/api/v1/public/leagues/{id}",
      "/api/v1/laps",
      "/api/v1/laps/bulk",
      "/api/v1/laps/export.csv",
      "/api/v1/leaderboards",
      "/api/v1/public/leaderboards/{slug}",
      "/api/v1/public/forms/{slug}/submit",
      "/api/v1/public/drivers/{publicId}",
      "/api/v1/venue/settings",
      "/api/v1/public/venue",
      "/api/v1/venue/backup",
      "/api/v1/openapi.json",
    ]) {
      expect(spec.paths[expectedPath]).toBeDefined();
    }
    const pubAliasOp = (spec.paths["/api/v1/drivers/public/{id}"] as { get?: { security?: unknown[] } })?.get;
    expect(pubAliasOp?.security).toEqual([]);
  });

  it("requires waiverVersion on submit, exports /api/v1/forms/sponsors.csv, and cleans up backup temp dir on success and failure", async () => {
    const { readdirSync } = await import("node:fs");
    const { tmpdir } = await import("node:os");
    const { vi } = await import("vitest");

    server = await createVenueServer({ dbPath: ":memory:" });
    const cookie = await setupAdmin(server);

    const formRes = await server.app.inject({
      method: "POST",
      url: "/api/v1/forms",
      headers: { cookie },
      payload: {
        slug: "strict-waiver",
        title: "Strict Waiver",
        waiverText: "Exact v3 text",
        waiverVersion: "3.0",
        sponsorName: "Turbo Co",
      },
    });
    const formId = formRes.json().form.id as string;

    // Missing waiverVersion rejected with 400
    const missingVer = await server.app.inject({
      method: "POST",
      url: "/api/v1/public/forms/strict-waiver/submit",
      payload: {
        displayName: "No Version",
        waiverAccepted: true,
      },
    });
    expect(missingVer.statusCode).toBe(400);

    // Stale waiverVersion rejected with 409
    const staleVer = await server.app.inject({
      method: "POST",
      url: "/api/v1/public/forms/strict-waiver/submit",
      payload: {
        displayName: "Old Version",
        waiverAccepted: true,
        waiverVersion: "2.0",
      },
    });
    expect(staleVer.statusCode).toBe(409);

    // Valid submission with sponsor opt-in
    const okSub = await server.app.inject({
      method: "POST",
      url: "/api/v1/public/forms/strict-waiver/submit",
      payload: {
        displayName: "Opted Driver",
        handle: "opted_drv",
        email: "opted@example.com",
        waiverAccepted: true,
        waiverVersion: "3.0",
        sponsorOptIn: true,
      },
    });
    expect(okSub.statusCode).toBe(201);

    const allSponsorsCsv = await server.app.inject({
      method: "GET",
      url: `/api/v1/forms/sponsors.csv?formId=${formId}`,
      headers: { cookie },
    });
    expect(allSponsorsCsv.statusCode).toBe(200);
    expect(allSponsorsCsv.body).toContain("opted@example.com");

    // Backup temp dir cleanup on success
    const beforeDirs = new Set(readdirSync(tmpdir()).filter((n) => n.startsWith("openpit-backup-")));
    const okBackup = await server.app.inject({
      method: "GET",
      url: "/api/v1/venue/backup",
      headers: { cookie },
    });
    expect(okBackup.statusCode).toBe(200);
    await new Promise((r) => setTimeout(r, 50));
    const afterSuccessDirs = readdirSync(tmpdir()).filter(
      (n) => n.startsWith("openpit-backup-") && !beforeDirs.has(n),
    );
    expect(afterSuccessDirs).toEqual([]);

    // Backup temp dir cleanup on VACUUM INTO failure
    const spy = vi.spyOn(server.db, "exec").mockImplementationOnce(() => {
      throw new Error("disk full");
    });
    const failBackup = await server.app.inject({
      method: "GET",
      url: "/api/v1/venue/backup",
      headers: { cookie },
    });
    spy.mockRestore();
    expect(failBackup.statusCode).toBe(500);
    const afterFailDirs = readdirSync(tmpdir()).filter(
      (n) => n.startsWith("openpit-backup-") && !beforeDirs.has(n),
    );
    expect(afterFailDirs).toEqual([]);
  });
});
