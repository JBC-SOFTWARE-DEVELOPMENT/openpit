/**
 * Copyright (c) 2026 JBC Software Development LLC & OpenPit Contributors
 * SPDX-License-Identifier: MIT
 */
import { describe, expect, it } from "vitest";
import {
  ACS_BROADCAST_CHAT,
  ACS_CAR_INFO,
  ACS_CAR_UPDATE,
  ACS_CHAT,
  ACS_CLIENT_EVENT,
  ACS_CLIENT_LOADED,
  ACS_CONNECTION_CLOSED,
  ACS_END_SESSION,
  ACS_ERROR,
  ACS_KICK_USER,
  ACS_LAP_COMPLETED,
  ACS_NEW_CONNECTION,
  ACS_NEW_SESSION,
  ACS_SEND_CHAT,
  ACS_SESSION_INFO,
  ACS_VERSION,
  CE_COLLISION_WITH_CAR,
  CE_COLLISION_WITH_ENV,
  decodeAcUdpPacket,
  encodeAcBroadcastChat,
  encodeAcCarInfo,
  encodeAcCarUpdate,
  encodeAcClientEvent,
  encodeAcConnectionClosed,
  encodeAcKickUser,
  encodeAcLapCompleted,
  encodeAcNewConnection,
  encodeAcNewSession,
  encodeAcSendChat,
} from "../src/index.js";

function decodeUtf32Le(bytes: Uint8Array, offset: number): { value: string; nextOffset: number } {
  const charCount = bytes[offset]!;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let value = "";
  for (let i = 0; i < charCount; i++) {
    const codePoint = view.getUint32(offset + 1 + i * 4, true);
    value += String.fromCodePoint(codePoint);
  }
  return { value, nextOffset: offset + 1 + charCount * 4 };
}

describe("AC UDP 9996 protocol constants", () => {
  it("matches public AC server UDP plugin packet identifiers", () => {
    expect(ACS_NEW_SESSION).toBe(50);
    expect(ACS_NEW_CONNECTION).toBe(51);
    expect(ACS_CONNECTION_CLOSED).toBe(52);
    expect(ACS_CAR_UPDATE).toBe(53);
    expect(ACS_CAR_INFO).toBe(54);
    expect(ACS_END_SESSION).toBe(55);
    expect(ACS_VERSION).toBe(56);
    expect(ACS_CHAT).toBe(57);
    expect(ACS_CLIENT_LOADED).toBe(58);
    expect(ACS_SESSION_INFO).toBe(59);
    expect(ACS_ERROR).toBe(60);
    expect(ACS_LAP_COMPLETED).toBe(73);
    expect(ACS_CLIENT_EVENT).toBe(130);
    expect(CE_COLLISION_WITH_CAR).toBe(10);
    expect(CE_COLLISION_WITH_ENV).toBe(11);
    expect(ACS_SEND_CHAT).toBe(202);
    expect(ACS_BROADCAST_CHAT).toBe(203);
    expect(ACS_KICK_USER).toBe(206);
  });
});

