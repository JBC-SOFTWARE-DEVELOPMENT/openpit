/**
 * Copyright (c) 2026 JBC Software Development LLC & OpenPit Contributors
 * SPDX-License-Identifier: MIT
 *
 * Clean-room binary codec for the public Assetto Corsa Dedicated Server
 * UDP plugin protocol (default local port 9996).
 *
 * All multi-byte integers and IEEE-754 floats are encoded Little-Endian.
 *
 * Wire layouts:
 * - String (ASCII/UTF-8):  [len: uint8][utf8 bytes: len]
 * - StringW (UTF-32LE):    [charCount: uint8][codePoints: charCount * uint32LE]
 *
 * Incoming (acServer -> plugin):
 * - ACS_NEW_SESSION (50):
 *     [50:u8][protocolVersion:u8][sessionIndex:u8][currentSessionIndex:u8][sessionCount:u8]
 *     [serverName:StringW][track:String][trackConfig:String][name:String]
 *     [sessionType:u8][time:u16LE][laps:u16LE][waitTime:u16LE]
 *     [ambientTemp:u8][roadTemp:u8][weatherGraphics:String][elapsedMs:i32LE]
 * - ACS_NEW_CONNECTION (51) / ACS_CONNECTION_CLOSED (52):
 *     [id:u8][driverName:StringW][driverGuid:StringW][carId:u8][carModel:String][carSkin:String]
 * - ACS_CAR_UPDATE (53):
 *     [53:u8][carId:u8][posX,posY,posZ:f32LE][velX,velY,velZ:f32LE]
 *     [gear:u8][engineRpm:u16LE][normalizedSplinePos:f32LE]
 * - ACS_CAR_INFO (54):
 *     [54:u8][carId:u8][isConnected:u8][carModel:StringW][carSkin:StringW]
 *     [driverName:StringW][driverTeam:StringW][driverGuid:StringW]
 * - ACS_LAP_COMPLETED (73):
 *     [73:u8][carId:u8][lapTimeMs:u32LE][cuts:u8][carsCount:u8]
 *     carsCount * ([carId:u8][lapTimeMs:u32LE][laps:u16LE][hasCompleted:u8])
 *     [gripLevel:f32LE]
 * - ACS_CLIENT_EVENT (130):
 *     [130:u8][eventType:u8][carId:u8]([otherCarId:u8] if CE_COLLISION_WITH_CAR)
 *     [speed:f32LE][worldX,worldY,worldZ:f32LE][relX,relY,relZ:f32LE]
 *
 * Outgoing (plugin -> acServer):
 * - ACS_SEND_CHAT (202):      [202:u8][carId:u8][message:StringW]
 * - ACS_BROADCAST_CHAT (203): [203:u8][message:StringW]
 * - ACS_KICK_USER (206):      [206:u8][carId:u8]
 */

// Incoming packet IDs (acServer -> plugin)
export const ACS_NEW_SESSION = 50;
export const ACS_NEW_CONNECTION = 51;
export const ACS_CONNECTION_CLOSED = 52;
export const ACS_CAR_UPDATE = 53;
export const ACS_CAR_INFO = 54;
export const ACS_END_SESSION = 55;
export const ACS_VERSION = 56;
export const ACS_CHAT = 57;
export const ACS_CLIENT_LOADED = 58;
export const ACS_SESSION_INFO = 59;
export const ACS_ERROR = 60;
export const ACS_LAP_COMPLETED = 73;
export const ACS_CLIENT_EVENT = 130;

// Client event subtypes
export const CE_COLLISION_WITH_CAR = 10;
export const CE_COLLISION_WITH_ENV = 11;

// Outgoing packet IDs (plugin -> acServer)
export const ACS_SEND_CHAT = 202;
export const ACS_BROADCAST_CHAT = 203;
export const ACS_KICK_USER = 206;

const MAX_STRING_LEN = 255;
const UTF8_ENCODER = new TextEncoder();
const UTF8_DECODER = new TextDecoder("utf-8", { fatal: false });

export interface AcVec3 {
  x: number;
  y: number;
  z: number;
}

