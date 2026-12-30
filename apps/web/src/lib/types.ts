/**
 * Copyright (c) 2026 JBC Software Development LLC & OpenPit Contributors
 * SPDX-License-Identifier: MIT
 */
import type {
  LeaderboardOrientation,
  LeagueFormat,
  Rig,
  RigCheckResult,
  RigLauncherPolicy,
  SessionMode,
  SessionStatus,
  SessionType,
  SimId,
  TrafficConfig,
} from "@openpit/protocol";

export interface SafeAdminUser {
  id: string;
  username: string;
  role: string;
  createdAt: string;
}

export interface AuthStatusResponse {
  needsSetup: boolean;
  authenticated: boolean;
  authKind: "anonymous" | "admin" | "kiosk" | "api_key" | "rig";
  user: SafeAdminUser | null;
}

export interface PublicVenueInfo {
  name: string;
  slug: string;
  logoUrl: string | null;
  primaryColor: string | null;
  accentColor: string | null;
  theme: string;
  idleHeadline: string | null;
  idlePrompt: string | null;
  idleVideoUrl: string | null;
  timezone: string;
  updatedAt?: string;
}

export interface VenueSettings extends PublicVenueInfo {
  id: 1;
  rigLauncherPolicy: RigLauncherPolicy;
  mcpApprovalMode: "out_of_band" | "in_band";
}

export interface AdminRig extends Rig {
  launcherPolicyOverride?: RigLauncherPolicy | null;
  activeDriverId?: string | null;
  activePresetId?: string | null;
  clockStartedAt?: string | null;
  clockEndsAt?: string | null;
  clockWaitingSince?: string | null;
  pausedAt?: string | null;
  remainingMsOnPause?: number | null;
  rigCheck?: RigCheckResult | null;
  lastSeenAt?: string | null;
  sortOrder?: number;
}

export interface LaunchPreset {
  id: string;
  name: string;
  sim: SimId;
  mode: SessionMode;
  trackSlug: string;
  carSlug: string;
  durationMinutes: number;
  aiCount: number;
  aiStrength: number | null;
  weather: string | null;
  timeOfDay: string | null;
  assists: Record<string, unknown>;
  trafficConfig: TrafficConfig | null;
  startClockWhenReady: boolean;
  sortOrder: number;
  createdAt: string;
}

export interface SessionRecord {
  id: string;
  type: SessionType;
  mode: SessionMode;
  status: SessionStatus;
  title: string | null;
  zone: string;
  sim: SimId;
  trackSlug: string;
  carSlug: string;
  serverMode?: string | null;
  serverConfig?: Record<string, unknown> | null;
  joinUri?: string | null;
  isPublicRemoteJoin?: boolean;
  remoteSeats?: number;
  durationMinutes: number;
  startClockWhenReady?: boolean;
  trafficConfig?: TrafficConfig | null;
  createdAt: string;
  startedAt?: string | null;
  endedAt?: string | null;
}

export interface SimulatorStatus {
  active: boolean;
  sessionId: string | null;
  rigIds: string[];
  state: Record<string, unknown> | null;
}

export interface AiApprovalItem {
  id: string;
  toolName: string;
  args: Record<string, unknown>;
  impactSummary?: string;
  summary?: string;
  status: "pending" | "approved" | "rejected" | "executed" | "expired";
  requestedAt?: string;
  createdAt?: string;
  resolvedAt?: string | null;
  resolvedBy?: string | null;
  requestedBy?: string;
  result?: Record<string, unknown> | null;
}

export interface AiAuditLogItem {
  id: string;
  actor: string;
  toolName: string;
  argsRedacted: Record<string, unknown>;
  outcome: string;
  approvalId: string | null;
  createdAt: string;
}

export interface OpenTrackEvent {
  id: string;
  sessionId: string | null;
  name: string;
  mode: "laps" | "traffic";
  sim: SimId;
  trackSlug: string;
  carSlug: string;
  rigIds: string[];
  minutesPerGuest: number;
  setupGapSeconds: number;
  autoAdvance: boolean;
  lives: number | null;
  status: string;
  leaderboardSlug: string | null;
  createdAt: string;
  startedAt: string | null;
  endedAt: string | null;
}