describe("AC UDP incoming packet encode/decode round-trips", () => {
  it("round-trips ACS_NEW_SESSION with UTF-32LE serverName and UTF-8 strings", () => {
    const encoded = encodeAcNewSession({
      protocolVersion: 4,
      sessionIndex: 1,
      currentSessionIndex: 1,
      sessionCount: 3,
      serverName: "OpenPit Café #1 🏁",
      track: "shuto_revival_project_beta",
      trackConfig: "overload_layout",
      name: "Traffic Run",
      sessionType: 1,
      time: 30,
      laps: 0,
      waitTime: 60,
      ambientTemp: 21,
      roadTemp: 27,
      weatherGraphics: "3_clear",
      elapsedMs: 12345,
    });

    const decoded = decodeAcUdpPacket(encoded);
    expect(decoded).not.toBeNull();
    expect(decoded?.packetId).toBe(ACS_NEW_SESSION);
    expect(decoded?.type).toBe("ACS_NEW_SESSION");
    if (decoded?.type !== "ACS_NEW_SESSION") return;

    expect(decoded.protocolVersion).toBe(4);
    expect(decoded.sessionIndex).toBe(1);
    expect(decoded.currentSessionIndex).toBe(1);
    expect(decoded.sessionCount).toBe(3);
    expect(decoded.serverName).toBe("OpenPit Café #1 🏁");
    expect(decoded.track).toBe("shuto_revival_project_beta");
    expect(decoded.trackConfig).toBe("overload_layout");
    expect(decoded.name).toBe("Traffic Run");
    expect(decoded.sessionType).toBe(1);
    expect(decoded.time).toBe(30);
    expect(decoded.laps).toBe(0);
    expect(decoded.waitTime).toBe(60);
    expect(decoded.ambientTemp).toBe(21);
    expect(decoded.roadTemp).toBe(27);
    expect(decoded.weatherGraphics).toBe("3_clear");
    expect(decoded.elapsedMs).toBe(12345);
  });

  it("round-trips ACS_NEW_CONNECTION and ACS_CONNECTION_CLOSED", () => {
    const conn = encodeAcNewConnection({
      driverName: "Maxine Drift",
      driverGuid: "76561198000000001",
      carId: 7,
      carModel: "ks_ferrari_488_gt3",
      carSkin: "00_red",
    });
    const decodedConn = decodeAcUdpPacket(conn);
    expect(decodedConn).toEqual({
      packetId: ACS_NEW_CONNECTION,
      type: "ACS_NEW_CONNECTION",
      driverName: "Maxine Drift",
      driverGuid: "76561198000000001",
      carId: 7,
      carModel: "ks_ferrari_488_gt3",
      carSkin: "00_red",
    });

    const closed = encodeAcConnectionClosed({
      driverName: "Maxine Drift",
      driverGuid: "76561198000000001",
      carId: 7,
      carModel: "ks_ferrari_488_gt3",
      carSkin: "00_red",
    });
    const decodedClosed = decodeAcUdpPacket(closed);
    expect(decodedClosed).toEqual({
      packetId: ACS_CONNECTION_CLOSED,
      type: "ACS_CONNECTION_CLOSED",
      driverName: "Maxine Drift",
      driverGuid: "76561198000000001",
      carId: 7,
      carModel: "ks_ferrari_488_gt3",
      carSkin: "00_red",
    });
  });

  it("round-trips ACS_CAR_INFO with UTF-32LE fields", () => {
    const encoded = encodeAcCarInfo({
      carId: 3,
      isConnected: true,
      carModel: "ks_porsche_911_gt3_r_2016",
      carSkin: "01_white",
      driverName: "Sébastien",
      driverTeam: "OpenPit Racing",
      driverGuid: "76561198000000099",
    });
    const decoded = decodeAcUdpPacket(encoded);
    expect(decoded).toEqual({
      packetId: ACS_CAR_INFO,
      type: "ACS_CAR_INFO",
      carId: 3,
      isConnected: true,
      carModel: "ks_porsche_911_gt3_r_2016",
      carSkin: "01_white",
      driverName: "Sébastien",
      driverTeam: "OpenPit Racing",
      driverGuid: "76561198000000099",
    });
  });

  it("round-trips ACS_CAR_UPDATE using little-endian float32 values and respects subarray byteOffset", () => {
    const payload = encodeAcCarUpdate({
      carId: 12,
      pos: { x: 1024.5, y: 12.25, z: -480.75 },
      velocity: { x: 45.5, y: -0.5, z: -12.25 },
      gear: 5,
      engineRpm: 7850,
      normalizedSplinePos: 0.425,
    });
    expect(payload.byteLength).toBe(33);

    // Embed inside a larger buffer with non-zero byteOffset to catch DataView offset bugs.
    const padded = new Uint8Array(payload.byteLength + 10);
    padded.fill(0xff);
    padded.set(payload, 6);
    const slice = padded.subarray(6, 6 + payload.byteLength);

    const decoded = decodeAcUdpPacket(slice);
    expect(decoded?.type).toBe("ACS_CAR_UPDATE");
    if (decoded?.type !== "ACS_CAR_UPDATE") return;

    expect(decoded.packetId).toBe(ACS_CAR_UPDATE);
    expect(decoded.carId).toBe(12);
    expect(decoded.pos.x).toBeCloseTo(1024.5, 3);
    expect(decoded.pos.y).toBeCloseTo(12.25, 3);
    expect(decoded.pos.z).toBeCloseTo(-480.75, 3);
    expect(decoded.velocity.x).toBeCloseTo(45.5, 3);
    expect(decoded.velocity.y).toBeCloseTo(-0.5, 3);
    expect(decoded.velocity.z).toBeCloseTo(-12.25, 3);
    expect(decoded.gear).toBe(5);
    expect(decoded.engineRpm).toBe(7850);
    expect(decoded.normalizedSplinePos).toBeCloseTo(0.425, 4);
  });

  it("round-trips ACS_LAP_COMPLETED including leaderboard entries and gripLevel", () => {
    const encoded = encodeAcLapCompleted({
      carId: 2,
      lapTimeMs: 108432,
      cuts: 1,
      leaderboard: [
        { carId: 2, lapTimeMs: 108432, laps: 5, hasCompleted: false },
        { carId: 4, lapTimeMs: 109001, laps: 4, hasCompleted: true },
      ],
      gripLevel: 0.985,
    });

    const decoded = decodeAcUdpPacket(encoded);
    expect(decoded?.type).toBe("ACS_LAP_COMPLETED");
    if (decoded?.type !== "ACS_LAP_COMPLETED") return;

    expect(decoded.packetId).toBe(ACS_LAP_COMPLETED);
    expect(decoded.carId).toBe(2);
    expect(decoded.lapTimeMs).toBe(108432);
    expect(decoded.cuts).toBe(1);
    expect(decoded.carsCount).toBe(2);
    expect(decoded.leaderboard).toEqual([
      { carId: 2, lapTimeMs: 108432, laps: 5, hasCompleted: false },
      { carId: 4, lapTimeMs: 109001, laps: 4, hasCompleted: true },
    ]);
    expect(decoded.gripLevel).toBeCloseTo(0.985, 4);
  });

  it("round-trips ACS_CLIENT_EVENT for car-to-car and environment collisions", () => {
    const carHit = encodeAcClientEvent({
      eventType: CE_COLLISION_WITH_CAR,
      carId: 1,
      otherCarId: 9,
      speed: 74.25,
      worldPos: { x: 10, y: 1, z: -20 },
      relPos: { x: 0.5, y: 0.1, z: -1.2 },
    });
    const decodedCarHit = decodeAcUdpPacket(carHit);
    expect(decodedCarHit?.type).toBe("ACS_CLIENT_EVENT");
    if (decodedCarHit?.type !== "ACS_CLIENT_EVENT") return;

    expect(decodedCarHit.eventType).toBe(CE_COLLISION_WITH_CAR);
    expect(decodedCarHit.carId).toBe(1);
    expect(decodedCarHit.otherCarId).toBe(9);
    expect(decodedCarHit.speed).toBeCloseTo(74.25, 3);
    expect(decodedCarHit.worldPos.x).toBeCloseTo(10, 3);
    expect(decodedCarHit.worldPos.y).toBeCloseTo(1, 3);
    expect(decodedCarHit.worldPos.z).toBeCloseTo(-20, 3);
    expect(decodedCarHit.relPos.x).toBeCloseTo(0.5, 3);
    expect(decodedCarHit.relPos.y).toBeCloseTo(0.1, 3);
    expect(decodedCarHit.relPos.z).toBeCloseTo(-1.2, 3);

    const envHit = encodeAcClientEvent({
      eventType: CE_COLLISION_WITH_ENV,
      carId: 4,
      speed: 92.5,
      worldPos: { x: 200, y: 2, z: 300 },
      relPos: { x: -0.25, y: 0, z: 1.5 },
    });
    const decodedEnvHit = decodeAcUdpPacket(envHit);
    expect(decodedEnvHit?.type).toBe("ACS_CLIENT_EVENT");
    if (decodedEnvHit?.type !== "ACS_CLIENT_EVENT") return;

    expect(decodedEnvHit.eventType).toBe(CE_COLLISION_WITH_ENV);
    expect(decodedEnvHit.carId).toBe(4);
    expect(decodedEnvHit.otherCarId).toBeUndefined();
    expect(decodedEnvHit.speed).toBeCloseTo(92.5, 3);
  });
});

