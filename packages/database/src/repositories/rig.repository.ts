/**
 * Copyright (c) 2026 JBC Software Development LLC & OpenPit Contributors
 * SPDX-License-Identifier: MIT
 */
import type { DatabaseSync } from "node:sqlite";
import type {
  RigCheckResult,
  RigCheckStatus,
  RigLauncherPolicy,
  RigStatus,
  SessionMode,
  SimId,
  TrafficConfig,
} from "@openpit/protocol";
import {
  asRow,
  asRows,
  boolToInt,
  intToBool,
  newId,
  nowIso,
  parseJson,
  type SqlRow,
} from "../helpers.js";

export interface RigRecord {
  id: string;
  name: string;
  zone: string;
  tokenHash: string | null;
  status: RigStatus;
  activeSim: SimId | null;
  activeSessionId: string | null;
  activeDriverId: string | null;
  activePresetId: string | null;
  launcherPolicyOverride: RigLauncherPolicy | null;
  clockStartedAt: string | null;
  clockEndsAt: string | null;
  clockWaitingSince: string | null;
  pausedAt: string | null;
  remainingMsOnPause: number | null;
  rigCheckStatus: RigCheckStatus | null;
  rigCheck: RigCheckResult | null;
  lastSeenAt: string | null;
  sortOrder: number;
  createdAt: string;
}

export interface CreateRigInput {
  id?: string;
  name: string;
  zone?: string;
  tokenHash?: string | null;
  status?: RigStatus;
  launcherPolicyOverride?: RigLauncherPolicy | null;
  sortOrder?: number;
  createdAt?: string;
}

export interface UpdateRigInput {
  name?: string;
  zone?: string;
  tokenHash?: string | null;
  status?: RigStatus;
  activeSim?: SimId | null;
  activeSessionId?: string | null;
  activeDriverId?: string | null;
  activePresetId?: string | null;
  launcherPolicyOverride?: RigLauncherPolicy | null;
  clockStartedAt?: string | null;
  clockEndsAt?: string | null;
  clockWaitingSince?: string | null;
  pausedAt?: string | null;
  remainingMsOnPause?: number | null;
  rigCheckStatus?: RigCheckStatus | null;
  rigCheck?: RigCheckResult | null;
  lastSeenAt?: string | null;
  sortOrder?: number;
}

export interface LaunchPresetRecord {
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

export interface CreateLaunchPresetInput {
  id?: string;
  name: string;
  sim: SimId;
  mode: SessionMode;
  trackSlug: string;
  carSlug: string;
  durationMinutes: number;
  aiCount?: number;
  aiStrength?: number | null;
  weather?: string | null;
  timeOfDay?: string | null;
  assists?: Record<string, unknown>;
  trafficConfig?: TrafficConfig | null;
  startClockWhenReady?: boolean;
  sortOrder?: number;
  createdAt?: string;
}

export interface UpdateLaunchPresetInput {
  name?: string;
  sim?: SimId;
  mode?: SessionMode;
  trackSlug?: string;
  carSlug?: string;
  durationMinutes?: number;
  aiCount?: number;
  aiStrength?: number | null;
  weather?: string | null;
  timeOfDay?: string | null;
  assists?: Record<string, unknown>;
  trafficConfig?: TrafficConfig | null;
  startClockWhenReady?: boolean;
  sortOrder?: number;
}

function mapRig(row: SqlRow): RigRecord {
  return {
    id: String(row.id),
    name: String(row.name),
    zone: String(row.zone),
    tokenHash: (row.token_hash as string | null) ?? null,
    status: row.status as RigStatus,
    activeSim: (row.active_sim as SimId | null) ?? null,
    activeSessionId: (row.active_session_id as string | null) ?? null,
    activeDriverId: (row.active_driver_id as string | null) ?? null,
    activePresetId: (row.active_preset_id as string | null) ?? null,
    launcherPolicyOverride: (row.launcher_policy_override as RigLauncherPolicy | null) ?? null,
    clockStartedAt: (row.clock_started_at as string | null) ?? null,
    clockEndsAt: (row.clock_ends_at as string | null) ?? null,
    clockWaitingSince: (row.clock_waiting_since as string | null) ?? null,
    pausedAt: (row.paused_at as string | null) ?? null,
    remainingMsOnPause:
      row.remaining_ms_on_pause === null || row.remaining_ms_on_pause === undefined
        ? null
        : Number(row.remaining_ms_on_pause),
    rigCheckStatus: (row.rig_check_status as RigCheckStatus | null) ?? null,
    rigCheck: parseJson<RigCheckResult | null>(row.rig_check_json as string | null, null),
    lastSeenAt: (row.last_seen_at as string | null) ?? null,
    sortOrder: Number(row.sort_order),
    createdAt: String(row.created_at),
  };
}

function mapPreset(row: SqlRow): LaunchPresetRecord {
  return {
    id: String(row.id),
    name: String(row.name),
    sim: row.sim as SimId,
    mode: row.mode as SessionMode,
    trackSlug: String(row.track_slug),
    carSlug: String(row.car_slug),
    durationMinutes: Number(row.duration_minutes),
    aiCount: Number(row.ai_count),
    aiStrength:
      row.ai_strength === null || row.ai_strength === undefined
        ? null
        : Number(row.ai_strength),
    weather: (row.weather as string | null) ?? null,
    timeOfDay: (row.time_of_day as string | null) ?? null,
    assists: parseJson<Record<string, unknown>>(row.assists_json as string | null, {}),
    trafficConfig: parseJson<TrafficConfig | null>(
      row.traffic_config_json as string | null,
      null,
    ),
    startClockWhenReady: intToBool(row.start_clock_when_ready),
    sortOrder: Number(row.sort_order),
    createdAt: String(row.created_at),
  };
}

export class RigRepository {
  constructor(private readonly db: DatabaseSync) {}