export interface AcNewSessionInput {
  protocolVersion: number;
  sessionIndex: number;
  currentSessionIndex: number;
  sessionCount: number;
  serverName: string;
  track: string;
  trackConfig: string;
  name: string;
  sessionType: number;
  time: number;
  laps: number;
  waitTime: number;
  ambientTemp: number;
  roadTemp: number;
  weatherGraphics: string;
  elapsedMs: number;
}

export interface AcNewSessionPacket extends AcNewSessionInput {
  packetId: typeof ACS_NEW_SESSION;
  type: "ACS_NEW_SESSION";
}

export interface AcNewConnectionInput {
  driverName: string;
  driverGuid: string;
  carId: number;
  carModel: string;
  carSkin: string;
}

export interface AcNewConnectionPacket extends AcNewConnectionInput {
  packetId: typeof ACS_NEW_CONNECTION;
  type: "ACS_NEW_CONNECTION";
}

export interface AcConnectionClosedInput {
  driverName: string;
  driverGuid: string;
  carId: number;
  carModel: string;
  carSkin: string;
}

export interface AcConnectionClosedPacket extends AcConnectionClosedInput {
  packetId: typeof ACS_CONNECTION_CLOSED;
  type: "ACS_CONNECTION_CLOSED";
}

export interface AcCarUpdateInput {
  carId: number;
  pos: AcVec3;
  velocity: AcVec3;
  /** Raw AC wire gear byte: 0 = R, 1 = N, 2 = 1st, etc. */
  gear: number;
  engineRpm: number;
  normalizedSplinePos: number;
}

export interface AcCarUpdatePacket extends AcCarUpdateInput {
  packetId: typeof ACS_CAR_UPDATE;
  type: "ACS_CAR_UPDATE";
}

export interface AcCarInfoInput {
  carId: number;
  isConnected: boolean;
  carModel: string;
  carSkin: string;
  driverName: string;
  driverTeam: string;
  driverGuid: string;
}

export interface AcCarInfoPacket extends AcCarInfoInput {
  packetId: typeof ACS_CAR_INFO;
  type: "ACS_CAR_INFO";
}

export interface AcLapLeaderboardEntry {
  carId: number;
  lapTimeMs: number;
  laps: number;
  hasCompleted: boolean;
}

export interface AcLapCompletedInput {
  carId: number;
  lapTimeMs: number;
  cuts: number;
  leaderboard: AcLapLeaderboardEntry[];
  gripLevel: number;
}

export interface AcLapCompletedPacket extends AcLapCompletedInput {
  packetId: typeof ACS_LAP_COMPLETED;
  type: "ACS_LAP_COMPLETED";
  carsCount: number;
}

export interface AcClientEventInput {
  eventType: typeof CE_COLLISION_WITH_CAR | typeof CE_COLLISION_WITH_ENV;
  carId: number;
  otherCarId?: number;
  speed: number;
  worldPos: AcVec3;
  relPos: AcVec3;
}

export interface AcClientEventPacket extends AcClientEventInput {
  packetId: typeof ACS_CLIENT_EVENT;
  type: "ACS_CLIENT_EVENT";
}

export type AcUdpPacket =
  | AcNewSessionPacket
  | AcNewConnectionPacket
  | AcConnectionClosedPacket
  | AcCarUpdatePacket
  | AcCarInfoPacket
  | AcLapCompletedPacket
  | AcClientEventPacket;

function assertUint8(value: number, name: string): number {
  if (!Number.isInteger(value) || value < 0 || value > 255) {
    throw new RangeError(`${name} must be an integer between 0 and 255, received ${value}`);
  }
  return value;
}

class PacketReader {
  private readonly view: DataView;
  private readonly bytes: Uint8Array;
  private offset = 0;

  constructor(buf: Uint8Array) {
    this.bytes = buf;
    this.view = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
  }

  private has(byteCount: number): boolean {
    return byteCount >= 0 && this.offset + byteCount <= this.bytes.byteLength;
  }

  readUint8(): number | null {
    if (!this.has(1)) return null;
    const val = this.view.getUint8(this.offset);
    this.offset += 1;
    return val;
  }

