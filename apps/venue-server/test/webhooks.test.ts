/**
 * Copyright (c) 2026 JBC Software Development LLC & OpenPit Contributors
 * SPDX-License-Identifier: MIT
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { verifyFederationPayload } from "@openpit/protocol/hmac";
import { createVenueServer, type VenueServerInstance } from "../src/app.js";
import {
  DiscordNotifier,
  WebhookDispatcher,
  formatDiscordEmbed,
} from "../src/services/webhooks.js";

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

describe("WebhookDispatcher & DiscordNotifier", () => {
  it("delivers HMAC-signed webhooks filtered by subscribed event and strips all PII", async () => {
    const nowMs = 1_767_100_000_000;
    const captured: Array<{ url: string; headers: Record<string, string>; body: string }> = [];
    const fetchFn = vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
      captured.push({
        url: String(input),
        headers: Object.fromEntries(new Headers(init?.headers).entries()),
        body: String(init?.body ?? ""),
      });
      return new Response(JSON.stringify({ ok: true }), { status: 200 });
    }) as unknown as typeof fetch;

    server = await createVenueServer({ dbPath: ":memory:", now: () => nowMs });
    const cookie = await setupAdmin(server);

    const createRes = await server.app.inject({
      method: "POST",
      url: "/api/v1/webhooks",
      headers: { cookie },
      payload: {
        label: "Telemetry Hook",
        url: "https://hooks.example.test/openpit",
        secret: "whsec_test_12345",
        events: ["lap.pb", "challenge.completed"],
        enabled: true,
      },
    });
    expect(createRes.statusCode).toBe(201);
    expect(createRes.json().webhook.secret).toBeUndefined();
    expect(createRes.json().webhook.hasSecret).toBe(true);

    // Unsubscribed webhook should not be called
    server.repos.integrations.createWebhook({
      label: "Traffic Only",
      url: "https://hooks.example.test/traffic",
      secret: "whsec_other",
      events: ["traffic.high_score"],
      enabled: true,
    });

    // Disabled webhook should not be called
    server.repos.integrations.createWebhook({
      label: "Disabled",
      url: "https://hooks.example.test/disabled",
      secret: "whsec_disabled",
      events: ["lap.pb"],
      enabled: false,
    });

    const dispatcher = new WebhookDispatcher({
      repos: { integrations: server.repos.integrations },
      fetchFn,
      now: () => nowMs,
      timeoutMs: 2000,
    });

    const results = await dispatcher.dispatch("lap.pb", {
      lapId: "lap-1",
      sim: "ac",
      trackSlug: "monza",
      carSlug: "ks_ferrari_488_gt3",
      lapTimeMs: 107_250,
      driver: {
        publicId: "pub-1",
        displayName: "Max Test",
        handle: "max_test",
        ...SECRET_PII,
      },
    });

    expect(results).toHaveLength(1);
    expect(results[0]!.ok).toBe(true);
    expect(captured).toHaveLength(1);
    expect(captured[0]!.url).toBe("https://hooks.example.test/openpit");
    expect(captured[0]!.headers["x-openpit-event"]).toBe("lap.pb");

    const ts = Number(captured[0]!.headers["x-openpit-timestamp"]);
    const sig = captured[0]!.headers["x-openpit-signature"]!;
    expect(
      verifyFederationPayload(
        "whsec_test_12345",
        ts,
        sig,
        captured[0]!.body,
        300,
        Math.floor(nowMs / 1000),
      ),
    ).toBe(true);

    assertNoPii(captured[0]!.body);
    const parsed = JSON.parse(captured[0]!.body);
    expect(parsed.data.driver.handle).toBe("max_test");
    expect(parsed.data.driver.email).toBeUndefined();
    expect(parsed.data.driver.tags).toBeUndefined();
  });

  it("excludes isEventGuest from webhooks and Discord embeds and handles outbound errors gracefully", async () => {
    const fetchFn = vi.fn(async () => new Response("upstream down", { status: 503 })) as unknown as typeof fetch;
    server = await createVenueServer({ dbPath: ":memory:" });

    server.repos.integrations.createWebhook({
      label: "All Events",
      url: "https://hooks.example.test/all",
      secret: "whsec_all",
      events: ["lap.completed", "lap.pb", "traffic.high_score", "league.round_complete"],
      enabled: true,
    });
    server.repos.integrations.createDiscordIntegration({
      label: "Paddock Discord",
      webhookUrl: "https://discord.com/api/webhooks/123/abc",
      events: ["lap.pb", "traffic.high_score", "league.round_complete"],
      enabled: true,
    });

    const dispatcher = new WebhookDispatcher({
      repos: { integrations: server.repos.integrations },
      fetchFn,
    });
    const discord = new DiscordNotifier({
      repos: { integrations: server.repos.integrations },
      fetchFn,
    });

    // Event guest must be excluded completely
    expect(
      await dispatcher.dispatch(
        "lap.pb",
        { lapId: "guest-lap", lapTimeMs: 100_000 },
        { isEventGuest: true },
      ),
    ).toEqual([]);
    expect(
      await discord.notify(
        "lap.pb",
        { lapId: "guest-lap", lapTimeMs: 100_000 },
        { isEventGuest: true },
      ),
    ).toEqual([]);
    expect(fetchFn).not.toHaveBeenCalled();

    // Non-2xx returns ok: false without throwing
    const failed = await dispatcher.dispatch("lap.completed", {
      lapId: "lap-2",
      lapTimeMs: 108_000,
    });
    expect(failed).toHaveLength(1);
    expect(failed[0]!.ok).toBe(false);
    expect(failed[0]!.status).toBe(503);
  });

  it("formats rich zero-PII Discord embeds for lap PB, record, traffic high score, and league round complete", async () => {
    const nowMs = 1_767_100_000_000;
    const bodies: string[] = [];
    const fetchFn = vi.fn(async (_input: string | URL | Request, init?: RequestInit) => {
      bodies.push(String(init?.body ?? ""));
      return new Response(null, { status: 204 });
    }) as unknown as typeof fetch;

    server = await createVenueServer({ dbPath: ":memory:", now: () => nowMs });
    server.repos.integrations.createDiscordIntegration({
      label: "Main Channel",
      webhookUrl: "https://discord.com/api/webhooks/999/secret-token",
      events: ["lap.pb", "traffic.high_score", "league.round_complete"],
      enabled: true,
    });

    const discord = new DiscordNotifier({
      repos: { integrations: server.repos.integrations },
      fetchFn,
      now: () => nowMs,
    });

    await discord.notify("lap.pb", {
      sim: "ac",
      trackSlug: "monza",
      carSlug: "ks_ferrari_488_gt3",
      lapTimeMs: 106_432,
      isRecord: true,
      driver: {
        publicId: "pub-9",
        displayName: "Elena Speed",
        handle: "elena_s",
        ...SECRET_PII,
      },
    });
    await discord.notify("traffic.high_score", {
      sim: "ac",
      trackSlug: "shuto",
      carSlug: "supra",
      score: 48_250,
      maxCombo: 14,
      driver: {
        publicId: "pub-9",
        displayName: "Elena Speed",
        handle: "elena_s",
        ...SECRET_PII,
      },
    });
    await discord.notify("league.round_complete", {
      leagueName: "Winter GT3 Cup",
      roundName: "Round 1 - Monza",
      roundNumber: 1,
      standings: [
        {
          rank: 1,
          displayName: "Elena Speed",
          handle: "elena_s",
          points: 25,
          ...SECRET_PII,
        },
      ],
    });

    expect(bodies).toHaveLength(3);
    for (const body of bodies) {
      assertNoPii(body);
    }

    const pbPayload = JSON.parse(bodies[0]!);
    expect(pbPayload.embeds[0].title).toMatch(/Record/i);
    expect(JSON.stringify(pbPayload.embeds[0])).toContain("1:46.432");
    expect(JSON.stringify(pbPayload.embeds[0])).toContain("Elena Speed");

    const trafficPayload = JSON.parse(bodies[1]!);
    expect(trafficPayload.embeds[0].title).toMatch(/Traffic/i);
    expect(JSON.stringify(trafficPayload.embeds[0])).toContain("48,250");

    const leaguePayload = JSON.parse(bodies[2]!);
    expect(leaguePayload.embeds[0].title).toMatch(/Winter GT3 Cup/);

    // Direct helper check
    const embed = formatDiscordEmbed(
      "challenge.completed",
      { title: "Weekend Hotlap", winnerHandle: "elena_s", ...SECRET_PII },
      new Date(nowMs).toISOString(),
    );
    assertNoPii(JSON.stringify(embed));
  });

  it("masks Discord tokens and webhook secrets in admin API responses and wires lap completions", async () => {
    const deliveredBodies: string[] = [];
    const fetchFn = vi.fn(async (_input: string | URL | Request, init?: RequestInit) => {
      deliveredBodies.push(String(init?.body ?? ""));
      return new Response(JSON.stringify({ ok: true }), { status: 200 });
    }) as unknown as typeof fetch;

    server = await createVenueServer({ dbPath: ":memory:", fetchFn });
    const cookie = await setupAdmin(server);

    const whRes = await server.app.inject({
      method: "POST",
      url: "/api/v1/webhooks",
      headers: { cookie },
      payload: {
        label: "Lap Hook",
        url: "https://hooks.example.test/laps",
        secret: "super-secret-wh",
        events: ["lap.completed", "lap.pb"],
      },
    });
    expect(whRes.statusCode).toBe(201);
    const listWhRes = await server.app.inject({
      method: "GET",
      url: "/api/v1/webhooks",
      headers: { cookie },
    });
    expect(listWhRes.statusCode).toBe(200);
    expect(JSON.stringify(listWhRes.json())).not.toContain("super-secret-wh");

    const discRes = await server.app.inject({
      method: "POST",
      url: "/api/v1/discord",
      headers: { cookie },
      payload: {
        label: "Discord PB",
        webhookUrl: "https://discord.com/api/webhooks/111222/super-discord-token",
        events: ["lap.pb"],
      },
    });
    expect(discRes.statusCode).toBe(201);
    expect(JSON.stringify(discRes.json())).not.toContain("super-discord-token");

    const rig = server.repos.rigs.createRig({ id: "rig-1", name: "Rig 1", zone: "main" });
    const session = server.repos.sessions.createSession({
      type: "solo",
      mode: "hotlap",
      status: "running",
      sim: "ac",
      trackSlug: "monza",
      carSlug: "ks_ferrari_488_gt3",
      durationMinutes: 15,
    });
    const driver = server.repos.drivers.createDriver({
      displayName: "Regular Driver",
      handle: "reg_drv",
      ...SECRET_PII,
    });
    const guest = server.repos.drivers.createDriver({
      displayName: "Guest Driver",
      handle: "guest_drv",
      isEventGuest: true,
      ...SECRET_PII,
    });

    server.coordinator.persistAndBroadcastLap({
      sessionId: session.id,
      rigId: rig.id,
      driverId: guest.id,
      sim: "ac",
      trackSlug: "monza",
      carSlug: "ks_ferrari_488_gt3",
      lapNumber: 1,
      lapTimeMs: 105_000,
      isValid: true,
      isEventGuest: true,
    });
    await new Promise((r) => setTimeout(r, 30));
    expect(deliveredBodies).toHaveLength(0);

    server.coordinator.persistAndBroadcastLap({
      sessionId: session.id,
      rigId: rig.id,
      driverId: driver.id,
      sim: "ac",
      trackSlug: "monza",
      carSlug: "ks_ferrari_488_gt3",
      lapNumber: 2,
      lapTimeMs: 108_000,
      isValid: true,
    });
    await new Promise((r) => setTimeout(r, 30));

    // lap.completed + lap.pb webhook + lap.pb discord = 3 outbound deliveries
    expect(deliveredBodies).toHaveLength(3);
    for (const body of deliveredBodies) {
      assertNoPii(body);
    }
  });

  it("delivers lap.record-subscribed webhooks when isRecord=true and strips userinfo/query/hash in Discord URL masking", async () => {
    const fetchFn = vi.fn(async () => new Response(JSON.stringify({ ok: true }), { status: 200 })) as unknown as typeof fetch;
    server = await createVenueServer({ dbPath: ":memory:", fetchFn });
    const cookie = await setupAdmin(server);

    server.repos.integrations.createWebhook({
      label: "Record Hook",
      url: "https://hooks.example.test/records",
      secret: "whsec_rec",
      events: ["lap.record"],
      enabled: true,
    });

    const dispatcher = new WebhookDispatcher({
      repos: { integrations: server.repos.integrations },
      fetchFn,
    });
    const res = await dispatcher.dispatch("lap.pb", {
      lapId: "lap-rec",
      lapTimeMs: 105_000,
      isRecord: true,
    });
    expect(res).toHaveLength(1);
    expect(res[0]!.ok).toBe(true);

    const discRes = await server.app.inject({
      method: "POST",
      url: "/api/v1/discord",
      headers: { cookie },
      payload: {
        label: "Masked Discord",
        webhookUrl: "https://user:pass@discord.com/api/webhooks/111222/secret-tok?thread_id=999#frag",
        events: ["lap.pb"],
      },
    });
    expect(discRes.statusCode).toBe(201);
    const body = discRes.body;
    for (const leaked of ["user", "pass", "secret-tok", "thread_id", "999", "frag"]) {
      expect(body).not.toContain(leaked);
    }
  });
});
