/**
 * Copyright (c) 2026 JBC Software Development LLC & OpenPit Contributors
 * SPDX-License-Identifier: MIT
 */
import type { TelemetryFrame } from "@openpit/protocol";

export type CameraMode =
  | "onboard"
  | "tv_track"
  | "chase"
  | "overhead"
  | "pit_lane"
  | "bumper";

export type DirectorFocusReason =
  | "manual"
  | "lead"
  | "battle"
  | "incident"
  | "scheduled_cycle";

export interface CameraPreset {
  id: string;
  label: string;
  mode: CameraMode;
  targetRigId?: string;
  dwellSeconds?: number;
}

export interface DirectorState {
  activePresetId: string | null;
  activeRigId: string | null;
  focusReason: DirectorFocusReason;
  battlePair: [string, string] | null;
  autoCycleEnabled: boolean;
  cycleIntervalMs: number;
  lastSwitchAtMs: number;
  registeredPresets: CameraPreset[];
}

export interface BroadcastDirector {
  registerCameraPreset(preset: CameraPreset): CameraPreset;
  selectActiveCamera(presetId: string): DirectorState;
  switchTargetRig(rigId: string, reason?: DirectorFocusReason): DirectorState;
  getDirectorState(): DirectorState;
}

export interface AutoDirectorOptions {
  cycleIntervalMs?: number;
  battleGapThreshold?: number;
  autoCycleEnabled?: boolean;
  now?: () => number;
}

function circularSplineGap(a: number, b: number): number {
  const diff = Math.abs(a - b);
  return Math.min(diff, 1 - diff);
}

function isAhead(a: TelemetryFrame, b: TelemetryFrame): boolean {
  if (a.lapNumber !== b.lapNumber) {
    return a.lapNumber > b.lapNumber;
  }
  return a.normalizedSplinePos >= b.normalizedSplinePos;
}

/**
 * Phase 2 stub for automated TV/broadcast direction.
 * Cycles registered camera presets on schedule and focuses active battles or the race leader.
 */
export class AutoDirectorStub implements BroadcastDirector {
  private readonly presets = new Map<string, CameraPreset>();
  private readonly presetOrder: string[] = [];
  private readonly cycleIntervalMs: number;
  private readonly battleGapThreshold: number;
  private readonly now: () => number;

  private autoCycleEnabled: boolean;
  private activePresetId: string | null = null;
  private activeRigId: string | null = null;
  private focusReason: DirectorFocusReason = "manual";
  private battlePair: [string, string] | null = null;
  private lastSwitchAtMs: number;

  constructor(options: AutoDirectorOptions = {}) {
    const cycleIntervalMs = options.cycleIntervalMs ?? 12_000;
    if (!Number.isFinite(cycleIntervalMs) || cycleIntervalMs <= 0) {
      throw new RangeError("cycleIntervalMs must be a positive finite number");
    }
    const battleGapThreshold = options.battleGapThreshold ?? 0.025;
    if (!Number.isFinite(battleGapThreshold) || battleGapThreshold <= 0 || battleGapThreshold >= 0.5) {
      throw new RangeError("battleGapThreshold must be between 0 and 0.5");
    }

    this.cycleIntervalMs = cycleIntervalMs;
    this.battleGapThreshold = battleGapThreshold;
    this.autoCycleEnabled = options.autoCycleEnabled ?? true;
    this.now = options.now ?? Date.now;
    this.lastSwitchAtMs = this.now();
  }

  registerCameraPreset(preset: CameraPreset): CameraPreset {
    const id = preset.id.trim();
    const label = preset.label.trim();
    if (!id || !label) {
      throw new Error("Camera preset id and label must be non-empty");
    }
    if (preset.dwellSeconds !== undefined && (!Number.isFinite(preset.dwellSeconds) || preset.dwellSeconds <= 0)) {
      throw new RangeError("Camera preset dwellSeconds must be a positive finite number");
    }

    const stored: CameraPreset = {
      ...preset,
      id,
      label,
    };
    if (!this.presets.has(id)) {
      this.presetOrder.push(id);
    }
    this.presets.set(id, stored);

    if (this.activePresetId === null) {
      this.activePresetId = id;
      this.lastSwitchAtMs = this.now();
    }
    return { ...stored };
  }