  readUint16LE(): number | null {
    if (!this.has(2)) return null;
    const val = this.view.getUint16(this.offset, true);
    this.offset += 2;
    return val;
  }

  readUint32LE(): number | null {
    if (!this.has(4)) return null;
    const val = this.view.getUint32(this.offset, true);
    this.offset += 4;
    return val;
  }

  readInt32LE(): number | null {
    if (!this.has(4)) return null;
    const val = this.view.getInt32(this.offset, true);
    this.offset += 4;
    return val;
  }

  readFloat32LE(): number | null {
    if (!this.has(4)) return null;
    const val = this.view.getFloat32(this.offset, true);
    this.offset += 4;
    if (!Number.isFinite(val)) return null;
    return val;
  }

  readVec3(): AcVec3 | null {
    const x = this.readFloat32LE();
    const y = this.readFloat32LE();
    const z = this.readFloat32LE();
    if (x === null || y === null || z === null) return null;
    return { x, y, z };
  }

  readString(): string | null {
    const len = this.readUint8();
    if (len === null || !this.has(len)) return null;
    const slice = this.bytes.subarray(this.offset, this.offset + len);
    this.offset += len;
    return UTF8_DECODER.decode(slice);
  }

  readStringW(): string | null {
    const charCount = this.readUint8();
    if (charCount === null || !this.has(charCount * 4)) return null;
    let result = "";
    for (let i = 0; i < charCount; i++) {
      const codePoint = this.view.getUint32(this.offset, true);
      this.offset += 4;
      if (codePoint > 0x10ffff || (codePoint >= 0xd800 && codePoint <= 0xdfff)) {
        result += "\uFFFD";
      } else {
        result += String.fromCodePoint(codePoint);
      }
    }
    return result;
  }
}

class PacketWriter {
  private readonly chunks: number[] = [];

  writeUint8(value: number): this {
    this.chunks.push(value & 0xff);
    return this;
  }

  writeUint16LE(value: number): this {
    const buf = new ArrayBuffer(2);
    new DataView(buf).setUint16(0, value, true);
    const bytes = new Uint8Array(buf);
    this.chunks.push(bytes[0]!, bytes[1]!);
    return this;
  }

  writeUint32LE(value: number): this {
    const buf = new ArrayBuffer(4);
    new DataView(buf).setUint32(0, value, true);
    const bytes = new Uint8Array(buf);
    this.chunks.push(bytes[0]!, bytes[1]!, bytes[2]!, bytes[3]!);
    return this;
  }

  writeInt32LE(value: number): this {
    const buf = new ArrayBuffer(4);
    new DataView(buf).setInt32(0, value, true);
    const bytes = new Uint8Array(buf);
    this.chunks.push(bytes[0]!, bytes[1]!, bytes[2]!, bytes[3]!);
    return this;
  }

  writeFloat32LE(value: number): this {
    const buf = new ArrayBuffer(4);
    new DataView(buf).setFloat32(0, value, true);
    const bytes = new Uint8Array(buf);
    this.chunks.push(bytes[0]!, bytes[1]!, bytes[2]!, bytes[3]!);
    return this;
  }

  writeVec3(vec: AcVec3): this {
    return this.writeFloat32LE(vec.x).writeFloat32LE(vec.y).writeFloat32LE(vec.z);
  }

  writeString(value: string): this {
    const encoded = UTF8_ENCODER.encode(value);
    let end = encoded.byteLength;
    if (end > MAX_STRING_LEN) {
      end = MAX_STRING_LEN;
      while (end > 0 && (encoded[end]! & 0xc0) === 0x80) {
        end -= 1;
      }
    }
    this.writeUint8(end);
    for (let i = 0; i < end; i++) {
      this.chunks.push(encoded[i]!);
    }
    return this;
  }

  writeStringW(value: string): this {
    const codePoints = Array.from(value).slice(0, MAX_STRING_LEN);
    this.writeUint8(codePoints.length);
    for (const ch of codePoints) {
      this.writeUint32LE(ch.codePointAt(0) ?? 0);
    }
    return this;
  }

