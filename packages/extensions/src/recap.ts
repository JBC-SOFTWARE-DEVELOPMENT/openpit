/**
 * Copyright (c) 2026 JBC Software Development LLC & OpenPit Contributors
 * SPDX-License-Identifier: MIT
 */
import { randomUUID } from "node:crypto";

export type RecapAspectRatio = "16:9" | "9:16" | "1:1";

export type RecapJobStatus = "queued" | "rendering" | "completed" | "failed" | "cancelled";

export interface RecapSponsorMetadata {
  name: string;
  logoUrl?: string;
  ctaUrl?: string;
  tagline?: string;
}

export interface EnqueueRecapJobInput {
  sessionId: string;
  rigIds: string[];
  /** Public non-PII driver identifiers only. */
  driverPublicIds?: string[];
  windowStartMs: number;
  windowEndMs: number;
  aspectRatio: RecapAspectRatio;
  title?: string;
  sponsor?: RecapSponsorMetadata;
}

export interface RecapJob {
  id: string;
  sessionId: string;
  rigIds: string[];
  driverPublicIds: string[];
  windowStartMs: number;
  windowEndMs: number;
  durationMs: number;
  aspectRatio: RecapAspectRatio;
  title: string | null;
  sponsor: RecapSponsorMetadata | null;
  status: RecapJobStatus;
  progressPct: number;
  outputUri: string | null;
  errorMessage: string | null;
  cancelReason: string | null;
  createdAtMs: number;
  updatedAtMs: number;
}

export interface RecapJobFilter {
  sessionId?: string;
  status?: RecapJobStatus;
}

export interface AdvanceRecapJobDetails {
  progressPct?: number;
  outputUri?: string;
  errorMessage?: string;
}

export interface RecapRenderer {
  enqueueJob(input: EnqueueRecapJobInput): RecapJob;
  getJob(jobId: string): RecapJob | null;
  listJobs(filter?: RecapJobFilter): RecapJob[];
  cancelJob(jobId: string, reason?: string): RecapJob;
}

export interface FfmpegRecapQueueOptions {
  maxWindowMs?: number;
  now?: () => number;
}

const VALID_ASPECT_RATIOS = new Set<RecapAspectRatio>(["16:9", "9:16", "1:1"]);
const DEFAULT_MAX_WINDOW_MS = 600_000;

const ALLOWED_TRANSITIONS: Record<RecapJobStatus, ReadonlySet<RecapJobStatus>> = {
  queued: new Set<RecapJobStatus>(["rendering", "failed", "cancelled"]),
  rendering: new Set<RecapJobStatus>(["rendering", "completed", "failed", "cancelled"]),
  completed: new Set<RecapJobStatus>(),
  failed: new Set<RecapJobStatus>(),
  cancelled: new Set<RecapJobStatus>(),
};

function validateHttpUrl(raw: string, field: string): string {
  const trimmed = raw.trim();
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new Error(`Invalid sponsor ${field} URL: "${raw}"`);
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    throw new Error(`Sponsor ${field} URL must use http or https protocol`);
  }
  return parsed.toString();
}

function normalizeSponsor(raw?: RecapSponsorMetadata): RecapSponsorMetadata | null {
  if (!raw) return null;
  const name = raw.name.trim();
  if (!name) {
    throw new Error("Sponsor name must be non-empty");
  }
  return {
    name,
    ...(raw.logoUrl !== undefined ? { logoUrl: validateHttpUrl(raw.logoUrl, "logoUrl") } : {}),
    ...(raw.ctaUrl !== undefined ? { ctaUrl: validateHttpUrl(raw.ctaUrl, "ctaUrl") } : {}),
    ...(raw.tagline !== undefined ? { tagline: raw.tagline.trim() } : {}),
  };
}

function cloneJob(job: RecapJob): RecapJob {
  return {
    ...job,
    rigIds: [...job.rigIds],
    driverPublicIds: [...job.driverPublicIds],
    sponsor: job.sponsor ? { ...job.sponsor } : null,
  };
}

/**
 * Phase 2 stub for FFmpeg-based highlight recap rendering.
 * Validates highlight windows, sponsor metadata, and job state transitions without spawning FFmpeg.
 */
export class FfmpegRecapQueueStub implements RecapRenderer {
  private readonly jobs = new Map<string, RecapJob>();
  private readonly maxWindowMs: number;
  private readonly now: () => number;

