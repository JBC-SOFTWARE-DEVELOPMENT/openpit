/**
 * Copyright (c) 2026 JBC Software Development LLC & OpenPit Contributors
 * SPDX-License-Identifier: MIT
 */
import type {
  AuditRepository,
  CompetitionRepository,
  DriverRepository,
  FederationRepository,
  IntegrationRepository,
  LapRecord,
  LapRepository,
  LeaderboardRepository,
  OpenTrackRepository,
  RigRepository,
  SessionRepository,
  TrafficRepository,
  VenueRepository,
} from "@openpit/database";
import type { TrafficScoreEvent } from "@openpit/protocol";

export const SERVER_VERSION = "0.1.0";

export interface VenueServerRepos {
  venue: VenueRepository;
  rigs: RigRepository;
  drivers: DriverRepository;
  sessions: SessionRepository;
  laps: LapRepository;
  traffic: TrafficRepository;
  openTrack: OpenTrackRepository;
  competitions: CompetitionRepository;
  leaderboards: LeaderboardRepository;
  integrations: IntegrationRepository;
  federation: FederationRepository;
  audit: AuditRepository;
}

export interface VenueServerHooks {
  onLapCompleted?: (lap: LapRecord) => void | Promise<void>;
  onLapUpdated?: (lap: LapRecord) => void | Promise<void>;
  onTrafficEvent?: (event: TrafficScoreEvent) => void | Promise<void>;
}