  toUint8Array(): Uint8Array {
    return Uint8Array.from(this.chunks);
  }
}

function decodeConnectionPacket<T extends typeof ACS_NEW_CONNECTION | typeof ACS_CONNECTION_CLOSED>(
  reader: PacketReader,
  packetId: T,
  type: T extends typeof ACS_NEW_CONNECTION ? "ACS_NEW_CONNECTION" : "ACS_CONNECTION_CLOSED",
): (T extends typeof ACS_NEW_CONNECTION ? AcNewConnectionPacket : AcConnectionClosedPacket) | null {
  const driverName = reader.readStringW();
  const driverGuid = reader.readStringW();
  const carId = reader.readUint8();
  const carModel = reader.readString();
  const carSkin = reader.readString();
  if (
    driverName === null ||
    driverGuid === null ||
    carId === null ||
    carModel === null ||
    carSkin === null
  ) {
    return null;
  }
  return {
    packetId,
    type,
    driverName,
    driverGuid,
    carId,
    carModel,
    carSkin,
  } as T extends typeof ACS_NEW_CONNECTION ? AcNewConnectionPacket : AcConnectionClosedPacket;
}

/**
 * Safely decode a raw Assetto Corsa server UDP plugin packet.
 * Returns `null` for empty, truncated, malformed, or unsupported packet IDs.
 */