  selectActiveCamera(presetId: string): DirectorState {
    const preset = this.presets.get(presetId.trim());
    if (!preset) {
      throw new Error(`Unknown camera preset: "${presetId}"`);
    }
    this.activePresetId = preset.id;
    this.focusReason = "manual";
    this.lastSwitchAtMs = this.now();
    if (preset.targetRigId) {
      this.activeRigId = preset.targetRigId;
    }
    return this.getDirectorState();
  }

  switchTargetRig(rigId: string, reason: DirectorFocusReason = "manual"): DirectorState {
    const trimmed = rigId.trim();
    if (!trimmed) {
      throw new Error("rigId must be a non-empty string");
    }
    this.activeRigId = trimmed;
    this.focusReason = reason;
    if (reason !== "battle") {
      this.battlePair = null;
    }
    this.lastSwitchAtMs = this.now();
    return this.getDirectorState();
  }

  setAutoCycle(enabled: boolean): DirectorState {
    this.autoCycleEnabled = enabled;
    return this.getDirectorState();
  }

  tick(nowMs: number, telemetry: readonly TelemetryFrame[] = []): DirectorState {
    if (!Number.isFinite(nowMs)) {
      throw new RangeError("nowMs must be finite");
    }

    if (this.autoCycleEnabled && this.presetOrder.length > 1) {
      const currentPreset = this.activePresetId ? this.presets.get(this.activePresetId) : undefined;
      const dwellMs =
        currentPreset?.dwellSeconds !== undefined
          ? currentPreset.dwellSeconds * 1_000
          : this.cycleIntervalMs;

      if (nowMs - this.lastSwitchAtMs >= dwellMs) {
        const currentIdx = this.activePresetId ? this.presetOrder.indexOf(this.activePresetId) : -1;
        const nextIdx = (currentIdx + 1) % this.presetOrder.length;
        this.activePresetId = this.presetOrder[nextIdx]!;
        this.lastSwitchAtMs = nowMs;
        this.focusReason = "scheduled_cycle";
      }
    }

    if (telemetry.length > 0) {
      const onTrack = telemetry.filter((frame) => !frame.inPit);
      const pool = onTrack.length > 0 ? onTrack : telemetry;
      const closestBattle = this.findClosestBattle(pool);

      if (closestBattle) {
        this.activeRigId = closestBattle[0];
        this.battlePair = closestBattle;
        this.focusReason = "battle";
      } else {
        const leader = this.findLeader(pool);
        this.activeRigId = leader.rigId;
        this.battlePair = null;
        this.focusReason = "lead";
      }
    }

    return this.getDirectorState();
  }

  getDirectorState(): DirectorState {
    return {
      activePresetId: this.activePresetId,
      activeRigId: this.activeRigId,
      focusReason: this.focusReason,
      battlePair: this.battlePair ? [this.battlePair[0], this.battlePair[1]] : null,
      autoCycleEnabled: this.autoCycleEnabled,
      cycleIntervalMs: this.cycleIntervalMs,
      lastSwitchAtMs: this.lastSwitchAtMs,
      registeredPresets: this.presetOrder.map((id) => ({ ...this.presets.get(id)! })),
    };
  }

  private findClosestBattle(frames: readonly TelemetryFrame[]): [string, string] | null {
    let bestGap = Number.POSITIVE_INFINITY;
    let bestPair: [string, string] | null = null;

    for (let i = 0; i < frames.length; i += 1) {
      for (let j = i + 1; j < frames.length; j += 1) {
        const a = frames[i]!;
        const b = frames[j]!;
        if (a.rigId === b.rigId) continue;
        const gap = circularSplineGap(a.normalizedSplinePos, b.normalizedSplinePos);
        if (gap <= this.battleGapThreshold && gap < bestGap) {
          bestGap = gap;
          bestPair = isAhead(a, b) ? [a.rigId, b.rigId] : [b.rigId, a.rigId];
        }
      }
    }
    return bestPair;
  }

  private findLeader(frames: readonly TelemetryFrame[]): TelemetryFrame {
    let leader = frames[0]!;
    for (let i = 1; i < frames.length; i += 1) {
      const candidate = frames[i]!;
      if (isAhead(candidate, leader)) {
        leader = candidate;
      }
    }
    return leader;
  }
}
