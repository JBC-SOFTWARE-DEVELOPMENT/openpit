/**
 * Copyright (c) 2026 JBC Software Development LLC & OpenPit Contributors
 * SPDX-License-Identifier: MIT
 */
import type { LeaderboardOrientation, LeagueFormat, RigLauncherPolicy, SessionMode, SimId } from "@openpit/protocol";
import type {
  AdminRig,
  AiApprovalItem,
  AiAuditLogItem,
  ApiKeyItem,
  AuthStatusResponse,
  ChallengeRecord,
  DevicePairing,
  DiscordItem,
  DriverRecord,
  ExternalBundleResult,
  FederationPeer,
  LapRecord,
  LaunchPreset,
  LeaderboardFilters,
  LeaderboardRecord,
  LeagueEntryRecord,
  LeagueRecord,
  LeagueRoundRecord,
  LeagueStandingRow,
  OpenTrackEvent,
  OpenTrackGuest,
  OrganizationRecord,
  OutboxItem,
  PublicDriverProfile,
  PublicFormSubmitResponse,
  PublicGroupSummary,
  PublicLeaderboardResponse,
  PublicSignupForm,
  PublicVenueInfo,
  RigPolicyResponse,
  SafeAdminUser,
  SessionRecord,
  SignupFormRecord,
  SimulatorStatus,
  VenueSettings,
  WebhookItem,
} from "./types.js";

export const KIOSK_TOKEN_STORAGE_KEY = "openpit_kiosk_token";
export const RIG_TOKEN_STORAGE_KEY = "openpit_rig_token";

export class ApiError extends Error {
  constructor(
    message: string,
    public readonly status: number,
    public readonly code?: string,
    public readonly details?: unknown,
  ) {
    super(message);
    this.name = "ApiError";
  }
}

export function getKioskToken(): string | null {
  try {
    return window.localStorage.getItem(KIOSK_TOKEN_STORAGE_KEY);
  } catch {
    return null;
  }
}

export function setKioskToken(token: string): void {
  window.localStorage.setItem(KIOSK_TOKEN_STORAGE_KEY, token);
}

export function clearKioskToken(): void {
  window.localStorage.removeItem(KIOSK_TOKEN_STORAGE_KEY);
}

export function getRigToken(): string | null {
  try {
    return window.localStorage.getItem(RIG_TOKEN_STORAGE_KEY);
  } catch {
    return null;
  }
}

export function setRigToken(token: string): void {
  window.localStorage.setItem(RIG_TOKEN_STORAGE_KEY, token);
}

export function clearRigToken(): void {
  window.localStorage.removeItem(RIG_TOKEN_STORAGE_KEY);
}

export interface RequestOptions extends Omit<RequestInit, "body"> {
  body?: unknown;
  token?: string | null;
}

function buildQuery(params: Record<string, string | number | boolean | undefined | null>): string {
  const sp = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (value !== undefined && value !== null && value !== "") {
      sp.set(key, String(value));
    }
  }
  const qs = sp.toString();
  return qs ? `?${qs}` : "";
}

async function parseError(res: Response): Promise<ApiError> {
  const contentType = res.headers.get("content-type") ?? "";
  if (contentType.includes("application/json")) {
    try {
      const data = (await res.json()) as {
        error?: string;
        code?: string;
        details?: unknown;
        issues?: Array<{ path?: Array<string | number>; message?: string }>;
      };
      const issueSummary =
        data.issues && data.issues.length > 0
          ? `: ${data.issues.map((i) => `${(i.path ?? []).join(".")} ${i.message ?? ""}`).join("; ")}`
          : "";
      return new ApiError(
        `${data.error ?? `Request failed (${res.status})`}${issueSummary}`,
        res.status,
        data.code,
        data.details ?? data.issues,
      );
    } catch {
      // fall through
    }
  }
  try {
    const text = await res.text();
    return new ApiError(text || `Request failed (${res.status})`, res.status);
  } catch {
    return new ApiError(`Request failed (${res.status})`, res.status);
  }
}