export interface OpenTrackGuest {
  id: string;
  eventId: string;
  driverId: string | null;
  guestName: string;
  queueOrder: number;
  status: "queued" | "assigned" | "racing" | "paused" | "done";
  assignedRigId: string | null;
  remainingMs: number | null;
  runsCompleted: number;
  bestLapMs: number | null;
  bestTrafficScore: number | null;
  createdAt: string;
}

export interface GeneratedBundleFile {
  path: string;
  content: string;
  contentType: string;
}

export interface ExternalBundleResult {
  mode: "external";
  sim: SimId;
  serverHost: string;
  udpPort: number;
  tcpPort: number;
  httpPort: number;
  pluginLocalPort: number;
  pluginAddress: string;
  joinUri: string | null;
  files: GeneratedBundleFile[];
}

export interface ChallengeRecord {
  id: string;
  title: string;
  sim: SimId;
  trackSlug: string;
  carSlug: string;
  carClass: string | null;
  startsAt: string;
  endsAt: string;
  accessScope: "venue" | "remote" | "both";
  conditions: Record<string, unknown>;
  rules: Record<string, unknown>;
  prizesText: string | null;
  status: "draft" | "active" | "closed";
  leaderboardSlug: string | null;
  createdAt: string;
}

export interface LeagueRecord {
  id: string;
  name: string;
  sim: SimId;
  format: LeagueFormat;
  points: number[];
  rules: Record<string, unknown>;
  status: string;
  createdAt: string;
}

export interface LeagueEntryRecord {
  id: string;
  leagueId: string;
  driverId: string;
  carSlug: string | null;
  checkedIn: boolean;
  heatNumber: number | null;
  seedOrder: number | null;
  createdAt: string;
}

export type LeagueRoundStage =
  | "checkin"
  | "practice"
  | "qualifying"
  | "heats"
  | "mains"
  | "feature"
  | "complete";

export interface LeagueRoundRecord {
  id: string;
  leagueId: string;
  roundNumber: number;
  name: string;
  trackSlug: string;
  carSlug: string | null;
  stage: LeagueRoundStage;
  sessionId: string | null;
  startedAt: string | null;
  completedAt: string | null;
}

export interface LeagueStandingRow {
  rank: number;
  driverId?: string;
  driverPublicId: string;
  displayName: string;
  handle: string;
  points: number;
  roundsEntered: number;
  wins: number;
  podiums: number;
  bestLapMs: number | null;
}

export interface LapRecord {
  id: string;
  sessionId: string;
  rigId: string;
  driverId?: string | null;
  sim: SimId;
  trackSlug: string;
  carSlug: string;
  carClass: string | null;
  lapNumber: number;
  lapTimeMs: number;
  sectorTimesMs: number[];
  isValid: boolean;
  invalidReason: string | null;
  verifiedContent: boolean;
  fixedSetup: boolean;
  assistsUsed: string[];
  isEventGuest: boolean;
  version: number;
  recordedAt: string;
  updatedAt: string;
}

export interface LeaderboardFilters {
  sim?: SimId;
  trackSlug?: string;
  carSlug?: string;
  carClass?: string;
  organizationId?: string;
  organizationSlug?: string;
  from?: string;
  to?: string;
  verifiedOnly?: boolean;
  fixedSetupOnly?: boolean;
  includeEventGuests?: boolean;
}

export interface LeaderboardRecord {
  id: string;
  slug: string;
  title: string;
  mode: "laps" | "traffic";
  orientation: LeaderboardOrientation;
  theme: Record<string, unknown>;
  filters: LeaderboardFilters;
  includeGlobalTimes: boolean;
  maxRows: number;
  sponsorLogos: string[];
  createdAt: string;
  updatedAt: string;
}

export interface OrganizationRecord {
  id: string;
  name: string;
  slug: string;
  color: string | null;
  createdAt: string;
}

export interface DriverRecord {
  id: string;
  publicId: string;
  displayName: string;
  handle: string;
  passportId?: string | null;
  organizationId?: string | null;
  organizationName?: string | null;
  email?: string | null;
  phone?: string | null;
  waiverSignedAt?: string | null;
  waiverVersion?: string | null;
  waiverConsentText?: string | null;
  tags: string[];
  isEventGuest: boolean;
  createdAt?: string;
  updatedAt?: string;
}

