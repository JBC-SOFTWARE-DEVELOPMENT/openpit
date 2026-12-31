/**
 * Copyright (c) 2026 JBC Software Development LLC & OpenPit Contributors
 * SPDX-License-Identifier: MIT
 */
export * from "./types.js";
export {
  CANONICAL_TRACKS,
  generateFallbackSpline,
  getTracksForSim,
  pointsToSvgPath,
  sampleTrackPoint,
  type TrackSplineInput,
} from "./catalog/tracks.js";
export { CANONICAL_CARS, getCarsForSim } from "./catalog/cars.js";
export {
  acAdapter,
  buildContentManagerJoinUri,
  generateAcEntryListIni,
  generateAcRaceIni,
  generateAcServerCfgIni,
  generateAssettoServerExtraCfgYml,
  sanitizeIniValue,
} from "./adapters/ac.js";
export {
  accAdapter,
  generateAccBroadcastingJson,
  generateAccEventJson,
  type AccEventConfig,
} from "./adapters/acc.js";
export { iracingAdapter, type IRacingAdapter } from "./adapters/iracing.js";
export { ams2Adapter, type Ams2Adapter } from "./adapters/ams2.js";
export { rf2Adapter, type Rf2Adapter } from "./adapters/rf2.js";
export { lmuAdapter, type LmuAdapter } from "./adapters/lmu.js";
export { acEvoAdapter, type AcEvoAdapter } from "./adapters/ac-evo.js";
export { SimAdapterRegistry, defaultSimAdapterRegistry } from "./registry.js";
export {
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
  type AcCarInfoInput,
  type AcCarInfoPacket,
  type AcCarUpdateInput,
  type AcCarUpdatePacket,
  type AcClientEventInput,
  type AcClientEventPacket,
  type AcConnectionClosedInput,
  type AcConnectionClosedPacket,
  type AcLapCompletedInput,
  type AcLapCompletedPacket,
  type AcLapLeaderboardEntry,
  type AcNewConnectionInput,
  type AcNewConnectionPacket,
  type AcNewSessionInput,
  type AcNewSessionPacket,
  type AcUdpPacket,
  type AcVec3,
} from "./ac-udp/protocol.js";
export {
  TrafficScoringEngine,
  type CarPositionInput,
  type TrafficScoringEngineOptions,
} from "./traffic/scoring-engine.js";
export {
  LiveVenueSimulator,
  type LiveVenueSimulatorOptions,
  type LiveVenueSimulatorState,
  type SimulatorMode,
  type SimulatorRigState,
  type SimulatorStepResult,
  type SimulatorTrafficCarState,
} from "./simulator/live-demo-simulator.js";