export async function apiFetch<T>(path: string, options: RequestOptions = {}): Promise<T> {
  const { body, token, headers: rawHeaders, ...rest } = options;
  const headers = new Headers(rawHeaders);
  if (token) {
    headers.set("Authorization", `Bearer ${token}`);
  }
  const hasJsonBody = body !== undefined && !(body instanceof FormData) && !(body instanceof Blob);
  if (hasJsonBody && !headers.has("Content-Type")) {
    headers.set("Content-Type", "application/json");
  }

  const res = await fetch(path, {
    credentials: "include",
    ...rest,
    headers,
    body: hasJsonBody ? JSON.stringify(body) : (body as BodyInit | undefined),
  });

  if (!res.ok) {
    throw await parseError(res);
  }

  if (res.status === 204) {
    return undefined as T;
  }

  return (await res.json()) as T;
}

export async function downloadFile(
  path: string,
  filename: string,
  token?: string | null,
): Promise<void> {
  const headers = new Headers();
  if (token) {
    headers.set("Authorization", `Bearer ${token}`);
  }
  const res = await fetch(path, { credentials: "include", headers });
  if (!res.ok) {
    throw await parseError(res);
  }
  const blob = await res.blob();
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}

export function createApiClient(token?: string | null) {
  const req = <T,>(path: string, options: RequestOptions = {}) =>
    apiFetch<T>(path, { ...options, token: options.token ?? token });

  return {
    public: {
      venue: () => req<{ venue: PublicVenueInfo }>("/api/v1/public/venue"),
      leaderboards: () => req<{ leaderboards: LeaderboardRecord[] }>("/api/v1/public/leaderboards"),
      leaderboard: (slug: string, query?: Record<string, string | number | boolean | undefined | null>) =>
        req<PublicLeaderboardResponse>(
          `/api/v1/public/leaderboards/${encodeURIComponent(slug)}${buildQuery(query ?? {})}`,
        ),
      driver: (publicId: string) =>
        req<{ driver: PublicDriverProfile }>(
          `/api/v1/public/drivers/${encodeURIComponent(publicId)}`,
        ),
      form: (slug: string) =>
        req<{ form: PublicSignupForm }>(`/api/v1/public/forms/${encodeURIComponent(slug)}`),
      submitForm: (
        slug: string,
        body: {
          displayName: string;
          handle?: string;
          email?: string | null;
          phone?: string | null;
          passportId?: string | null;
          organizationSlug?: string;
          waiverAccepted: true;
          waiverVersion: string;
          answers: Record<string, unknown>;
          sponsorOptIn: boolean;
        },
      ) =>
        req<PublicFormSubmitResponse>(`/api/v1/public/forms/${encodeURIComponent(slug)}/submit`, {
          method: "POST",
          body,
        }),
      groups: () => req<{ groups: PublicGroupSummary[] }>("/api/v1/public/groups"),
    },
    auth: {
      status: () => req<AuthStatusResponse>("/api/v1/auth/status"),
      setup: (body: { username: string; password: string }) =>
        req<{ user: SafeAdminUser }>("/api/v1/auth/setup", { method: "POST", body }),
      login: (body: { username: string; password: string }) =>
        req<{ user: SafeAdminUser }>("/api/v1/auth/login", { method: "POST", body }),
      logout: () => req<{ ok: boolean }>("/api/v1/auth/logout", { method: "POST" }),
    },
    pairings: {
      list: (kind?: "kiosk" | "tv") =>
        req<{ pairings: DevicePairing[] }>(`/api/v1/pairings${buildQuery({ kind })}`),
      create: (body: { kind: "kiosk" | "tv"; label: string; expiresInMinutes?: number }) =>
        req<{ pairing: DevicePairing; pairingCode: string }>("/api/v1/pairings", {
          method: "POST",
          body,
        }),
      claim: (code: string) =>
        req<{ pairing: DevicePairing; token: string }>("/api/v1/pairings/claim", {
          method: "POST",
          body: { code },
        }),
      revoke: (id: string) =>
        req<{ pairing: DevicePairing }>(`/api/v1/pairings/${encodeURIComponent(id)}`, {
          method: "DELETE",
        }),
    },
    apiKeys: {
      list: () => req<{ apiKeys: ApiKeyItem[] }>("/api/v1/api-keys"),
      create: (body: { label: string; scope: "read" | "write" | "mcp" }) =>
        req<{ apiKey: ApiKeyItem; key: string }>("/api/v1/api-keys", { method: "POST", body }),
      revoke: (id: string) =>
        req<{ apiKey: ApiKeyItem }>(`/api/v1/api-keys/${encodeURIComponent(id)}`, {
          method: "DELETE",
        }),
    },
    rigs: {
      list: (zone?: string) => req<{ rigs: AdminRig[] }>(`/api/v1/rigs${buildQuery({ zone })}`),
      get: (id: string) => req<{ rig: AdminRig }>(`/api/v1/rigs/${encodeURIComponent(id)}`),
      policy: (id: string) =>
        req<RigPolicyResponse>(`/api/v1/rigs/${encodeURIComponent(id)}/policy`),
      create: (body: { id?: string; name: string; zone?: string; sortOrder?: number; launcherPolicyOverride?: RigLauncherPolicy | null }) =>
        req<{ rig: AdminRig; rigToken: string }>("/api/v1/rigs", { method: "POST", body }),
      startClock: (id: string) =>
        req<{ rig: AdminRig }>(`/api/v1/rigs/${encodeURIComponent(id)}/start-clock`, { method: "POST" }),
      extend: (id: string, addSeconds: number) =>
        req<{ rig: AdminRig }>(`/api/v1/rigs/${encodeURIComponent(id)}/extend`, {
          method: "POST",
          body: { addSeconds },
        }),
      pause: (id: string, reason?: string) =>
        req<{ rig: AdminRig }>(`/api/v1/rigs/${encodeURIComponent(id)}/pause`, {
          method: "POST",
          body: reason ? { reason } : {},
        }),
      resume: (id: string) =>
        req<{ rig: AdminRig }>(`/api/v1/rigs/${encodeURIComponent(id)}/resume`, { method: "POST" }),
      end: (id: string, reason = "ended", showScoreCard = true) =>
        req<{ rig: AdminRig; session: SessionRecord | null }>(
          `/api/v1/rigs/${encodeURIComponent(id)}/end`,
          { method: "POST", body: { reason, showScoreCard } },
        ),
      check: (id: string) =>
        req<{ ok: boolean; requestId: string; sent: boolean }>(
          `/api/v1/rigs/${encodeURIComponent(id)}/check`,
          { method: "POST" },
        ),
      walkupLaunch: (
        id: string,
        body: {
          presetId?: string;
          mode?: SessionMode;
          sim?: SimId;
          trackSlug?: string;
          carSlug?: string;
          durationMinutes?: number;
          driverId?: string | null;
        },
      ) =>
        req<{ session: SessionRecord; rig: AdminRig }>(
          `/api/v1/rigs/${encodeURIComponent(id)}/walkup-launch`,
          { method: "POST", body },
        ),
      message: (id: string, text: string, level: "info" | "warning" | "alert" = "info") =>
        req<{ ok: boolean; sent: boolean }>(`/api/v1/rigs/${encodeURIComponent(id)}/message`, {
          method: "POST",
          body: { text, level },
        }),
    },
    presets: {
      list: (sim?: SimId) => req<{ presets: LaunchPreset[] }>(`/api/v1/presets${buildQuery({ sim })}`),
    },
    sessions: {
      list: (params?: { status?: string; type?: string; sim?: string; zone?: string }) =>
        req<{ sessions: SessionRecord[] }>(`/api/v1/sessions${buildQuery(params ?? {})}`),
      startClock: (id: string) =>
        req<{ rigs: AdminRig[] }>(`/api/v1/sessions/${encodeURIComponent(id)}/start-clock`, {
          method: "POST",
        }),
      end: (id: string, reason = "ended") =>
        req<{ session: SessionRecord | null; endedRigIds: string[] }>(
          `/api/v1/sessions/${encodeURIComponent(id)}/end`,
          { method: "POST", body: { reason } },
        ),
    },
    simulator: {
      status: () => req<SimulatorStatus>("/api/v1/simulator"),
      start: (body?: { rigCount?: number; sim?: SimId; trackSlug?: string; carSlug?: string; mode?: "race_group" | "hotlap" | "traffic" }) =>
        req<SimulatorStatus>("/api/v1/simulator/start", { method: "POST", body: body ?? {} }),
      stop: () => req<SimulatorStatus>("/api/v1/simulator/stop", { method: "POST" }),
    },
    openTrack: {
      list: (status?: string) =>
        req<{ events: OpenTrackEvent[] }>(`/api/v1/open-track${buildQuery({ status })}`),
      get: (id: string) =>
        req<{ event: OpenTrackEvent; guests: OpenTrackGuest[] }>(
          `/api/v1/open-track/${encodeURIComponent(id)}`,
        ),
      create: (body: {
        name: string;
        mode: "laps" | "traffic";
        sim: SimId;
        trackSlug: string;
        carSlug: string;
        rigIds: string[];
        minutesPerGuest: number;
        setupGapSeconds?: number;
        autoAdvance?: boolean;
        lives?: number | null;
        status?: "draft" | "active";
      }) => req<{ event: OpenTrackEvent }>("/api/v1/open-track", { method: "POST", body }),
      addGuest: (id: string, guestName: string) =>
        req<{ guest: OpenTrackGuest }>(`/api/v1/open-track/${encodeURIComponent(id)}/guests`, {
          method: "POST",
          body: { guestName },
        }),
      importGuests: (id: string, csv: string) =>
        req<{ guests: OpenTrackGuest[]; importedCount: number }>(
          `/api/v1/open-track/${encodeURIComponent(id)}/guests/import`,
          { method: "POST", body: { csv } },
        ),
      assignNext: (id: string, rigId: string) =>
        req<{ completed: OpenTrackGuest | null; assigned: OpenTrackGuest | null }>(
          `/api/v1/open-track/${encodeURIComponent(id)}/assign-next`,
          { method: "POST", body: { rigId } },
        ),
      startGuest: (id: string, guestId: string, rigId?: string) =>
        req<unknown>(
          `/api/v1/open-track/${encodeURIComponent(id)}/guests/${encodeURIComponent(guestId)}/start`,
          { method: "POST", body: rigId ? { rigId } : {} },
        ),
      moveRig: (id: string, guestId: string, targetRigId: string) =>
        req<unknown>(
          `/api/v1/open-track/${encodeURIComponent(id)}/guests/${encodeURIComponent(guestId)}/move-rig`,
          { method: "POST", body: { targetRigId } },
        ),
      sendAgain: (id: string, guestId: string) =>
        req<{ guest: OpenTrackGuest }>(
          `/api/v1/open-track/${encodeURIComponent(id)}/guests/${encodeURIComponent(guestId)}/send-again`,
          { method: "POST" },
        ),
      addTime: (id: string, rigId: string, addSeconds: number) =>
        req<unknown>(
          `/api/v1/open-track/${encodeURIComponent(id)}/rigs/${encodeURIComponent(rigId)}/add-time`,
          { method: "POST", body: { addSeconds } },
        ),
      pauseRig: (id: string, rigId: string) =>
        req<unknown>(
          `/api/v1/open-track/${encodeURIComponent(id)}/rigs/${encodeURIComponent(rigId)}/pause`,
          { method: "POST" },
        ),
      resumeRig: (id: string, rigId: string) =>
        req<unknown>(
          `/api/v1/open-track/${encodeURIComponent(id)}/rigs/${encodeURIComponent(rigId)}/resume`,
          { method: "POST" },
        ),
    },
    groups: {
      list: () => req<{ groups: SessionRecord[] }>("/api/v1/groups"),
      create: (body: {
        title?: string | null;
        mode: "race_group" | "traffic";
        sim: SimId;
        trackSlug: string;
        carSlug: string;
        durationMinutes: number;
        rigIds: string[];
        serverMode?: "external" | "local";
        serverHost?: string;
        password?: string;
      }) =>
        req<{ session: SessionRecord; rigs: AdminRig[]; serverBundle?: ExternalBundleResult }>(
          "/api/v1/groups",
          { method: "POST", body },
        ),
      remoteJoin: (
        id: string,
        body: { enabled: boolean; remoteSeats?: number; serverHost?: string; httpPort?: number; password?: string },
      ) =>
        req<{ session: SessionRecord }>(
          `/api/v1/groups/${encodeURIComponent(id)}/remote-join`,
          { method: "POST", body },
        ),
      bundle: (id: string, body?: { serverHost?: string; httpPort?: number; udpPort?: number; password?: string }) =>
        req<ExternalBundleResult>(`/api/v1/groups/${encodeURIComponent(id)}/bundle`, {
          method: "POST",
          body: body ?? {},
        }),
      join: (id: string, body: { rigId: string; driverId?: string | null; carSlug?: string }) =>
        req<{ session: SessionRecord; rig: AdminRig }>(
          `/api/v1/groups/${encodeURIComponent(id)}/join`,
          { method: "POST", body },
        ),
    },
    challenges: {
      list: (status?: "draft" | "active" | "closed") =>
        req<{ challenges: ChallengeRecord[] }>(`/api/v1/challenges${buildQuery({ status })}`),
      create: (body: {
        title: string;
        sim: SimId;
        trackSlug: string;
        carSlug: string;
        carClass?: string | null;
        startsAt: string;
        endsAt: string;
        accessScope?: "venue" | "remote" | "both";
        prizesText?: string | null;
      }) => req<{ challenge: ChallengeRecord }>("/api/v1/challenges", { method: "POST", body }),
      update: (id: string, body: { status?: "draft" | "active" | "closed" }) =>
        req<{ challenge: ChallengeRecord }>(`/api/v1/challenges/${encodeURIComponent(id)}`, {
          method: "PATCH",
          body,
        }),
      delete: (id: string) =>
        req<{ ok: boolean }>(`/api/v1/challenges/${encodeURIComponent(id)}`, { method: "DELETE" }),
      sendRigs: (id: string, rigIds: string[], durationMinutes = 15) =>
        req<{ challenge: ChallengeRecord; session: SessionRecord; rigs: AdminRig[] }>(
          `/api/v1/challenges/${encodeURIComponent(id)}/send-rigs`,
          { method: "POST", body: { rigIds, durationMinutes } },
        ),
    },
    leagues: {
      list: () => req<{ leagues: LeagueRecord[] }>("/api/v1/leagues"),
      get: (id: string) =>
        req<{
          league: LeagueRecord;
          entries: LeagueEntryRecord[];
          rounds: LeagueRoundRecord[];
          standings: LeagueStandingRow[];
        }>(`/api/v1/leagues/${encodeURIComponent(id)}`),
      create: (body: { name: string; sim: SimId; format: LeagueFormat; points?: number[] }) =>
        req<{ league: LeagueRecord }>("/api/v1/leagues", { method: "POST", body }),
      addEntry: (id: string, body: { driverId: string; carSlug?: string | null; checkedIn?: boolean }) =>
        req<{ entry: LeagueEntryRecord }>(`/api/v1/leagues/${encodeURIComponent(id)}/entries`, {
          method: "POST",
          body,
        }),
      updateEntry: (id: string, entryId: string, body: { checkedIn?: boolean; heatNumber?: number | null }) =>
        req<{ entry: LeagueEntryRecord }>(
          `/api/v1/leagues/${encodeURIComponent(id)}/entries/${encodeURIComponent(entryId)}`,
          { method: "PATCH", body },
        ),
      splitHeats: (id: string, availableRigCount?: number) =>
        req<{ heats: unknown }>(`/api/v1/leagues/${encodeURIComponent(id)}/split-heats`, {
          method: "POST",
          body: availableRigCount ? { availableRigCount } : {},
        }),
      createRound: (id: string, body: { roundNumber: number; name: string; trackSlug: string; carSlug?: string | null }) =>
        req<{ round: LeagueRoundRecord }>(`/api/v1/leagues/${encodeURIComponent(id)}/rounds`, {
          method: "POST",
          body,
        }),
      advanceRound: (id: string, roundId: string) =>
        req<{ round: LeagueRoundRecord }>(
          `/api/v1/leagues/${encodeURIComponent(id)}/rounds/${encodeURIComponent(roundId)}/advance`,
          { method: "POST" },
        ),
      recordResult: (
        id: string,
        roundId: string,
        body: {
          driverId: string;
          position: number;
          bestLapMs?: number | null;
          penaltySeconds?: number;
          disqualified?: boolean;
        },
      ) =>
        req<unknown>(
          `/api/v1/leagues/${encodeURIComponent(id)}/rounds/${encodeURIComponent(roundId)}/results`,
          { method: "POST", body },
        ),
      updateResultPenalty: (
        id: string,
        roundId: string,
        driverId: string,
        body: { penaltySeconds?: number; disqualified?: boolean },
      ) =>
        req<unknown>(
          `/api/v1/leagues/${encodeURIComponent(id)}/rounds/${encodeURIComponent(roundId)}/results/${encodeURIComponent(driverId)}`,
          { method: "PATCH", body },
        ),
    },
    laps: {
      list: (params?: {
        sim?: string;
        trackSlug?: string;
        carSlug?: string;
        isValid?: string;
        limit?: number;
        offset?: number;
      }) =>
        req<{ laps: LapRecord[]; total: number; limit?: number; offset?: number }>(
          `/api/v1/laps${buildQuery(params ?? {})}`,
        ),
      update: (
        id: string,
        body: {
          driverId?: string | null;
          trackSlug?: string;
          carSlug?: string;
          isValid?: boolean;
          invalidReason?: string | null;
        },
      ) => req<{ lap: LapRecord }>(`/api/v1/laps/${encodeURIComponent(id)}`, { method: "PATCH", body }),
      bulk: (body: {
        ids: string[];
        action: "invalidate" | "restore" | "update";
        invalidReason?: string | null;
        driverId?: string | null;
      }) =>
        req<{ laps: LapRecord[]; updatedCount: number }>("/api/v1/laps/bulk", {
          method: "POST",
          body,
        }),
      exportCsv: (params?: { sim?: string; trackSlug?: string; carSlug?: string; isValid?: string }) =>
        downloadFile(`/api/v1/laps/export.csv${buildQuery(params ?? {})}`, "openpit-laps.csv", token),
    },
    leaderboards: {
      list: () => req<{ leaderboards: LeaderboardRecord[] }>("/api/v1/leaderboards"),
      create: (body: {
        slug: string;
        title: string;
        mode: "laps" | "traffic";
        orientation: LeaderboardOrientation;
        theme?: Record<string, unknown>;
        filters?: LeaderboardFilters;
        includeGlobalTimes?: boolean;
        maxRows?: number;
        sponsorLogos?: string[];
      }) => req<{ leaderboard: LeaderboardRecord }>("/api/v1/leaderboards", { method: "POST", body }),
      update: (
        id: string,
        body: Partial<{
          slug: string;
          title: string;
          mode: "laps" | "traffic";
          orientation: LeaderboardOrientation;
          theme: Record<string, unknown>;
          filters: LeaderboardFilters;
          includeGlobalTimes: boolean;
          maxRows: number;
          sponsorLogos: string[];
        }>,
      ) =>
        req<{ leaderboard: LeaderboardRecord }>(`/api/v1/leaderboards/${encodeURIComponent(id)}`, {
          method: "PATCH",
          body,
        }),
      delete: (id: string) =>
        req<{ ok: boolean }>(`/api/v1/leaderboards/${encodeURIComponent(id)}`, { method: "DELETE" }),
    },
    drivers: {
      list: (params?: { search?: string; organizationId?: string; isEventGuest?: boolean }) =>
        req<{ drivers: DriverRecord[]; total: number }>(
          `/api/v1/drivers${buildQuery(params ?? {})}`,
        ),
      create: (body: {
        displayName: string;
        handle?: string;
        email?: string | null;
        phone?: string | null;
        organizationId?: string | null;
        tags?: string[];
      }) => req<{ driver: DriverRecord }>("/api/v1/drivers", { method: "POST", body }),
      delete: (id: string) =>
        req<{ ok: boolean }>(`/api/v1/drivers/${encodeURIComponent(id)}`, { method: "DELETE" }),
    },
    organizations: {
      list: () => req<{ organizations: OrganizationRecord[] }>("/api/v1/organizations"),
      create: (body: { name: string; slug?: string; color?: string | null }) =>
        req<{ organization: OrganizationRecord }>("/api/v1/organizations", {
          method: "POST",
          body,
        }),
    },
    forms: {
      list: () => req<{ forms: SignupFormRecord[] }>("/api/v1/forms"),
      create: (body: {
        slug: string;
        title: string;
        intro?: string | null;
        waiverText: string;
        waiverVersion: string;
        sponsorName?: string | null;
        defaultTags?: string[];
        active?: boolean;
      }) => req<{ form: SignupFormRecord }>("/api/v1/forms", { method: "POST", body }),
      toggleActive: (id: string, active: boolean) =>
        req<{ form: SignupFormRecord }>(`/api/v1/forms/${encodeURIComponent(id)}`, {
          method: "PATCH",
          body: { active },
        }),
      exportSponsorsCsv: (formId?: string) =>
        downloadFile(
          formId
            ? `/api/v1/forms/${encodeURIComponent(formId)}/sponsors.csv`
            : "/api/v1/forms/sponsors.csv",
          formId ? `sponsor-opt-ins-${formId}.csv` : "sponsor-opt-ins.csv",
          token,
        ),
    },
    settings: {
      get: () => req<{ settings: VenueSettings }>("/api/v1/venue/settings"),
      update: (body: Partial<VenueSettings>) =>
        req<{ settings: VenueSettings }>("/api/v1/venue/settings", { method: "PATCH", body }),
      downloadBackup: () => downloadFile("/api/v1/venue/backup", "openpit-venue-backup.sqlite", token),
    },
    webhooks: {
      list: () => req<{ webhooks: WebhookItem[] }>("/api/v1/webhooks"),
      create: (body: { label: string; url: string; events?: string[]; enabled?: boolean }) =>
        req<{ webhook: WebhookItem }>("/api/v1/webhooks", { method: "POST", body }),
      delete: (id: string) =>
        req<{ ok: boolean }>(`/api/v1/webhooks/${encodeURIComponent(id)}`, { method: "DELETE" }),
      test: (id: string) =>
        req<{ delivery: unknown }>(`/api/v1/webhooks/${encodeURIComponent(id)}/test`, {
          method: "POST",
        }),
    },
    discord: {
      list: () => req<{ integrations: DiscordItem[] }>("/api/v1/discord"),
      create: (body: { label: string; webhookUrl: string; events?: string[]; enabled?: boolean }) =>
        req<{ integration: DiscordItem }>("/api/v1/discord", { method: "POST", body }),
      delete: (id: string) =>
        req<{ ok: boolean }>(`/api/v1/discord/${encodeURIComponent(id)}`, { method: "DELETE" }),
      test: (id: string) =>
        req<{ delivery: unknown }>(`/api/v1/discord/${encodeURIComponent(id)}/test`, {
          method: "POST",
        }),
    },
    federation: {
      peers: () => req<{ peers: FederationPeer[] }>("/api/v1/federation/peers"),
      createPeer: (body: {
        hubName: string;
        hubUrl: string;
        venueSlug: string;
        sharedSecret: string;
        publishLaps?: boolean;
        pullGlobal?: boolean;
      }) => req<{ peer: FederationPeer }>("/api/v1/federation/peers", { method: "POST", body }),
      deletePeer: (id: string) =>
        req<{ ok: boolean }>(`/api/v1/federation/peers/${encodeURIComponent(id)}`, {
          method: "DELETE",
        }),
      outbox: () => req<{ outbox: OutboxItem[]; total: number }>("/api/v1/federation/outbox"),
      sync: (peerId?: string) =>
        req<{ attempted: number; delivered: number; failed: number }>("/api/v1/federation/sync", {
          method: "POST",
          body: peerId ? { peerId } : {},
        }),
      pull: (peerId: string, filters?: { sim?: SimId; trackSlug?: string; carSlug?: string }) =>
        req<Record<string, unknown>>("/api/v1/federation/pull", {
          method: "POST",
          body: { peerId, ...(filters ?? {}) },
        }),
    },
    ai: {
      approvals: (status?: string) =>
        req<{ approvals: AiApprovalItem[] }>(`/api/v1/ai/approvals${buildQuery({ status })}`),
      approve: (id: string) =>
        req<{ approval: AiApprovalItem }>(`/api/v1/ai/approvals/${encodeURIComponent(id)}/approve`, {
          method: "POST",
        }),
      reject: (id: string, reason?: string) =>
        req<{ approval: AiApprovalItem }>(`/api/v1/ai/approvals/${encodeURIComponent(id)}/reject`, {
          method: "POST",
          body: reason ? { reason } : {},
        }),
      auditLogs: (limit = 100) =>
        req<{ logs: AiAuditLogItem[] }>(`/api/v1/ai/audit-logs${buildQuery({ limit })}`),
    },
  };
}

export const api = createApiClient();
