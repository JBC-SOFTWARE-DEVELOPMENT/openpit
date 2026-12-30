/**
 * Copyright (c) 2026 JBC Software Development LLC & OpenPit Contributors
 * SPDX-License-Identifier: MIT
 */
import { afterEach, describe, expect, it } from "vitest";
import WebSocket from "ws";
import { createVenueServer, type VenueServerInstance } from "../src/app.js";

const SECRET_PII = {
  email: "secret@example.com",
  phone: "305-555-0199",
  waiverConsentText: "CONFIDENTIAL WAIVER TEXT",
  waiverSignedAt: "2026-12-20T12:34:56.000Z",
  waiverVersion: "waiver-v9-secret",
  tags: ["vip-private-tag"],
};

function assertNoPii(serialized: string): void {
  for (const needle of [
    SECRET_PII.email,
    SECRET_PII.phone,
    SECRET_PII.waiverConsentText,
    SECRET_PII.waiverSignedAt,
    SECRET_PII.waiverVersion,
    SECRET_PII.tags[0]!,
    "waiverConsentText",
    "waiverSignedAt",
    "waiverVersion",
    '"email"',
    '"phone"',
    '"tags"',
  ]) {
    expect(serialized).not.toContain(needle);
  }
}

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

async function createApiKey(
  srv: VenueServerInstance,
  cookie: string,
  scope: "read" | "write" | "mcp",
  label: string,
): Promise<string> {
  const res = await srv.app.inject({
    method: "POST",
    url: "/api/v1/api-keys",
    headers: { cookie },
    payload: { label, scope },
  });
  expect(res.statusCode).toBe(201);
  return res.json().key as string;
}

async function mcpRpc(
  srv: VenueServerInstance,
  headers: Record<string, string>,
  method: string,
  params?: Record<string, unknown>,
  id: number | string | null = 1,
) {
  const payload =
    id === null
      ? { jsonrpc: "2.0", method, ...(params ? { params } : {}) }
      : { jsonrpc: "2.0", id, method, ...(params ? { params } : {}) };
  return srv.app.inject({
    method: "POST",
    url: "/mcp",
    headers,
    payload,
  });
}

function parseToolResult(res: { json: () => unknown }) {
  const body = res.json() as {
    result: {
      content: Array<{ type: string; text: string }>;
      structuredContent?: Record<string, unknown>;
      isError?: boolean;
    };
  };
  return {
    isError: Boolean(body.result.isError),
    text: body.result.content[0]!.text,
    data: JSON.parse(body.result.content[0]!.text) as Record<string, unknown>,
    structured: body.result.structuredContent,
  };
}

