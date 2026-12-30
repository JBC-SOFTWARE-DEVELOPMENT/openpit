/**
 * Copyright (c) 2026 JBC Software Development LLC & OpenPit Contributors
 * SPDX-License-Identifier: MIT
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { verifyFederationPayload } from "@openpit/protocol/hmac";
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

describe("FederationClient outbox, HMAC signing, backoff, and global cache", () => {
  it("strips all driver PII, excludes event guests, verifies HMAC signature, and handles outbox offline/503 recovery", async () => {
    let currentMs = 1_767_200_000_000;
    let hubOnline = false;
    const receivedRequests: Array<{
      url: string;
      headers: Record<string, string>;
      body: string;
    }> = [];

    const fetchFn = vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
      const url = String(input);
      const headers = Object.fromEntries(new Headers(init?.headers).entries());
      const body = String(init?.body ?? "");
      receivedRequests.push({ url, headers, body });

      if (!hubOnline) {
        return new Response(JSON.stringify({ error: "Service unavailable" }), { status: 503 });
      }
      return new Response(JSON.stringify({ ok: true }), { status: 202 });
    }) as unknown as typeof fetch;

    server = await createVenueServer({
      dbPath: ":memory:",
      now: () => currentMs,
      fetchFn,
    });
    const cookie = await setupAdmin(server);

    // Create peer via API and verify sharedSecret is masked
    const peerRes = await server.app.inject({
      method: "POST",
      url: "/api/v1/federation/peers",
      headers: { cookie },
      payload: {
        hubName: "OpenLaps Main",
        hubUrl: "https://hub.openlaps.test",
        venueSlug: "miami-gp",
        sharedSecret: "fed_secret_xyz",
        enabled: true,
        publishLaps: true,
        pullGlobal: true,
      },
    });
    expect(peerRes.statusCode).toBe(201);
    const peerId = peerRes.json().peer.id as string;
    expect(peerRes.json().peer.sharedSecret).toBeUndefined();
    expect(peerRes.json().peer.hasSharedSecret).toBe(true);

    const rig = server.repos.rigs.createRig({ id: "rig-1", name: "Rig 1", zone: "main" });
    const session = server.repos.sessions.createSession({
      type: "solo",
      mode: "hotlap",
      status: "running",
      sim: "ac",
      trackSlug: "monza",
      carSlug: "ks_ferrari_488_gt3",
      durationMinutes: 20,
    });
    const secretDriver = server.repos.drivers.createDriver({
      displayName: "Secret Racer",
      handle: "secret_racer",
      passportId: "pass-123",
      ...SECRET_PII,
    });
    const guestDriver = server.repos.drivers.createDriver({
      displayName: "Private Event Guest",
      handle: "event_guest",
      isEventGuest: true,
      ...SECRET_PII,
    });

    // Event guest lap must NEVER enqueue into federation_outbox
    server.coordinator.persistAndBroadcastLap({
      sessionId: session.id,
      rigId: rig.id,
      driverId: guestDriver.id,
      sim: "ac",
      trackSlug: "monza",
      carSlug: "ks_ferrari_488_gt3",
      lapNumber: 1,
      lapTimeMs: 103_000,
      isValid: true,
      isEventGuest: true,
    });
    expect(server.repos.federation.listOutbox()).toHaveLength(0);

    // Never-published invalid lap must NOT enqueue
    server.coordinator.persistAndBroadcastLap({
      sessionId: session.id,
      rigId: rig.id,
      driverId: secretDriver.id,
      sim: "ac",
      trackSlug: "monza",
      carSlug: "ks_ferrari_488_gt3",
      lapNumber: 2,
      lapTimeMs: 102_000,
      isValid: false,
      invalidReason: "off_track",
    });
    expect(server.repos.federation.listOutbox()).toHaveLength(0);

    // Valid non-guest lap MUST enqueue strictly zero-PII HubLapSubmission
    const lap = server.coordinator.persistAndBroadcastLap({
      sessionId: session.id,
      rigId: rig.id,
      driverId: secretDriver.id,
      sim: "ac",
      trackSlug: "monza",
      carSlug: "ks_ferrari_488_gt3",
      lapNumber: 3,
      lapTimeMs: 107_500,
      sectorTimesMs: [35_000, 36_000, 36_500],
      isValid: true,
      verifiedContent: true,
      fixedSetup: true,
    });

    const outboxAfterLap = server.repos.federation.listOutbox();
    expect(outboxAfterLap).toHaveLength(1);
    expect(outboxAfterLap[0]!.eventType).toBe("lap.upsert");
    expect(outboxAfterLap[0]!.status).toBe("pending");
    expect(outboxAfterLap[0]!.payload.lapId).toBe(lap.id);
    expect(outboxAfterLap[0]!.payload.venueSlug).toBe("miami-gp");
    assertNoPii(JSON.stringify(outboxAfterLap));

    // Attempt 1 while Hub returns 503 -> stays pending with 15s backoff
    const syncFailRes = await server.app.inject({
      method: "POST",
      url: "/api/v1/federation/sync",
      headers: { cookie },
      payload: { peerId },
    });
    expect(syncFailRes.statusCode).toBe(200);
    expect(syncFailRes.json().delivered).toBe(0);
    expect(syncFailRes.json().failed).toBe(1);

    const afterFail1 = server.repos.federation.getOutboxById(outboxAfterLap[0]!.id)!;
    expect(afterFail1.status).toBe("pending");
    expect(afterFail1.attempts).toBe(1);
    expect(Date.parse(afterFail1.nextRetryAt)).toBe(currentMs + 15_000);

    // Check HMAC signature on outbound request
    expect(receivedRequests).toHaveLength(1);
    expect(receivedRequests[0]!.url).toBe("https://hub.openlaps.test/api/v1/ingest");
    expect(receivedRequests[0]!.headers["x-openpit-venue"]).toBe("miami-gp");
    const ts1 = Number(receivedRequests[0]!.headers["x-openpit-timestamp"]);
    const sig1 = receivedRequests[0]!.headers["x-openpit-signature"]!;
    expect(
      verifyFederationPayload(
        "fed_secret_xyz",
        ts1,
        sig1,
        receivedRequests[0]!.body,
        300,
        Math.floor(currentMs / 1000),
      ),
    ).toBe(true);
    assertNoPii(receivedRequests[0]!.body);

    // Calling sync immediately should respect backoff (0 claimed)
    const syncTooEarly = await server.federation.flushPending(peerId);
    expect(syncTooEarly.attempted).toBe(0);

    // Attempt 2 after 15s while still offline -> 30s backoff
    currentMs += 15_000;
    const syncFail2 = await server.federation.flushPending(peerId);
    expect(syncFail2.failed).toBe(1);
    const afterFail2 = server.repos.federation.getOutboxById(outboxAfterLap[0]!.id)!;
    expect(afterFail2.attempts).toBe(2);
    expect(Date.parse(afterFail2.nextRetryAt)).toBe(currentMs + 30_000);

    // Hub comes back online; advance past backoff -> delivered!
    hubOnline = true;
    currentMs += 30_000;
    const syncOk = await server.federation.flushPending(peerId);
    expect(syncOk.delivered).toBe(1);
    const afterOk = server.repos.federation.getOutboxById(outboxAfterLap[0]!.id)!;
    expect(afterOk.status).toBe("delivered");
    expect(afterOk.deliveredAt).toBeTruthy();

    // Verify GET /api/v1/federation/outbox exposes zero PII
    const outboxApiRes = await server.app.inject({
      method: "GET",
      url: "/api/v1/federation/outbox",
      headers: { cookie },
    });
    expect(outboxApiRes.statusCode).toBe(200);
    assertNoPii(outboxApiRes.body);
  });

  it("enqueues lap.retract on Lap Editor invalidate and version-bumped lap.upsert on driver reassign", async () => {
    const fetchFn = vi.fn(async () => new Response(JSON.stringify({ ok: true }), { status: 200 })) as unknown as typeof fetch;
    server = await createVenueServer({ dbPath: ":memory:", fetchFn });
    const cookie = await setupAdmin(server);

    server.repos.federation.createPeer({
      hubName: "Hub",
      hubUrl: "https://hub.openlaps.test",
      venueSlug: "miami-gp",
      sharedSecret: "sec-1",
      enabled: true,
      publishLaps: true,
      pullGlobal: true,
    });

    const rig = server.repos.rigs.createRig({ id: "rig-1", name: "Rig 1", zone: "main" });
    const session = server.repos.sessions.createSession({
      type: "solo",
      mode: "hotlap",
      status: "running",
      sim: "ac",
      trackSlug: "spa",
      carSlug: "gt3_porsche",
      durationMinutes: 15,
    });
    const d1 = server.repos.drivers.createDriver({
      displayName: "Driver One",
      handle: "driver_one",
      ...SECRET_PII,
    });
    const d2 = server.repos.drivers.createDriver({
      displayName: "Driver Two",
      handle: "driver_two",
      email: "d2-secret@example.com",
      phone: "305-555-0188",
      tags: ["d2-crm-tag"],
    });

    // Record valid lap (version 1) -> lap.upsert v1
    const lap = server.coordinator.persistAndBroadcastLap({
      sessionId: session.id,
      rigId: rig.id,
      driverId: d1.id,
      sim: "ac",
      trackSlug: "spa",
      carSlug: "gt3_porsche",
      lapNumber: 1,
      lapTimeMs: 135_000,
      isValid: true,
    });

    // Invalidate via Lap Editor (version 2) -> lap.retract v2
    const invRes = await server.app.inject({
      method: "PATCH",
      url: `/api/v1/laps/${lap.id}`,
      headers: { cookie },
      payload: { isValid: false, invalidReason: "cut_eau_rouge" },
    });
    expect(invRes.statusCode).toBe(200);
    expect(invRes.json().lap.version).toBe(2);

    const outboxAfterInv = server.repos.federation.listOutbox();
    expect(outboxAfterInv.map((o) => o.eventType)).toEqual(["lap.upsert", "lap.retract"]);
    expect(outboxAfterInv[1]!.payload.lapId).toBe(lap.id);
    expect(outboxAfterInv[1]!.payload.version).toBe(2);
    expect(outboxAfterInv[1]!.payload.reason).toBe("cut_eau_rouge");

    // Restore & reassign to d2 (version 3) -> lap.upsert v3 with d2 handle
    const reassignRes = await server.app.inject({
      method: "PATCH",
      url: `/api/v1/laps/${lap.id}`,
      headers: { cookie },
      payload: { isValid: true, invalidReason: null, driverId: d2.id },
    });
    expect(reassignRes.statusCode).toBe(200);
    expect(reassignRes.json().lap.version).toBe(3);

    const outboxAfterReassign = server.repos.federation.listOutbox();
    expect(outboxAfterReassign.map((o) => o.eventType)).toEqual([
      "lap.upsert",
      "lap.retract",
      "lap.upsert",
    ]);
    expect(outboxAfterReassign[2]!.payload.version).toBe(3);
    expect(outboxAfterReassign[2]!.payload.driverHandle).toBe("driver_two");
    expect(outboxAfterReassign[2]!.payload.driverPublicId).toBe(d2.publicId);

    const serialized = JSON.stringify(outboxAfterReassign);
    assertNoPii(serialized);
    expect(serialized).not.toContain("d2-secret@example.com");
    expect(serialized).not.toContain("305-555-0188");
    expect(serialized).not.toContain("d2-crm-tag");
  });

  it("pulls global times, validates zero-PII shape, rejects PII-tainted payloads, and caches offline in hub_global_cache", async () => {
    let returnPii = false;
    const fetchFn = vi.fn(async () => {
      if (returnPii) {
        return new Response(
          JSON.stringify({
            entries: [
              {
                id: "bad-1",
                venueSlug: "rogue-venue",
                venueName: "Rogue",
                driverPublicId: "pub-x",
                driverHandle: "rogue",
                email: "leak@example.com",
                sim: "ac",
                trackSlug: "monza",
                carSlug: "gt3_ferrari",
                lapTimeMs: 100_000,
                recordedAt: "2026-12-30T00:00:00.000Z",
              },
            ],
          }),
          { status: 200 },
        );
      }
      return new Response(
        JSON.stringify({
          entries: [
            {
              id: "hub-lap-42",
              venueSlug: "tokyo-sim",
              venueName: "Tokyo Sim Lounge",
              driverPublicId: "pub-kenji",
              driverHandle: "kenji",
              passportId: "pass-kenji",
              sim: "ac",
              trackSlug: "monza",
              carSlug: "gt3_ferrari",
              carClass: "GT3",
              lapTimeMs: 106_111,
              sectorTimesMs: [35_000, 35_111, 36_000],
              verifiedContent: true,
              fixedSetup: true,
              assistsUsed: [],
              recordedAt: "2026-12-30T01:00:00.000Z",
            },
          ],
        }),
        { status: 200 },
      );
    }) as unknown as typeof fetch;

    server = await createVenueServer({ dbPath: ":memory:", fetchFn });
    const cookie = await setupAdmin(server);
    const peer = server.repos.federation.createPeer({
      hubName: "Global Hub",
      hubUrl: "https://hub.openlaps.test",
      venueSlug: "miami-gp",
      sharedSecret: "sec-pull",
      enabled: true,
      publishLaps: true,
      pullGlobal: true,
    });

    const pullRes = await server.app.inject({
      method: "POST",
      url: "/api/v1/federation/pull",
      headers: { cookie },
      payload: { peerId: peer.id, sim: "ac", trackSlug: "monza", carSlug: "gt3_ferrari" },
    });
    expect(pullRes.statusCode).toBe(200);
    expect(pullRes.json().cached).toBe(1);

    const cached = server.repos.federation.queryGlobalCache({ sim: "ac", trackSlug: "monza" });
    expect(cached).toHaveLength(1);
    expect(cached[0]!.driverHandle).toBe("kenji");
    expect(cached[0]!.lapTimeMs).toBe(106_111);

    // Reject PII-tainted hub pull response without caching it
    returnPii = true;
    const badPullRes = await server.app.inject({
      method: "POST",
      url: "/api/v1/federation/pull",
      headers: { cookie },
      payload: { peerId: peer.id, sim: "ac", trackSlug: "monza" },
    });
    expect(badPullRes.statusCode).toBe(502);
    expect(server.repos.federation.queryGlobalCache({ sim: "ac", trackSlug: "monza" })).toHaveLength(1);
  });

  it("caps exponential backoff at 3600 seconds after repeated failures", async () => {
    const currentMs = 1_767_200_000_000;
    const fetchFn = vi.fn(async () => {
      throw new Error("ECONNREFUSED");
    }) as unknown as typeof fetch;

    server = await createVenueServer({
      dbPath: ":memory:",
      now: () => currentMs,
      fetchFn,
    });
    const peer = server.repos.federation.createPeer({
      hubName: "Offline Hub",
      hubUrl: "https://offline.openlaps.test",
      venueSlug: "miami-gp",
      sharedSecret: "sec-off",
      enabled: true,
      publishLaps: true,
      pullGlobal: false,
    });
    const enqueued = server.repos.federation.enqueueForAllPeers({
      eventId: "evt-backoff-test",
      eventType: "lap.retract",
      entityId: "lap-b",
      payload: {
        eventId: "evt-backoff-test",
        version: 2,
        venueSlug: "miami-gp",
        lapId: "lap-b",
        reason: "test",
        retractedAt: new Date(currentMs).toISOString(),
      },
    });
    // Force attempts = 9 so next attempt = 10 -> 15 * 2^9 = 7680s must cap at 3600s
    server.db
      .prepare("UPDATE federation_outbox SET attempts = 9, next_retry_at = ? WHERE id = ?")
      .run(new Date(currentMs - 1000).toISOString(), enqueued[0]!.id);

    const res = await server.federation.flushPending(peer.id);
    expect(res.failed).toBe(1);
    const updated = server.repos.federation.getOutboxById(enqueued[0]!.id)!;
    expect(updated.attempts).toBe(10);
    expect(Date.parse(updated.nextRetryAt)).toBe(currentMs + 3_600_000);
  });

  it("rejects unexpected extra fields on hub pull (strict schema) and redacts parenthesized phone numbers in lap.retract reason", async () => {
    const fetchFn = vi.fn(async () =>
      new Response(
        JSON.stringify({
          entries: [
            {
              id: "hub-lap-extra",
              venueSlug: "tokyo-sim",
              venueName: "Tokyo Sim",
              driverPublicId: "pub-1",
              driverHandle: "kenji",
              sim: "ac",
              trackSlug: "monza",
              carSlug: "gt3_ferrari",
              lapTimeMs: 106_000,
              recordedAt: "2026-12-30T01:00:00.000Z",
              unexpectedField: "should_fail_strict",
            },
          ],
        }),
        { status: 200 },
      ),
    ) as unknown as typeof fetch;

    server = await createVenueServer({ dbPath: ":memory:", fetchFn });
    const cookie = await setupAdmin(server);
    const peer = server.repos.federation.createPeer({
      hubName: "Strict Hub",
      hubUrl: "https://hub.openlaps.test",
      venueSlug: "miami-gp",
      sharedSecret: "sec-strict",
      enabled: true,
      publishLaps: true,
      pullGlobal: true,
    });

    const pullRes = await server.app.inject({
      method: "POST",
      url: "/api/v1/federation/pull",
      headers: { cookie },
      payload: { peerId: peer.id },
    });
    expect(pullRes.statusCode).toBe(502);

    const rig = server.repos.rigs.createRig({ id: "rig-1", name: "Rig 1", zone: "main" });
    const session = server.repos.sessions.createSession({
      type: "solo",
      mode: "hotlap",
      status: "running",
      sim: "ac",
      trackSlug: "monza",
      carSlug: "gt3_ferrari",
      durationMinutes: 15,
    });
    const lap = server.repos.laps.createLap({
      sessionId: session.id,
      rigId: rig.id,
      sim: "ac",
      trackSlug: "monza",
      carSlug: "gt3_ferrari",
      lapNumber: 1,
      lapTimeMs: 108_000,
      isValid: false,
    });
    const retracted = server.federation.enqueueLapRetract(
      lap,
      "contact +1 (305) 555-0199 or (305) 555-0199",
    );
    expect(retracted).toHaveLength(1);
    const reason = String(retracted[0]!.payload.reason);
    expect(reason).not.toContain("(305) 555-0199");
    expect(reason).toContain("[REDACTED_PHONE]");
  });
});