  createRig(input: CreateRigInput): RigRecord {
    const id = input.id ?? newId();
    const createdAt = input.createdAt ?? nowIso();
    this.db
      .prepare(
        `INSERT INTO rigs (
          id, name, zone, token_hash, status, launcher_policy_override, sort_order, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        id,
        input.name,
        input.zone ?? "main",
        input.tokenHash ?? null,
        input.status ?? "offline",
        input.launcherPolicyOverride ?? null,
        input.sortOrder ?? 0,
        createdAt,
      );
    return this.getRigById(id)!;
  }

  getRigById(id: string): RigRecord | null {
    const row = asRow(this.db.prepare("SELECT * FROM rigs WHERE id = ?").get(id));
    return row ? mapRig(row) : null;
  }

  getRigByTokenHash(tokenHash: string): RigRecord | null {
    const row = asRow(this.db.prepare("SELECT * FROM rigs WHERE token_hash = ?").get(tokenHash));
    return row ? mapRig(row) : null;
  }

  listRigs(zone?: string): RigRecord[] {
    if (zone) {
      return asRows(
        this.db
          .prepare("SELECT * FROM rigs WHERE zone = ? ORDER BY sort_order ASC, name ASC")
          .all(zone),
      ).map(mapRig);
    }
    return asRows(
      this.db.prepare("SELECT * FROM rigs ORDER BY zone ASC, sort_order ASC, name ASC").all(),
    ).map(mapRig);
  }

  updateRig(id: string, patch: UpdateRigInput): RigRecord | null {
    const current = this.getRigById(id);
    if (!current) return null;

    this.db
      .prepare(
        `UPDATE rigs SET
          name = ?,
          zone = ?,
          token_hash = ?,
          status = ?,
          active_sim = ?,
          active_session_id = ?,
          active_driver_id = ?,
          active_preset_id = ?,
          launcher_policy_override = ?,
          clock_started_at = ?,
          clock_ends_at = ?,
          clock_waiting_since = ?,
          paused_at = ?,
          remaining_ms_on_pause = ?,
          rig_check_status = ?,
          rig_check_json = ?,
          last_seen_at = ?,
          sort_order = ?
        WHERE id = ?`,
      )
      .run(
        patch.name ?? current.name,
        patch.zone ?? current.zone,
        patch.tokenHash !== undefined ? patch.tokenHash : current.tokenHash,
        patch.status ?? current.status,
        patch.activeSim !== undefined ? patch.activeSim : current.activeSim,
        patch.activeSessionId !== undefined ? patch.activeSessionId : current.activeSessionId,
        patch.activeDriverId !== undefined ? patch.activeDriverId : current.activeDriverId,
        patch.activePresetId !== undefined ? patch.activePresetId : current.activePresetId,
        patch.launcherPolicyOverride !== undefined
          ? patch.launcherPolicyOverride
          : current.launcherPolicyOverride,
        patch.clockStartedAt !== undefined ? patch.clockStartedAt : current.clockStartedAt,
        patch.clockEndsAt !== undefined ? patch.clockEndsAt : current.clockEndsAt,
        patch.clockWaitingSince !== undefined
          ? patch.clockWaitingSince
          : current.clockWaitingSince,
        patch.pausedAt !== undefined ? patch.pausedAt : current.pausedAt,
        patch.remainingMsOnPause !== undefined
          ? patch.remainingMsOnPause
          : current.remainingMsOnPause,
        patch.rigCheckStatus !== undefined ? patch.rigCheckStatus : current.rigCheckStatus,
        patch.rigCheck !== undefined
          ? patch.rigCheck
            ? JSON.stringify(patch.rigCheck)
            : null
          : current.rigCheck
            ? JSON.stringify(current.rigCheck)
            : null,
        patch.lastSeenAt !== undefined ? patch.lastSeenAt : current.lastSeenAt,
        patch.sortOrder ?? current.sortOrder,
        id,
      );
    return this.getRigById(id);
  }

  deleteRig(id: string): boolean {
    return this.db.prepare("DELETE FROM rigs WHERE id = ?").run(id).changes > 0;
  }

  createLaunchPreset(input: CreateLaunchPresetInput): LaunchPresetRecord {
    const id = input.id ?? newId();
    const createdAt = input.createdAt ?? nowIso();
    this.db
      .prepare(
        `INSERT INTO launch_presets (
          id, name, sim, mode, track_slug, car_slug, duration_minutes, ai_count, ai_strength,
          weather, time_of_day, assists_json, traffic_config_json, start_clock_when_ready,
          sort_order, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        id,
        input.name,
        input.sim,
        input.mode,
        input.trackSlug,
        input.carSlug,
        input.durationMinutes,
        input.aiCount ?? 0,
        input.aiStrength ?? null,
        input.weather ?? null,
        input.timeOfDay ?? null,
        JSON.stringify(input.assists ?? {}),
        input.trafficConfig ? JSON.stringify(input.trafficConfig) : null,
        boolToInt(input.startClockWhenReady ?? true),
        input.sortOrder ?? 0,
        createdAt,
      );
    return this.getLaunchPresetById(id)!;
  }

  getLaunchPresetById(id: string): LaunchPresetRecord | null {
    const row = asRow(this.db.prepare("SELECT * FROM launch_presets WHERE id = ?").get(id));
    return row ? mapPreset(row) : null;
  }

  listLaunchPresets(sim?: SimId): LaunchPresetRecord[] {
    if (sim) {
      return asRows(
        this.db
          .prepare("SELECT * FROM launch_presets WHERE sim = ? ORDER BY sort_order ASC, name ASC")
          .all(sim),
      ).map(mapPreset);
    }
    return asRows(
      this.db.prepare("SELECT * FROM launch_presets ORDER BY sort_order ASC, name ASC").all(),
    ).map(mapPreset);
  }

  updateLaunchPreset(id: string, patch: UpdateLaunchPresetInput): LaunchPresetRecord | null {
    const current = this.getLaunchPresetById(id);
    if (!current) return null;

    this.db
      .prepare(
        `UPDATE launch_presets SET
          name = ?,
          sim = ?,
          mode = ?,
          track_slug = ?,
          car_slug = ?,
          duration_minutes = ?,
          ai_count = ?,
          ai_strength = ?,
          weather = ?,
          time_of_day = ?,
          assists_json = ?,
          traffic_config_json = ?,
          start_clock_when_ready = ?,
          sort_order = ?
        WHERE id = ?`,
      )
      .run(
        patch.name ?? current.name,
        patch.sim ?? current.sim,
        patch.mode ?? current.mode,
        patch.trackSlug ?? current.trackSlug,
        patch.carSlug ?? current.carSlug,
        patch.durationMinutes ?? current.durationMinutes,
        patch.aiCount ?? current.aiCount,
        patch.aiStrength !== undefined ? patch.aiStrength : current.aiStrength,
        patch.weather !== undefined ? patch.weather : current.weather,
        patch.timeOfDay !== undefined ? patch.timeOfDay : current.timeOfDay,
        JSON.stringify(patch.assists ?? current.assists),
        patch.trafficConfig !== undefined
          ? patch.trafficConfig
            ? JSON.stringify(patch.trafficConfig)
            : null
          : current.trafficConfig
            ? JSON.stringify(current.trafficConfig)
            : null,
        boolToInt(patch.startClockWhenReady ?? current.startClockWhenReady),
        patch.sortOrder ?? current.sortOrder,
        id,
      );
    return this.getLaunchPresetById(id);
  }

  deleteLaunchPreset(id: string): boolean {
    return this.db.prepare("DELETE FROM launch_presets WHERE id = ?").run(id).changes > 0;
  }
}