describe("Built-in MCP server, zero-PII enforcement, approvals, and immutable audit log", () => {
  it("enforces 401 for missing, read-only, and write-scoped API keys, and handles MCP lifecycle methods", async () => {
    server = await createVenueServer({ dbPath: ":memory:" });
    const cookie = await setupAdmin(server);
    const readKey = await createApiKey(server, cookie, "read", "TV Read Key");
    const writeKey = await createApiKey(server, cookie, "write", "Staff Write Key");
    const mcpKey = await createApiKey(server, cookie, "mcp", "MCP Agent Key");

    expect((await mcpRpc(server, {}, "initialize")).statusCode).toBe(401);
    expect(
      (await mcpRpc(server, { authorization: `Bearer ${readKey}` }, "tools/list")).statusCode,
    ).toBe(401);
    expect(
      (await mcpRpc(server, { "x-api-key": writeKey }, "tools/list")).statusCode,
    ).toBe(401);

    const initRes = await mcpRpc(server, { authorization: `Bearer ${mcpKey}` }, "initialize", {
      protocolVersion: "2024-11-05",
      clientInfo: { name: "test-client", version: "1.0.0" },
    });
    expect(initRes.statusCode).toBe(200);
    expect(initRes.json().result.serverInfo.name).toBe("openpit-venue-mcp");

    const notifRes = await mcpRpc(
      server,
      { authorization: `Bearer ${mcpKey}` },
      "notifications/initialized",
      undefined,
      null,
    );
    expect([200, 204]).toContain(notifRes.statusCode);

    const listRes = await mcpRpc(server, { "x-api-key": mcpKey }, "tools/list");
    expect(listRes.statusCode).toBe(200);
    const names = (listRes.json().result.tools as Array<{ name: string }>).map((t) => t.name);
    expect(names.sort()).toEqual(
      [
        "end_session",
        "extend_session",
        "get_venue_summary",
        "league_next_step",
        "list_drivers_public",
        "list_leaderboards",
        "list_rigs",
        "start_session",
        "stop_all_rigs",
      ].sort(),
    );

    // Admin session cookie is also allowed
    const adminList = await mcpRpc(server, { cookie }, "tools/list");
    expect(adminList.statusCode).toBe(200);
  });

  it("never leaks driver PII across ANY MCP tool response, ai_action_approvals, or ai_audit_logs", async () => {
    server = await createVenueServer({ dbPath: ":memory:" });
    const cookie = await setupAdmin(server);
    const mcpKey = await createApiKey(server, cookie, "mcp", "Privacy Audit Agent");
    const mcpHeaders = { authorization: `Bearer ${mcpKey}` };

    const rig1 = server.repos.rigs.createRig({
      id: "rig-1",
      name: "Rig 1",
      zone: "main",
      status: "idle",
      sortOrder: 1,
    });
    server.repos.rigs.createRig({
      id: "rig-2",
      name: "Rig 2",
      zone: "main",
      status: "idle",
      sortOrder: 2,
    });
    const driver = server.repos.drivers.createDriver({
      displayName: "Jordan Secret",
      handle: "jordan_s",
      passportId: "pass-jordan",
      ...SECRET_PII,
    });

    const board = server.repos.leaderboards.createBoard({
      slug: "monza-gt3",
      title: "Monza GT3",
      mode: "laps",
      filters: { sim: "ac", trackSlug: "monza", carSlug: "ks_ferrari_488_gt3" },
    });
    const league = server.leagues.createLeague({
      name: "Friday Night Cup",
      sim: "ac",
      format: "points",
    });
    const round = server.leagues.createRound(league.id, {
      roundNumber: 1,
      name: "Round 1",
      trackSlug: "monza",
      carSlug: "ks_ferrari_488_gt3",
    });

    // Seed an active lap for leaderboard
    const seedSession = server.repos.sessions.createSession({
      type: "solo",
      mode: "hotlap",
      status: "completed",
      sim: "ac",
      trackSlug: "monza",
      carSlug: "ks_ferrari_488_gt3",
      durationMinutes: 10,
    });
    server.coordinator.persistAndBroadcastLap({
      sessionId: seedSession.id,
      rigId: rig1.id,
      driverId: driver.id,
      sim: "ac",
      trackSlug: "monza",
      carSlug: "ks_ferrari_488_gt3",
      lapNumber: 1,
      lapTimeMs: 108_123,
      isValid: true,
    });

    const toolCalls: Array<[string, Record<string, unknown>]> = [
      ["list_rigs", {}],
      ["get_venue_summary", {}],
      ["list_leaderboards", {}],
      ["list_leaderboards", { slug: board.slug }],
      ["list_drivers_public", { search: "jordan" }],
      [
        "start_session",
        {
          rigIds: ["rig-1"],
          sim: "ac",
          trackSlug: "monza",
          carSlug: "ks_ferrari_488_gt3",
          mode: "hotlap",
          durationMinutes: 15,
          driverPublicId: driver.publicId,
          startClockWhenReady: false,
          // Attempt sneaking PII keys in args — must be redacted in audit logs
          email: SECRET_PII.email,
          phone: SECRET_PII.phone,
          waiverConsentText: SECRET_PII.waiverConsentText,
          tags: SECRET_PII.tags,
        },
      ],
      ["extend_session", { rigId: "rig-1", addSeconds: 120 }],
      ["league_next_step", { leagueId: league.id, roundId: round.id }],
      ["end_session", { rigId: "rig-1", reason: "shift_change" }],
      ["stop_all_rigs", { reason: "closing_time" }],
    ];

    const rawResponses: string[] = [];
    for (const [name, args] of toolCalls) {
      const res = await mcpRpc(server, mcpHeaders, "tools/call", { name, arguments: args });
      expect(res.statusCode).toBe(200);
      assertNoPii(res.body);
      rawResponses.push(res.body);

      const parsed = parseToolResult(res);
      expect(parsed.isError).toBe(false);
    }

    // Check strict DTO keys on list_drivers_public and list_rigs
    const driversPayload = JSON.parse(
      JSON.parse(rawResponses[4]!).result.content[0].text,
    ) as { drivers: Array<Record<string, unknown>> };
    expect(driversPayload.drivers).toHaveLength(1);
    expect(Object.keys(driversPayload.drivers[0]!).sort()).toEqual(
      ["displayName", "handle", "organizationName", "passportId", "publicId"].sort(),
    );

    const rigsPayload = JSON.parse(
      JSON.parse(rawResponses[0]!).result.content[0].text,
    ) as { rigs: Array<Record<string, unknown>> };
    expect(rigsPayload.rigs[0]).not.toHaveProperty("ipAddress");
    expect(rigsPayload.rigs[0]).not.toHaveProperty("hardwareProfile");
    expect(rigsPayload.rigs[0]).not.toHaveProperty("activeDriverId");

    // Inspect ai_action_approvals and ai_audit_logs in BOTH API and SQLite directly
    const approvalsRes = await server.app.inject({
      method: "GET",
      url: "/api/v1/ai/approvals",
      headers: { cookie },
    });
    expect(approvalsRes.statusCode).toBe(200);
    assertNoPii(approvalsRes.body);
    assertNoPii(JSON.stringify(server.repos.audit.listApprovals()));

    const auditRes = await server.app.inject({
      method: "GET",
      url: "/api/v1/ai/audit-logs",
      headers: { cookie },
    });
    expect(auditRes.statusCode).toBe(200);
    expect(auditRes.json().logs.length).toBeGreaterThanOrEqual(toolCalls.length);
    assertNoPii(auditRes.body);
    assertNoPii(JSON.stringify(server.repos.audit.listLogs()));

    // Verify audit log immutability via SQLite trigger
    const firstLogId = auditRes.json().logs[0].id as string;
    expect(() => {
      server!.db
        .prepare("UPDATE ai_audit_logs SET outcome = 'tampered' WHERE id = ?")
        .run(firstLogId);
    }).toThrow();
    expect(() => {
      server!.db.prepare("DELETE FROM ai_audit_logs WHERE id = ?").run(firstLogId);
    }).toThrow();
  });

  it("requires out_of_band human approval before stopping rigs and broadcasts approval events to staff WS only", async () => {
    server = await createVenueServer({ dbPath: ":memory:" });
    const address = await server.app.listen({ port: 0, host: "127.0.0.1" });
    const wsBase = address.replace("http://", "ws://");
    const cookie = await setupAdmin(server);
    const mcpKey = await createApiKey(server, cookie, "mcp", "OOB Agent");

    const staffMessages: string[] = [];
    const publicMessages: string[] = [];

    const staffWs = new WebSocket(`${wsBase}/ws/live?channel=ai`, {
      headers: { cookie },
    });
    const publicWs = new WebSocket(`${wsBase}/ws/live?channel=all`);
    await Promise.all([
      new Promise<void>((resolve) => staffWs.once("open", () => resolve())),
      new Promise<void>((resolve) => publicWs.once("open", () => resolve())),
    ]);
    staffWs.on("message", (d) => staffMessages.push(d.toString()));
    publicWs.on("message", (d) => publicMessages.push(d.toString()));

    try {
      server.repos.rigs.createRig({ id: "rig-1", name: "Rig 1", zone: "main", status: "idle" });
      server.repos.rigs.createRig({ id: "rig-2", name: "Rig 2", zone: "main", status: "idle" });
      server.coordinator.launchSession({
        mode: "hotlap",
        sim: "ac",
        trackSlug: "monza",
        carSlug: "ks_ferrari_488_gt3",
        durationMinutes: 15,
        startClockWhenReady: false,
        rigAssignments: [{ rigId: "rig-1" }, { rigId: "rig-2" }],
      });

      const stopRes = await mcpRpc(
        server,
        { authorization: `Bearer ${mcpKey}` },
        "tools/call",
        { name: "stop_all_rigs", arguments: { reason: "emergency_drill" } },
      );
      expect(stopRes.statusCode).toBe(200);
      const pending = parseToolResult(stopRes);
      expect(pending.data.status).toBe("pending_approval");
      const approvalId = pending.data.approvalId as string;
      expect(approvalId).toBeTruthy();
      expect(pending.data.impactSummary).toBeTruthy();

      // Rigs MUST still be running!
      expect(server.repos.rigs.getRigById("rig-1")!.status).toBe("running");
      expect(server.repos.rigs.getRigById("rig-2")!.status).toBe("running");

      await new Promise((r) => setTimeout(r, 40));
      expect(staffMessages.some((m) => m.includes("ai.approval_requested"))).toBe(true);
      expect(publicMessages.some((m) => m.includes("ai.approval_requested"))).toBe(false);

      // Staff approves via /api/v1/ai/approvals/:id/approve
      const approveRes = await server.app.inject({
        method: "POST",
        url: `/api/v1/ai/approvals/${approvalId}/approve`,
        headers: { cookie },
      });
      expect(approveRes.statusCode).toBe(200);
      expect(approveRes.json().approval.status).toBe("executed");

      // NOW rigs are stopped (idle)!
      expect(server.repos.rigs.getRigById("rig-1")!.status).toBe("idle");
      expect(server.repos.rigs.getRigById("rig-2")!.status).toBe("idle");

      // Re-approving an executed approval returns 409
      const doubleApprove = await server.app.inject({
        method: "POST",
        url: `/api/v1/ai/approvals/${approvalId}/approve`,
        headers: { cookie },
      });
      expect(doubleApprove.statusCode).toBe(409);

      await new Promise((r) => setTimeout(r, 40));
      expect(staffMessages.some((m) => m.includes("ai.approval_resolved"))).toBe(true);
      expect(publicMessages.some((m) => m.includes("ai.approval_resolved"))).toBe(false);

      // Test reject flow too
      const req2 = await mcpRpc(
        server,
        { authorization: `Bearer ${mcpKey}` },
        "tools/call",
        { name: "stop_all_rigs", arguments: { reason: "false_alarm" } },
      );
      const id2 = parseToolResult(req2).data.approvalId as string;
      const rejectRes = await server.app.inject({
        method: "POST",
        url: `/api/v1/ai/approvals/${id2}/reject`,
        headers: { cookie },
        payload: { reason: "race_still_active" },
      });
      expect(rejectRes.statusCode).toBe(200);
      expect(rejectRes.json().approval.status).toBe("rejected");
    } finally {
      staffWs.close();
      publicWs.close();
    }
  });

  it("supports in_band confirmation token flow: invalid token rejected, valid token executes once", async () => {
    server = await createVenueServer({ dbPath: ":memory:" });
    const cookie = await setupAdmin(server);
    const mcpKey = await createApiKey(server, cookie, "mcp", "InBand Agent");
    const mcpHeaders = { authorization: `Bearer ${mcpKey}` };

    const settingsRes = await server.app.inject({
      method: "PATCH",
      url: "/api/v1/venue/settings",
      headers: { cookie },
      payload: { mcpApprovalMode: "in_band" },
    });
    expect(settingsRes.statusCode).toBe(200);

    server.repos.rigs.createRig({ id: "rig-1", name: "Rig 1", zone: "main", status: "idle" });
    server.coordinator.launchSession({
      mode: "hotlap",
      sim: "ac",
      trackSlug: "monza",
      carSlug: "ks_ferrari_488_gt3",
      durationMinutes: 15,
      startClockWhenReady: false,
      rigAssignments: [{ rigId: "rig-1" }],
    });

    // Call #1 without token returns confirmationToken without stopping rig
    const first = parseToolResult(
      await mcpRpc(server, mcpHeaders, "tools/call", {
        name: "end_session",
        arguments: { rigId: "rig-1", reason: "in_band_test" },
      }),
    );
    expect(first.isError).toBe(false);
    expect(first.data.status).toBe("confirmation_required");
    const confirmationToken = first.data.confirmationToken as string;
    expect(confirmationToken).toBeTruthy();
    expect(server.repos.rigs.getRigById("rig-1")!.status).toBe("running");

    // Raw confirmationToken must NOT be stored plaintext in audit logs or approvals
    expect(JSON.stringify(server.repos.audit.listLogs())).not.toContain(confirmationToken);
    expect(JSON.stringify(server.repos.audit.listApprovals())).not.toContain(confirmationToken);

    // Invalid token rejected
    const bad = parseToolResult(
      await mcpRpc(server, mcpHeaders, "tools/call", {
        name: "end_session",
        arguments: { rigId: "rig-1", confirmationToken: "wrong-token" },
      }),
    );
    expect(bad.isError).toBe(true);
    expect(server.repos.rigs.getRigById("rig-1")!.status).toBe("running");

    // Valid token executes
    const ok = parseToolResult(
      await mcpRpc(server, mcpHeaders, "tools/call", {
        name: "end_session",
        arguments: { rigId: "rig-1", reason: "in_band_test", confirmationToken },
      }),
    );
    expect(ok.isError).toBe(false);
    expect(ok.data.status).toBe("executed");
    expect(server.repos.rigs.getRigById("rig-1")!.status).toBe("idle");

    // Reusing the same confirmation token fails (executes once)
    const replay = parseToolResult(
      await mcpRpc(server, mcpHeaders, "tools/call", {
        name: "end_session",
        arguments: { rigId: "rig-1", reason: "replay", confirmationToken },
      }),
    );
    expect(replay.isError).toBe(true);
  });

  it("redacts parenthesized and +1 US phone numbers in MCP args, errors, approvals, and audit logs", async () => {
    server = await createVenueServer({ dbPath: ":memory:" });
    const cookie = await setupAdmin(server);
    const mcpKey = await createApiKey(server, cookie, "mcp", "Phone Redact Agent");
    const mcpHeaders = { authorization: `Bearer ${mcpKey}` };

    server.repos.rigs.createRig({ id: "rig-1", name: "Rig 1", zone: "main", status: "idle" });

    const phones = ["(305) 555-0199", "call (305) 555-0199", "+1 (305) 555-0199"];
    for (const ph of phones) {
      const drvRes = await mcpRpc(server, mcpHeaders, "tools/call", {
        name: "start_session",
        arguments: {
          rigIds: ["rig-1"],
          sim: "ac",
          trackSlug: "monza",
          carSlug: "ks_ferrari_488_gt3",
          driverPublicId: ph,
        },
      });
      expect(drvRes.body).not.toContain("305");
      expect(drvRes.body).not.toContain("555-0199");
      expect(drvRes.body).not.toContain("+1 (");

      const endRes = await mcpRpc(server, mcpHeaders, "tools/call", {
        name: "end_session",
        arguments: { rigId: "rig-1", reason: ph },
      });
      expect(endRes.body).not.toContain("305");
      expect(endRes.body).not.toContain("555-0199");
      expect(endRes.body).not.toContain("+1 (");
    }

    const approvalsJson = JSON.stringify(server.repos.audit.listApprovals());
    const logsJson = JSON.stringify(server.repos.audit.listLogs());
    for (const bad of ["305", "555-0199", "+1 ("]) {
      expect(approvalsJson).not.toContain(bad);
      expect(logsJson).not.toContain(bad);
    }
    expect(server.repos.audit.listApprovals().every((a) => String(a.args.reason).endsWith("[REDACTED_PHONE]"))).toBe(true);
    // Ensure ordinary IDs and timestamps are not mangled
    const logs = server.repos.audit.listLogs();
    expect(logs.some((l) => l.argsRedacted.rigId === "rig-1")).toBe(true);
    expect(logs.every((l) => /^\d{4}-\d{2}-\d{2}T/.test(l.createdAt))).toBe(true);
  });

  it("rejects kiosk/tv/rig tokens on POST /mcp (401) and mcp key on approve endpoint (403)", async () => {
    server = await createVenueServer({ dbPath: ":memory:" });
    const cookie = await setupAdmin(server);
    const mcpKey = await createApiKey(server, cookie, "mcp", "Agent Key");

    // Paired kiosk token
    const kioskPair = await server.app.inject({
      method: "POST",
      url: "/api/v1/pairings",
      headers: { cookie },
      payload: { kind: "kiosk", label: "Desk Kiosk" },
    });
    const kioskClaim = await server.app.inject({
      method: "POST",
      url: "/api/v1/pairings/claim",
      payload: { code: kioskPair.json().pairingCode },
    });
    const kioskToken = kioskClaim.json().token as string;

    // Paired tv token
    const tvPair = await server.app.inject({
      method: "POST",
      url: "/api/v1/pairings",
      headers: { cookie },
      payload: { kind: "tv", label: "Wall TV" },
    });
    const tvClaim = await server.app.inject({
      method: "POST",
      url: "/api/v1/pairings/claim",
      payload: { code: tvPair.json().pairingCode },
    });
    const tvToken = tvClaim.json().token as string;

    // Rig token
    const rigRes = await server.app.inject({
      method: "POST",
      url: "/api/v1/rigs",
      headers: { cookie },
      payload: { id: "rig-auth", name: "Rig Auth", zone: "main" },
    });
    const rigToken = rigRes.json().rigToken as string;

    expect((await mcpRpc(server, { authorization: `Bearer ${kioskToken}` }, "tools/list")).statusCode).toBe(401);
    expect((await mcpRpc(server, { authorization: `Bearer ${tvToken}` }, "tools/list")).statusCode).toBe(401);
    expect((await mcpRpc(server, { "x-rig-token": rigToken }, "tools/list")).statusCode).toBe(401);

    // MCP key cannot approve its own destructive action
    const stopRes = parseToolResult(
      await mcpRpc(server, { authorization: `Bearer ${mcpKey}` }, "tools/call", {
        name: "stop_all_rigs",
        arguments: { reason: "self_approve_attempt" },
      }),
    );
    const approvalId = stopRes.data.approvalId as string;
    const approveAttempt = await server.app.inject({
      method: "POST",
      url: `/api/v1/ai/approvals/${approvalId}/approve`,
      headers: { authorization: `Bearer ${mcpKey}` },
    });
    expect(approveAttempt.statusCode).toBe(403);
  });

  it("handles in_band confirmation_required as pending_approval, rejects mismatched call #2 args, and audits pending.args", async () => {
    server = await createVenueServer({ dbPath: ":memory:" });
    const cookie = await setupAdmin(server);
    const mcpKey = await createApiKey(server, cookie, "mcp", "InBand Mismatch Agent");
    const mcpHeaders = { authorization: `Bearer ${mcpKey}` };

    await server.app.inject({
      method: "PATCH",
      url: "/api/v1/venue/settings",
      headers: { cookie },
      payload: { mcpApprovalMode: "in_band" },
    });

    server.repos.rigs.createRig({ id: "rig-1", name: "Rig 1", zone: "main", status: "idle" });
    server.repos.rigs.createRig({ id: "rig-2", name: "Rig 2", zone: "main", status: "idle" });
    server.coordinator.launchSession({
      mode: "hotlap",
      sim: "ac",
      trackSlug: "monza",
      carSlug: "ks_ferrari_488_gt3",
      durationMinutes: 15,
      startClockWhenReady: false,
      rigAssignments: [{ rigId: "rig-1" }, { rigId: "rig-2" }],
    });

    const first = parseToolResult(
      await mcpRpc(server, mcpHeaders, "tools/call", {
        name: "end_session",
        arguments: { rigId: "rig-1", reason: "approved_target" },
      }),
    );
    const approvalId = first.data.approvalId as string;
    const confirmationToken = first.data.confirmationToken as string;

    // Audit outcome for confirmation_required must be pending_approval (valid McpAuditLogSchema outcome)
    const call1Log = server.repos.audit.listLogs({ approvalId })[0]!;
    expect(call1Log.outcome).toBe("pending_approval");

    // Call #2 with mismatched rigId must be rejected and leave both rigs running
    const mismatch = parseToolResult(
      await mcpRpc(server, mcpHeaders, "tools/call", {
        name: "end_session",
        arguments: { rigId: "rig-2", confirmationToken },
      }),
    );
    expect(mismatch.isError).toBe(true);
    expect(server.repos.rigs.getRigById("rig-1")!.status).toBe("running");
    expect(server.repos.rigs.getRigById("rig-2")!.status).toBe("running");

    // Call #2 with token only executes pending.args (rig-1) and audits pending.args
    const ok = parseToolResult(
      await mcpRpc(server, mcpHeaders, "tools/call", {
        name: "end_session",
        arguments: { confirmationToken },
      }),
    );
    expect(ok.isError).toBe(false);
    expect(ok.data.status).toBe("executed");
    expect(server.repos.rigs.getRigById("rig-1")!.status).toBe("idle");
    expect(server.repos.rigs.getRigById("rig-2")!.status).toBe("running");

    const execLog = server.repos.audit
      .listLogs({ approvalId })
      .find((l) => l.outcome === "executed")!;
    expect(execLog.argsRedacted.rigId).toBe("rig-1");
    expect(execLog.argsRedacted.reason).toBe("approved_target");
  });

  it("does not leave an approval stuck in approved when destructive execution throws or rig is missing", async () => {
    server = await createVenueServer({ dbPath: ":memory:" });
    const cookie = await setupAdmin(server);
    const mcpKey = await createApiKey(server, cookie, "mcp", "Throw Test Agent");
    const mcpHeaders = { authorization: `Bearer ${mcpKey}` };

    server.repos.rigs.createRig({ id: "rig-1", name: "Rig 1", zone: "main", status: "idle" });

    // Precondition failure (rig deleted before staff approves) keeps approval cleanly pending
    const req1 = parseToolResult(
      await mcpRpc(server, mcpHeaders, "tools/call", {
        name: "end_session",
        arguments: { rigId: "rig-1", reason: "deleted_before_approve" },
      }),
    );
    const approval1 = req1.data.approvalId as string;
    server.repos.rigs.deleteRig("rig-1");

    const missingApprove = await server.app.inject({
      method: "POST",
      url: `/api/v1/ai/approvals/${approval1}/approve`,
      headers: { cookie },
    });
    expect(missingApprove.statusCode).toBe(404);
    expect(server.repos.audit.getApprovalById(approval1)!.status).toBe("pending");

    // Runtime throw inside coordinator.endSession logs error, saves redacted result, and does not stick in approved
    server.repos.rigs.createRig({ id: "rig-2", name: "Rig 2", zone: "main", status: "idle" });
    const req2 = parseToolResult(
      await mcpRpc(server, mcpHeaders, "tools/call", {
        name: "end_session",
        arguments: { rigId: "rig-2", reason: "runtime_error" },
      }),
    );
    const approval2 = req2.data.approvalId as string;

    const origEnd = server.coordinator.endSession.bind(server.coordinator);
    server.coordinator.endSession = () => {
      throw new Error("boom (305) 555-0199");
    };
    try {
      const throwApprove = await server.app.inject({
        method: "POST",
        url: `/api/v1/ai/approvals/${approval2}/approve`,
        headers: { cookie },
      });
      expect(throwApprove.statusCode).toBe(500);
    } finally {
      server.coordinator.endSession = origEnd;
    }

    const afterThrow = server.repos.audit.getApprovalById(approval2)!;
    expect(afterThrow.status).not.toBe("approved");
    expect(afterThrow.result?.ok).toBe(false);
    expect(String(afterThrow.result?.error)).not.toContain("(305) 555-0199");
    expect(
      server.repos.audit.listLogs({ approvalId: approval2 }).some((l) => l.outcome === "error"),
    ).toBe(true);
  });
});