export function decodeAcUdpPacket(buf: Uint8Array): AcUdpPacket | null {
  if (!(buf instanceof Uint8Array) || buf.byteLength === 0) {
    return null;
  }

  const reader = new PacketReader(buf);
  const packetId = reader.readUint8();
  if (packetId === null) {
    return null;
  }

  switch (packetId) {
    case ACS_NEW_SESSION: {
      const protocolVersion = reader.readUint8();
      const sessionIndex = reader.readUint8();
      const currentSessionIndex = reader.readUint8();
      const sessionCount = reader.readUint8();
      const serverName = reader.readStringW();
      const track = reader.readString();
      const trackConfig = reader.readString();
      const name = reader.readString();
      const sessionType = reader.readUint8();
      const time = reader.readUint16LE();
      const laps = reader.readUint16LE();
      const waitTime = reader.readUint16LE();
      const ambientTemp = reader.readUint8();
      const roadTemp = reader.readUint8();
      const weatherGraphics = reader.readString();
      const elapsedMs = reader.readInt32LE();

      if (
        protocolVersion === null ||
        sessionIndex === null ||
        currentSessionIndex === null ||
        sessionCount === null ||
        serverName === null ||
        track === null ||
        trackConfig === null ||
        name === null ||
        sessionType === null ||
        time === null ||
        laps === null ||
        waitTime === null ||
        ambientTemp === null ||
        roadTemp === null ||
        weatherGraphics === null ||
        elapsedMs === null
      ) {
        return null;
      }

      return {
        packetId: ACS_NEW_SESSION,
        type: "ACS_NEW_SESSION",
        protocolVersion,
        sessionIndex,
        currentSessionIndex,
        sessionCount,
        serverName,
        track,
        trackConfig,
        name,
        sessionType,
        time,
        laps,
        waitTime,
        ambientTemp,
        roadTemp,
        weatherGraphics,
        elapsedMs,
      };
    }

    case ACS_NEW_CONNECTION:
      return decodeConnectionPacket(reader, ACS_NEW_CONNECTION, "ACS_NEW_CONNECTION");

    case ACS_CONNECTION_CLOSED:
      return decodeConnectionPacket(reader, ACS_CONNECTION_CLOSED, "ACS_CONNECTION_CLOSED");

    case ACS_CAR_UPDATE: {
      const carId = reader.readUint8();
      const pos = reader.readVec3();
      const velocity = reader.readVec3();
      const gear = reader.readUint8();
      const engineRpm = reader.readUint16LE();
      const normalizedSplinePos = reader.readFloat32LE();

      if (
        carId === null ||
        pos === null ||
        velocity === null ||
        gear === null ||
        engineRpm === null ||
        normalizedSplinePos === null
      ) {
        return null;
      }

      return {
        packetId: ACS_CAR_UPDATE,
        type: "ACS_CAR_UPDATE",
        carId,
        pos,
        velocity,
        gear,
        engineRpm,
        normalizedSplinePos,
      };
    }

    case ACS_CAR_INFO: {
      const carId = reader.readUint8();
      const isConnected = reader.readUint8();
      const carModel = reader.readStringW();
      const carSkin = reader.readStringW();
      const driverName = reader.readStringW();
      const driverTeam = reader.readStringW();
      const driverGuid = reader.readStringW();

      if (
        carId === null ||
        isConnected === null ||
        carModel === null ||
        carSkin === null ||
        driverName === null ||
        driverTeam === null ||
        driverGuid === null
      ) {
        return null;
      }

      return {
        packetId: ACS_CAR_INFO,
        type: "ACS_CAR_INFO",
        carId,
        isConnected: isConnected !== 0,
        carModel,
        carSkin,
        driverName,
        driverTeam,
        driverGuid,
      };
    }

    case ACS_LAP_COMPLETED: {
      const carId = reader.readUint8();
      const lapTimeMs = reader.readUint32LE();
      const cuts = reader.readUint8();
      const carsCount = reader.readUint8();
      if (carId === null || lapTimeMs === null || cuts === null || carsCount === null) {
        return null;
      }

      const leaderboard: AcLapLeaderboardEntry[] = [];
      for (let i = 0; i < carsCount; i++) {
        const entryCarId = reader.readUint8();
        const entryTime = reader.readUint32LE();
        const entryLaps = reader.readUint16LE();
        const hasCompleted = reader.readUint8();
        if (
          entryCarId === null ||
          entryTime === null ||
          entryLaps === null ||
          hasCompleted === null
        ) {
          return null;
        }
        leaderboard.push({
          carId: entryCarId,
          lapTimeMs: entryTime,
          laps: entryLaps,
          hasCompleted: hasCompleted !== 0,
        });
      }

      const gripLevel = reader.readFloat32LE();
      if (gripLevel === null) {
        return null;
      }

      return {
        packetId: ACS_LAP_COMPLETED,
        type: "ACS_LAP_COMPLETED",
        carId,
        lapTimeMs,
        cuts,
        carsCount,
        leaderboard,
        gripLevel,
      };
    }

    case ACS_CLIENT_EVENT: {
      const eventType = reader.readUint8();
      if (eventType !== CE_COLLISION_WITH_CAR && eventType !== CE_COLLISION_WITH_ENV) {
        return null;
      }

      const carId = reader.readUint8();
      if (carId === null) {
        return null;
      }

      let otherCarId: number | undefined;
      if (eventType === CE_COLLISION_WITH_CAR) {
        const other = reader.readUint8();
        if (other === null) {
          return null;
        }
        otherCarId = other;
      }

      const speed = reader.readFloat32LE();
      const worldPos = reader.readVec3();
      const relPos = reader.readVec3();
      if (speed === null || worldPos === null || relPos === null) {
        return null;
      }

      return {
        packetId: ACS_CLIENT_EVENT,
        type: "ACS_CLIENT_EVENT",
        eventType,
        carId,
        ...(otherCarId !== undefined ? { otherCarId } : {}),
        speed,
        worldPos,
        relPos,
      };
    }

    default:
      return null;
  }
}

export function encodeAcKickUser(carId: number): Uint8Array {
  return new PacketWriter()
    .writeUint8(ACS_KICK_USER)
    .writeUint8(assertUint8(carId, "carId"))
    .toUint8Array();
}

export function encodeAcSendChat(carId: number, message: string): Uint8Array {
  return new PacketWriter()
    .writeUint8(ACS_SEND_CHAT)
    .writeUint8(assertUint8(carId, "carId"))
    .writeStringW(message)
    .toUint8Array();
}

export function encodeAcBroadcastChat(message: string): Uint8Array {
  return new PacketWriter()
    .writeUint8(ACS_BROADCAST_CHAT)
    .writeStringW(message)
    .toUint8Array();
}