describe("AC UDP outgoing packet encoders", () => {
  it("encodes ACS_KICK_USER, ACS_SEND_CHAT, and ACS_BROADCAST_CHAT", () => {
    const kick = encodeAcKickUser(5);
    expect(Array.from(kick)).toEqual([ACS_KICK_USER, 5]);
    expect(() => encodeAcKickUser(256)).toThrow(RangeError);
    expect(() => encodeAcKickUser(-1)).toThrow(RangeError);

    const sendChat = encodeAcSendChat(2, "Nice pass!");
    expect(sendChat[0]).toBe(ACS_SEND_CHAT);
    expect(sendChat[1]).toBe(2);
    const decodedSend = decodeUtf32Le(sendChat, 2);
    expect(decodedSend.value).toBe("Nice pass!");
    expect(decodedSend.nextOffset).toBe(sendChat.byteLength);

    const broadcast = encodeAcBroadcastChat("Traffic live!");
    expect(broadcast[0]).toBe(ACS_BROADCAST_CHAT);
    const decodedBroadcast = decodeUtf32Le(broadcast, 1);
    expect(decodedBroadcast.value).toBe("Traffic live!");
    expect(decodedBroadcast.nextOffset).toBe(broadcast.byteLength);
  });
});

describe("AC UDP bounds safety", () => {
  it("returns null on empty, unknown, malformed, or truncated packets without throwing", () => {
    expect(decodeAcUdpPacket(new Uint8Array(0))).toBeNull();
    expect(decodeAcUdpPacket(new Uint8Array([255, 0, 1]))).toBeNull();
    expect(decodeAcUdpPacket(new Uint8Array([ACS_END_SESSION]))).toBeNull();

    const validPackets = [
      encodeAcNewSession({
        protocolVersion: 4,
        sessionIndex: 0,
        currentSessionIndex: 0,
        sessionCount: 1,
        serverName: "Test",
        track: "monza",
        trackConfig: "",
        name: "Practice",
        sessionType: 1,
        time: 10,
        laps: 0,
        waitTime: 30,
        ambientTemp: 20,
        roadTemp: 25,
        weatherGraphics: "3_clear",
        elapsedMs: 100,
      }),
      encodeAcNewConnection({
        driverName: "Driver",
        driverGuid: "123",
        carId: 0,
        carModel: "car",
        carSkin: "skin",
      }),
      encodeAcConnectionClosed({
        driverName: "Driver",
        driverGuid: "123",
        carId: 0,
        carModel: "car",
        carSkin: "skin",
      }),
      encodeAcCarInfo({
        carId: 0,
        isConnected: true,
        carModel: "car",
        carSkin: "skin",
        driverName: "Driver",
        driverTeam: "Team",
        driverGuid: "123",
      }),
      encodeAcCarUpdate({
        carId: 0,
        pos: { x: 1, y: 2, z: 3 },
        velocity: { x: 4, y: 5, z: 6 },
        gear: 3,
        engineRpm: 5000,
        normalizedSplinePos: 0.5,
      }),
      encodeAcLapCompleted({
        carId: 0,
        lapTimeMs: 90000,
        cuts: 0,
        leaderboard: [{ carId: 0, lapTimeMs: 90000, laps: 1, hasCompleted: false }],
        gripLevel: 0.99,
      }),
      encodeAcClientEvent({
        eventType: CE_COLLISION_WITH_CAR,
        carId: 0,
        otherCarId: 1,
        speed: 40,
        worldPos: { x: 0, y: 0, z: 0 },
        relPos: { x: 0, y: 0, z: 0 },
      }),
      encodeAcClientEvent({
        eventType: CE_COLLISION_WITH_ENV,
        carId: 0,
        speed: 40,
        worldPos: { x: 0, y: 0, z: 0 },
        relPos: { x: 0, y: 0, z: 0 },
      }),
    ];

    for (const full of validPackets) {
      for (let len = 0; len < full.byteLength; len++) {
        expect(() => decodeAcUdpPacket(full.subarray(0, len))).not.toThrow();
        expect(decodeAcUdpPacket(full.subarray(0, len))).toBeNull();
      }
    }

    // Unknown client event subtype
    const unknownEvent = encodeAcClientEvent({
      eventType: CE_COLLISION_WITH_ENV,
      carId: 0,
      speed: 20,
      worldPos: { x: 0, y: 0, z: 0 },
      relPos: { x: 0, y: 0, z: 0 },
    });
    unknownEvent[1] = 99;
    expect(decodeAcUdpPacket(unknownEvent)).toBeNull();

    // Invalid UTF-32LE code point (> 0x10ffff) should not throw RangeError
    const badUtf32 = encodeAcCarInfo({
      carId: 0,
      isConnected: true,
      carModel: "a",
      carSkin: "b",
      driverName: "c",
      driverTeam: "d",
      driverGuid: "e",
    });
    const view = new DataView(badUtf32.buffer, badUtf32.byteOffset, badUtf32.byteLength);
    // Overwrite first UTF-32 code point of carModel (offset: 1 packet + 1 carId + 1 isConn + 1 len = 4)
    view.setUint32(4, 0xffffffff, true);
    expect(() => decodeAcUdpPacket(badUtf32)).not.toThrow();
    const decodedBad = decodeAcUdpPacket(badUtf32);
    expect(decodedBad?.type).toBe("ACS_CAR_INFO");
  });

  it("rejects non-finite float32 values (NaN, +Infinity, -Infinity) by returning null", () => {
    for (const badFloat of [Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY]) {
      const carUpdate = encodeAcCarUpdate({
        carId: 1,
        pos: { x: badFloat, y: 0, z: 0 },
        velocity: { x: 0, y: 0, z: 0 },
        gear: 2,
        engineRpm: 4000,
        normalizedSplinePos: 0.25,
      });
      expect(decodeAcUdpPacket(carUpdate)).toBeNull();

      const badSpline = encodeAcCarUpdate({
        carId: 1,
        pos: { x: 0, y: 0, z: 0 },
        velocity: { x: 0, y: 0, z: 0 },
        gear: 2,
        engineRpm: 4000,
        normalizedSplinePos: badFloat,
      });
      expect(decodeAcUdpPacket(badSpline)).toBeNull();

      const lap = encodeAcLapCompleted({
        carId: 1,
        lapTimeMs: 90000,
        cuts: 0,
        leaderboard: [],
        gripLevel: badFloat,
      });
      expect(decodeAcUdpPacket(lap)).toBeNull();

      const collision = encodeAcClientEvent({
        eventType: CE_COLLISION_WITH_ENV,
        carId: 1,
        speed: badFloat,
        worldPos: { x: 0, y: 0, z: 0 },
        relPos: { x: 0, y: 0, z: 0 },
      });
      expect(decodeAcUdpPacket(collision)).toBeNull();
    }
  });

  it("decodes an independently hand-crafted little-endian ACS_CAR_UPDATE byte vector", () => {
    // Wire layout: [53][carId=7][pos=(1.0, -2.5, 3.0)][vel=(10.0, 0.0, -0.5)][gear=4][rpm=6500 (0x1964)][spline=0.5]
    const raw = new Uint8Array([
      53, // ACS_CAR_UPDATE
      7, // carId
      0x00, 0x00, 0x80, 0x3f, // pos.x = 1.0f LE
      0x00, 0x00, 0x20, 0xc0, // pos.y = -2.5f LE
      0x00, 0x00, 0x40, 0x40, // pos.z = 3.0f LE
      0x00, 0x00, 0x20, 0x41, // vel.x = 10.0f LE
      0x00, 0x00, 0x00, 0x00, // vel.y = 0.0f LE
      0x00, 0x00, 0x00, 0xbf, // vel.z = -0.5f LE
      4, // gear
      0x64, 0x19, // engineRpm = 6500 uint16 LE
      0x00, 0x00, 0x00, 0x3f, // normalizedSplinePos = 0.5f LE
    ]);

    const decoded = decodeAcUdpPacket(raw);
    expect(decoded).toEqual({
      packetId: ACS_CAR_UPDATE,
      type: "ACS_CAR_UPDATE",
      carId: 7,
      pos: { x: 1.0, y: -2.5, z: 3.0 },
      velocity: { x: 10.0, y: 0.0, z: -0.5 },
      gear: 4,
      engineRpm: 6500,
      normalizedSplinePos: 0.5,
    });
  });

  it("truncates >255-byte multi-byte UTF-8 strings cleanly on code point boundaries", () => {
    // 2-byte UTF-8 char 'é' straddling byte 255: 254 ASCII bytes + 'é' (bytes 254..255)
    const twoByteStraddle = "a".repeat(254) + "é" + "tail";
    // 4-byte UTF-8 emoji '🏁' straddling byte 255: 253 ASCII bytes + '🏁' (bytes 253..256)
    const fourByteStraddle = "b".repeat(253) + "🏁" + "tail";

    const packet = encodeAcNewSession({
      protocolVersion: 4,
      sessionIndex: 0,
      currentSessionIndex: 0,
      sessionCount: 1,
      serverName: "Boundary Test",
      track: twoByteStraddle,
      trackConfig: fourByteStraddle,
      name: "Race",
      sessionType: 3,
      time: 10,
      laps: 5,
      waitTime: 20,
      ambientTemp: 20,
      roadTemp: 24,
      weatherGraphics: "3_clear",
      elapsedMs: 0,
    });

    const decoded = decodeAcUdpPacket(packet);
    expect(decoded?.type).toBe("ACS_NEW_SESSION");
    if (decoded?.type !== "ACS_NEW_SESSION") return;

    expect(decoded.track).toBe("a".repeat(254));
    expect(decoded.track).not.toContain("\uFFFD");
    expect(decoded.trackConfig).toBe("b".repeat(253));
    expect(decoded.trackConfig).not.toContain("\uFFFD");
  });
});