  constructor(options: FfmpegRecapQueueOptions = {}) {
    const maxWindowMs = options.maxWindowMs ?? DEFAULT_MAX_WINDOW_MS;
    if (!Number.isFinite(maxWindowMs) || maxWindowMs <= 0) {
      throw new RangeError("maxWindowMs must be a positive finite number");
    }
    this.maxWindowMs = maxWindowMs;
    this.now = options.now ?? Date.now;
  }

  enqueueJob(input: EnqueueRecapJobInput): RecapJob {
    const sessionId = input.sessionId.trim();
    if (!sessionId) {
      throw new Error("sessionId must be a non-empty string");
    }
    const rigIds = input.rigIds.map((r) => r.trim()).filter(Boolean);
    if (rigIds.length === 0) {
      throw new Error("At least one rigId is required");
    }
    if (!VALID_ASPECT_RATIOS.has(input.aspectRatio)) {
      throw new Error(`Unsupported aspectRatio: "${String(input.aspectRatio)}"`);
    }
    if (
      !Number.isFinite(input.windowStartMs) ||
      !Number.isFinite(input.windowEndMs) ||
      input.windowStartMs < 0 ||
      input.windowEndMs <= input.windowStartMs
    ) {
      throw new RangeError("Highlight window must satisfy 0 <= windowStartMs < windowEndMs");
    }

    const durationMs = input.windowEndMs - input.windowStartMs;
    if (durationMs > this.maxWindowMs) {
      throw new RangeError(
        `Highlight window duration (${durationMs}ms) exceeds maxWindowMs (${this.maxWindowMs}ms)`,
      );
    }

    const sponsor = normalizeSponsor(input.sponsor);
    const nowMs = this.now();
    const job: RecapJob = {
      id: `recap_${randomUUID()}`,
      sessionId,
      rigIds,
      driverPublicIds: (input.driverPublicIds ?? []).map((id) => id.trim()).filter(Boolean),
      windowStartMs: input.windowStartMs,
      windowEndMs: input.windowEndMs,
      durationMs,
      aspectRatio: input.aspectRatio,
      title: input.title?.trim() || null,
      sponsor,
      status: "queued",
      progressPct: 0,
      outputUri: null,
      errorMessage: null,
      cancelReason: null,
      createdAtMs: nowMs,
      updatedAtMs: nowMs,
    };

    this.jobs.set(job.id, job);
    return cloneJob(job);
  }

  getJob(jobId: string): RecapJob | null {
    const job = this.jobs.get(jobId);
    return job ? cloneJob(job) : null;
  }

  listJobs(filter: RecapJobFilter = {}): RecapJob[] {
    const results: RecapJob[] = [];
    for (const job of this.jobs.values()) {
      if (filter.sessionId && job.sessionId !== filter.sessionId) continue;
      if (filter.status && job.status !== filter.status) continue;
      results.push(cloneJob(job));
    }
    return results;
  }

  advanceJob(
    jobId: string,
    nextStatus: Exclude<RecapJobStatus, "queued" | "cancelled">,
    details: AdvanceRecapJobDetails = {},
  ): RecapJob {
    const job = this.jobs.get(jobId);
    if (!job) {
      throw new Error(`Recap job not found: "${jobId}"`);
    }
    if (!ALLOWED_TRANSITIONS[job.status].has(nextStatus)) {
      throw new Error(`Invalid recap job transition: ${job.status} -> ${nextStatus}`);
    }

    if (details.progressPct !== undefined && !Number.isFinite(details.progressPct)) {
      throw new RangeError("progressPct must be finite");
    }

    job.status = nextStatus;
    job.updatedAtMs = this.now();
    if (details.progressPct !== undefined) {
      job.progressPct = Math.min(100, Math.max(0, details.progressPct));
    }
    if (nextStatus === "completed") {
      job.progressPct = 100;
      job.outputUri = details.outputUri?.trim() || null;
      job.errorMessage = null;
    } else if (nextStatus === "failed") {
      job.errorMessage = details.errorMessage?.trim() || "Render failed";
    }

    return cloneJob(job);
  }

  cancelJob(jobId: string, reason?: string): RecapJob {
    const job = this.jobs.get(jobId);
    if (!job) {
      throw new Error(`Recap job not found: "${jobId}"`);
    }
    if (!ALLOWED_TRANSITIONS[job.status].has("cancelled")) {
      throw new Error(`Invalid recap job transition: ${job.status} -> cancelled`);
    }

    job.status = "cancelled";
    job.cancelReason = reason?.trim() || null;
    job.updatedAtMs = this.now();
    return cloneJob(job);
  }
}
