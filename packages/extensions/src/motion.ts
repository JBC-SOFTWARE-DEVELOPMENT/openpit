/**
 * Copyright (c) 2026 JBC Software Development LLC & OpenPit Contributors
 * SPDX-License-Identifier: MIT
 */
import type { TelemetryFrame } from "@openpit/protocol";

export type MotionProvider = "next_level_racing" | "dbox";

export type MotionState = "disconnected" | "parked" | "active";

export interface MotionCue {
  /** Normalized longitudinal cue in [-1, 1] (negative = braking dive, positive = accel squat). */
  pitch: number;
  /** Normalized lateral cue in [-1, 1] (negative = left load, positive = right load). */
  roll: number;
  /** Normalized vertical cue in [-1, 1]. */
  heave: number;
  /** Normalized traction-loss / yaw cue in [-1, 1]. */
  yaw: number;
}

export interface MotionStatus {
  provider: MotionProvider;
  rigId: string;
  dof: 3 | 4;
  state: MotionState;
  connected: boolean;
  parked: boolean;
  intensity: number;
  framesApplied: number;
  lastCue: MotionCue | null;
}

export interface MotionTelemetryResult {
  applied: boolean;
  reason?: "disconnected" | "parked";
  state: MotionState;
  cue: MotionCue | null;
}

export interface MotionController {
  connect(): Promise<MotionStatus>;
  disconnect(): Promise<MotionStatus>;
  park(): Promise<MotionStatus>;
  resume(): Promise<MotionStatus>;
  applyTelemetry(frame: TelemetryFrame): Promise<MotionTelemetryResult>;
  getStatus(): MotionStatus;
}

export interface MotionStubOptions {
  rigId: string;
  intensity?: number;
}

const ZERO_CUE: MotionCue = Object.freeze({
  pitch: 0,
  roll: 0,
  heave: 0,
  yaw: 0,
});

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function assertNonEmpty(value: string, label: string): string {
  const trimmed = value.trim();
  if (!trimmed) {
    throw new Error(`${label} must be a non-empty string`);
  }
  return trimmed;
}

function assertFiniteTelemetry(frame: TelemetryFrame): void {
  const numericFields: Array<[string, number]> = [
    ["speedKmh", frame.speedKmh],
    ["rpm", frame.rpm],
    ["throttle", frame.throttle],
    ["brake", frame.brake],
    ["steer", frame.steer],
  ];
  for (const [name, value] of numericFields) {
    if (!Number.isFinite(value)) {
      throw new RangeError(`Telemetry field "${name}" must be finite`);
    }
  }
}

function cloneCue(cue: MotionCue | null): MotionCue | null {
  return cue ? { ...cue } : null;
}

abstract class BaseMotionControllerStub implements MotionController {
  protected readonly provider: MotionProvider;
  protected readonly rigId: string;
  protected readonly dof: 3 | 4;
  protected readonly intensity: number;
  protected state: MotionState = "disconnected";
  protected framesApplied = 0;
  protected lastCue: MotionCue | null = null;

  protected constructor(provider: MotionProvider, dof: 3 | 4, options: MotionStubOptions) {
    this.provider = provider;
    this.dof = dof;
    this.rigId = assertNonEmpty(options.rigId, "rigId");
    const rawIntensity = options.intensity ?? 1;
    if (!Number.isFinite(rawIntensity)) {
      throw new RangeError("intensity must be finite");
    }
    this.intensity = clamp(rawIntensity, 0, 1);
  }

  protected abstract computeCue(frame: TelemetryFrame): MotionCue;

  async connect(): Promise<MotionStatus> {
    // Safety-first: connecting always lands in "parked" until explicitly resumed.
    if (this.state === "disconnected") {
      this.state = "parked";
      this.lastCue = { ...ZERO_CUE };
    }
    return this.getStatus();
  }

  async disconnect(): Promise<MotionStatus> {
    this.state = "disconnected";
    this.lastCue = null;
    return this.getStatus();
  }

  async park(): Promise<MotionStatus> {
    if (this.state === "disconnected") {
      throw new Error(`Cannot park ${this.provider} controller before connect()`);
    }
    this.state = "parked";
    this.lastCue = { ...ZERO_CUE };
    return this.getStatus();
  }

  async resume(): Promise<MotionStatus> {
    if (this.state === "disconnected") {
      throw new Error(`Cannot resume ${this.provider} controller before connect()`);
    }
    this.state = "active";
    return this.getStatus();
  }

  async applyTelemetry(frame: TelemetryFrame): Promise<MotionTelemetryResult> {
    assertFiniteTelemetry(frame);
    if (this.state === "disconnected") {
      return { applied: false, reason: "disconnected", state: this.state, cue: null };
    }
    if (this.state === "parked") {
      return { applied: false, reason: "parked", state: this.state, cue: cloneCue(this.lastCue) };
    }

    const raw = this.computeCue(frame);
    const cue: MotionCue = {
      pitch: clamp(raw.pitch * this.intensity, -1, 1),
      roll: clamp(raw.roll * this.intensity, -1, 1),
      heave: clamp(raw.heave * this.intensity, -1, 1),
      yaw: clamp(raw.yaw * this.intensity, -1, 1),
    };
    this.lastCue = cue;
    this.framesApplied += 1;
    return { applied: true, state: this.state, cue: { ...cue } };
  }

  getStatus(): MotionStatus {
    return {
      provider: this.provider,
      rigId: this.rigId,
      dof: this.dof,
      state: this.state,
      connected: this.state !== "disconnected",
      parked: this.state !== "active",
      intensity: this.intensity,
      framesApplied: this.framesApplied,
      lastCue: cloneCue(this.lastCue),
    };
  }
}

/**
 * Phase 2 stub for Next Level Racing motion platforms (3DOF + traction loss, no hardware I/O).
 */
export class NextLevelRacingStub extends BaseMotionControllerStub {
  constructor(options: MotionStubOptions) {
    super("next_level_racing", 3, options);
  }

  protected computeCue(frame: TelemetryFrame): MotionCue {
    const speedFactor = clamp(frame.speedKmh / 250, 0, 1);
    const throttle = clamp(frame.throttle, 0, 1);
    const brake = clamp(frame.brake, 0, 1);
    const steer = clamp(frame.steer, -1, 1);
    return {
      pitch: throttle * 0.65 - brake * 0.85,
      roll: steer * (0.35 + 0.5 * speedFactor),
      heave: clamp((frame.rpm / 10_000) * 0.15 * speedFactor, -1, 1),
      yaw: steer * speedFactor * 0.6,
    };
  }
}

/**
 * Phase 2 stub for D-BOX haptic/4DOF actuator systems (no hardware I/O).
 */
export class DBoxStub extends BaseMotionControllerStub {
  constructor(options: MotionStubOptions) {
    super("dbox", 4, options);
  }

  protected computeCue(frame: TelemetryFrame): MotionCue {
    const speedFactor = clamp(frame.speedKmh / 300, 0, 1);
    const throttle = clamp(frame.throttle, 0, 1);
    const brake = clamp(frame.brake, 0, 1);
    const steer = clamp(frame.steer, -1, 1);
    const rpmCue = clamp(frame.rpm / 12_000, 0, 1);
    return {
      pitch: throttle * 0.55 - brake * 0.9,
      roll: steer * (0.4 + 0.55 * speedFactor),
      heave: rpmCue * 0.25 + (frame.inPit ? 0 : 0.1 * speedFactor),
      yaw: steer * speedFactor * 0.4,
    };
  }
}