export function encodeAcNewSession(input: AcNewSessionInput): Uint8Array {
  return new PacketWriter()
    .writeUint8(ACS_NEW_SESSION)
    .writeUint8(input.protocolVersion)
    .writeUint8(input.sessionIndex)
    .writeUint8(input.currentSessionIndex)
    .writeUint8(input.sessionCount)
    .writeStringW(input.serverName)
    .writeString(input.track)
    .writeString(input.trackConfig)
    .writeString(input.name)
    .writeUint8(input.sessionType)
    .writeUint16LE(input.time)
    .writeUint16LE(input.laps)
    .writeUint16LE(input.waitTime)
    .writeUint8(input.ambientTemp)
    .writeUint8(input.roadTemp)
    .writeString(input.weatherGraphics)
    .writeInt32LE(input.elapsedMs)
    .toUint8Array();
}

export function encodeAcNewConnection(input: AcNewConnectionInput): Uint8Array {
  return new PacketWriter()
    .writeUint8(ACS_NEW_CONNECTION)
    .writeStringW(input.driverName)
    .writeStringW(input.driverGuid)
    .writeUint8(assertUint8(input.carId, "carId"))
    .writeString(input.carModel)
    .writeString(input.carSkin)
    .toUint8Array();
}

export function encodeAcConnectionClosed(input: AcConnectionClosedInput): Uint8Array {
  return new PacketWriter()
    .writeUint8(ACS_CONNECTION_CLOSED)
    .writeStringW(input.driverName)
    .writeStringW(input.driverGuid)
    .writeUint8(assertUint8(input.carId, "carId"))
    .writeString(input.carModel)
    .writeString(input.carSkin)
    .toUint8Array();
}

export function encodeAcCarInfo(input: AcCarInfoInput): Uint8Array {
  return new PacketWriter()
    .writeUint8(ACS_CAR_INFO)
    .writeUint8(assertUint8(input.carId, "carId"))
    .writeUint8(input.isConnected ? 1 : 0)
    .writeStringW(input.carModel)
    .writeStringW(input.carSkin)
    .writeStringW(input.driverName)
    .writeStringW(input.driverTeam)
    .writeStringW(input.driverGuid)
    .toUint8Array();
}

export function encodeAcCarUpdate(input: AcCarUpdateInput): Uint8Array {
  return new PacketWriter()
    .writeUint8(ACS_CAR_UPDATE)
    .writeUint8(assertUint8(input.carId, "carId"))
    .writeVec3(input.pos)
    .writeVec3(input.velocity)
    .writeUint8(input.gear)
    .writeUint16LE(input.engineRpm)
    .writeFloat32LE(input.normalizedSplinePos)
    .toUint8Array();
}

export function encodeAcLapCompleted(input: AcLapCompletedInput): Uint8Array {
  const writer = new PacketWriter()
    .writeUint8(ACS_LAP_COMPLETED)
    .writeUint8(assertUint8(input.carId, "carId"))
    .writeUint32LE(input.lapTimeMs)
    .writeUint8(input.cuts)
    .writeUint8(Math.min(MAX_STRING_LEN, input.leaderboard.length));

  const count = Math.min(MAX_STRING_LEN, input.leaderboard.length);
  for (let i = 0; i < count; i++) {
    const entry = input.leaderboard[i]!;
    writer
      .writeUint8(assertUint8(entry.carId, "leaderboard.carId"))
      .writeUint32LE(entry.lapTimeMs)
      .writeUint16LE(entry.laps)
      .writeUint8(entry.hasCompleted ? 1 : 0);
  }

  return writer.writeFloat32LE(input.gripLevel).toUint8Array();
}

export function encodeAcClientEvent(input: AcClientEventInput): Uint8Array {
  const writer = new PacketWriter()
    .writeUint8(ACS_CLIENT_EVENT)
    .writeUint8(input.eventType)
    .writeUint8(assertUint8(input.carId, "carId"));

  if (input.eventType === CE_COLLISION_WITH_CAR) {
    writer.writeUint8(assertUint8(input.otherCarId ?? 0, "otherCarId"));
  }

  return writer
    .writeFloat32LE(input.speed)
    .writeVec3(input.worldPos)
    .writeVec3(input.relPos)
    .toUint8Array();
}