export interface SignupFormRecord {
  id: string;
  slug: string;
  title: string;
  intro: string | null;
  imageUrl: string | null;
  waiverText: string;
  waiverVersion: string;
  fields: unknown[];
  defaultTags: string[];
  sponsorName: string | null;
  active: boolean;
  createdAt: string;
}

export interface DevicePairing {
  id: string;
  kind: "kiosk" | "tv";
  label: string;
  pairingExpiresAt: string | null;
  paired: boolean;
  pairedAt: string | null;
  revoked: boolean;
  revokedAt: string | null;
  createdAt: string;
}

export interface ApiKeyItem {
  id: string;
  label: string;
  scope: "read" | "write" | "mcp";
  keyPrefix: string;
  createdAt: string;
  lastUsedAt: string | null;
  revoked: boolean;
  revokedAt: string | null;
}

export interface WebhookItem {
  id: string;
  label: string;
  url: string;
  events: string[];
  enabled: boolean;
  hasSecret: boolean;
  createdAt: string;
}

export interface DiscordItem {
  id: string;
  label: string;
  webhookUrlMasked: string;
  events: string[];
  enabled: boolean;
  createdAt: string;
}

export interface FederationPeer {
  id: string;
  hubName: string;
  hubUrl: string;
  venueSlug: string;
  hasSharedSecret: boolean;
  enabled: boolean;
  publishLaps: boolean;
  pullGlobal: boolean;
  lastSyncAt: string | null;
  lastError: string | null;
  createdAt: string;
}

export interface OutboxItem {
  id: string;
  peerId: string;
  eventId: string;
  eventType: string;
  status: string;
  attempts: number;
  lastError: string | null;
  createdAt: string;
}

export interface LeaderboardQueryEntry {
  rank: number;
  driverPublicId: string;
  displayName: string;
  driverHandle: string;
  passportId: string | null;
  organizationName: string | null;
  isGlobal: boolean;
  venueSlug: string | null;
  venueName: string | null;
  sim: SimId;
  trackSlug: string;
  carSlug: string;
  carClass: string | null;
  lapTimeMs: number | null;
  gapMs: number | null;
  sectorTimesMs: number[];
  score: number | null;
  maxCombo: number | null;
  topSpeedKmh: number | null;
  verifiedContent: boolean;
  fixedSetup: boolean;
  recordedAt: string;
}

export interface PublicLeaderboardResponse {
  leaderboard: LeaderboardRecord;
  entries: LeaderboardQueryEntry[];
  totalEntries: number;
  generatedAt: string;
}

export interface PublicDriverProfile {
  publicId: string;
  displayName: string;
  handle: string;
  passportId: string | null;
  organizationName: string | null;
}

export interface SignupFormFieldSpec {
  name: string;
  label: string;
  type?: "text" | "number" | "select" | "checkbox" | "textarea";
  required?: boolean;
  placeholder?: string;
  options?: string[];
}

export interface PublicSignupForm {
  id: string;
  slug: string;
  title: string;
  intro: string | null;
  imageUrl: string | null;
  waiverText: string;
  waiverVersion: string;
  fields: SignupFormFieldSpec[];
  sponsorName: string | null;
  active: boolean;
}

export interface PublicFormSubmitResponse {
  submissionId: string;
  waiverVersion: string;
  sponsorOptIn: boolean;
  submittedAt: string;
  driver: PublicDriverProfile;
}

export interface PublicGroupSummary {
  id: string;
  title: string | null;
  mode: SessionMode;
  status: SessionStatus;
  sim: SimId;
  trackSlug: string;
  carSlug: string;
  durationMinutes: number;
  remoteSeats: number;
  joinUri: string | null;
  createdAt: string;
}

export interface RigPolicyResponse {
  rigId: string;
  launcherPolicy: RigLauncherPolicy;
  override: RigLauncherPolicy | null;
  venueDefault: RigLauncherPolicy;
}

export type RigInputNavAction =
  | "up"
  | "down"
  | "left"
  | "right"
  | "confirm"
  | "back"
  | "menu";

