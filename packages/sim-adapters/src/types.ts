/**
 * Copyright (c) 2026 JBC Software Development LLC & OpenPit Contributors
 * SPDX-License-Identifier: MIT
 */
import type {
  CarInfo,
  SessionMode,
  SimCapabilities,
  SimId,
  TrackInfo,
  TrafficConfig,
} from "@openpit/protocol";

export interface GeneratedFile {
  path: string;
  content: string;
  contentType: string;
}

export interface LaunchRequest {
  sim: SimId;
  trackSlug: string;
  carSlug: string;
  sessionMode: SessionMode;
  durationMinutes: number;
  maxLaps?: number;
  driverName?: string;
  serverHost?: string;
  httpPort?: number;
  tcpPort?: number;
  udpPort?: number;
  password?: string;
  fixedSetup?: boolean;
  assistsAllowed?: boolean;
  weather?: string;
  timeOfDay?: string;
  aiOpponents?: number;
  trafficConfig?: TrafficConfig;
}

export interface ServerEntry {
  model: string;
  skin?: string;
  driverName?: string;
  team?: string;
  guid?: string;
  ballastKg?: number;
  restrictor?: number;
  spectatorMode?: boolean;
}

export interface ServerBundleConfig {
  serverName: string;
  trackSlug: string;
  trackLayout?: string;
  carSlugs: string[];
  maxClients: number;
  tcpPort?: number;
  udpPort?: number;
  httpPort?: number;
  pluginLocalPort?: number;
  pluginAddress?: string;
  password?: string;
  adminPassword?: string;
  practiceMinutes?: number;
  qualifyMinutes?: number;
  raceLaps?: number;
  raceMinutes?: number;
  absAllowed?: 0 | 1 | 2;
  tcAllowed?: 0 | 1 | 2;
  stabilityAllowed?: boolean;
  autoClutchAllowed?: boolean;
  tyreBlanketsAllowed?: boolean;
  damageMultiplier?: number;
  fuelRate?: number;
  tyreWearRate?: number;
  ambientTempC?: number;
  roadTempC?: number;
  weatherGraphic?: string;
  dynamicTrackSessionStart?: number;
  dynamicTrackRandomness?: number;
  dynamicTrackSessionTransfer?: number;
  dynamicTrackLapGain?: number;
  entries?: ServerEntry[];
  trafficEnabled?: boolean;
  trafficConfig?: TrafficConfig;
  forceHttps?: boolean;
  registerToLobby?: boolean;
  loopMode?: boolean;
}

export interface SimAdapter {
  readonly id: SimId;
  readonly displayName: string;
  readonly tier: "full" | "starter";
  readonly capabilities: SimCapabilities;
  buildLaunchUri(req: LaunchRequest): string;
  generateClientConfig?(req: LaunchRequest): GeneratedFile[];
  generateServerBundle?(req: ServerBundleConfig): GeneratedFile[];
  getDefaultTracks(): TrackInfo[];
  getDefaultCars(): CarInfo[];
}

export interface TrackSplineSample {
  x: number;
  y: number;
  tangentRad: number;
}

export interface CanonicalTrack extends TrackInfo {
  points: Array<[number, number]>;
}
