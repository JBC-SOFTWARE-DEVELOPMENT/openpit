/**
 * Copyright (c) 2026 JBC Software Development LLC & OpenPit Contributors
 * SPDX-License-Identifier: MIT
 */
import { spawn } from "node:child_process";
import { existsSync, lstatSync, mkdirSync, realpathSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { join, resolve, sep } from "node:path";
import {
  FfmpegRecapQueueStub,
  type EnqueueRecapJobInput,
  type RecapAspectRatio,
  type RecapJob,
  type RecapJobFilter,
} from "@openpit/extensions";
import { AppError } from "../errors.js";

const RECAP_JOB_ID_RE = /^recap_[0-9a-f-]{8,64}$/i;

const ASPECT_DIMENSIONS: Record<RecapAspectRatio, { width: number; height: number }> = {
  "16:9": { width: 1920, height: 1080 },
  "9:16": { width: 1080, height: 1920 },
  "1:1": { width: 1080, height: 1080 },
};

export interface BuildFfmpegRecapArgsInput {
  aspectRatio: RecapAspectRatio;
  durationMs: number;
  windowStartMs?: number;
  inputPath?: string;
  outputPath: string;
  title?: string | null;
  sponsorName?: string | null;
}

export interface RecapRenderInvocation {
  job: RecapJob;
  ffmpegBin: string;
  args: string[];
  outputPath: string;
  signal: AbortSignal;
}

export type RecapFfmpegRunner = (invocation: RecapRenderInvocation) => Promise<void>;

export interface RecapServiceOptions {
  outputDir?: string;
  inputDir?: string;
  ffmpegBin?: string;
  autoRender?: boolean;
  maxWindowMs?: number;
  now?: () => number;
  runFfmpeg?: RecapFfmpegRunner;
}

export interface EnqueueVenueRecapInput extends EnqueueRecapJobInput {
  /** Optional relative filename under inputDir (no traversal, no symlinks). */
  inputClip?: string;
}

function formatSeconds(ms: number): string {
  return (Math.max(0, ms) / 1000).toFixed(3);
}

/**
 * Pure deterministic FFmpeg argv builder (never invokes a shell).
 */
export function buildFfmpegRecapArgs(input: BuildFfmpegRecapArgsInput): string[] {
  const dims = ASPECT_DIMENSIONS[input.aspectRatio];
  const durationSec = formatSeconds(input.durationMs);
  const args: string[] = ["-y", "-hide_banner", "-loglevel", "error"];

  if (input.inputPath) {
    const startMs = input.windowStartMs ?? 0;
    if (startMs > 0) {
      args.push("-ss", formatSeconds(startMs));
    }
    args.push("-i", input.inputPath, "-t", durationSec);
    const vf = `scale=${dims.width}:${dims.height}:force_original_aspect_ratio=decrease,pad=${dims.width}:${dims.height}:(ow-iw)/2:(oh-ih)/2:color=#0a0c10,format=yuv420p`;
    args.push("-vf", vf);
  } else {
    args.push(
      "-f",
      "lavfi",
      "-i",
      `color=c=#0a0c10:s=${dims.width}x${dims.height}:r=30:d=${durationSec}`,
    );
  }

  args.push(
    "-c:v",
    "libx264",
    "-preset",
    "veryfast",
    "-pix_fmt",
    "yuv420p",
    "-movflags",
    "+faststart",
  );

  if (input.title?.trim()) {
    args.push("-metadata", `title=${input.title.trim()}`);
  }
  if (input.sponsorName?.trim()) {
    args.push("-metadata", `comment=OpenPit Recap - ${input.sponsorName.trim()}`);
  }

  args.push(input.outputPath);
  return args;
}

function defaultRunFfmpeg(invocation: RecapRenderInvocation): Promise<void> {
  return new Promise<void>((resolveRun, rejectRun) => {
    const child = spawn(invocation.ffmpegBin, invocation.args, {
      shell: false,
      stdio: ["ignore", "ignore", "pipe"],
    });

    let stderr = "";
    child.stderr?.on("data", (chunk: Buffer) => {
      if (stderr.length < 4096) {
        stderr += chunk.toString("utf8");
      }
    });

    const onAbort = () => {
      child.kill("SIGTERM");
    };
    if (invocation.signal.aborted) {
      onAbort();
    } else {
      invocation.signal.addEventListener("abort", onAbort, { once: true });
    }

    child.once("error", (err) => {
      invocation.signal.removeEventListener("abort", onAbort);
      rejectRun(err);
    });
    child.once("close", (code, sig) => {
      invocation.signal.removeEventListener("abort", onAbort);
      if (invocation.signal.aborted) {
        rejectRun(new Error("Render cancelled"));
        return;
      }
      if (code === 0) {
        resolveRun();
      } else {
        rejectRun(
          new Error(
            `ffmpeg exited with code ${String(code ?? sig)}${stderr.trim() ? `: ${stderr.trim()}` : ""}`,
          ),
        );
      }
    });
  });
}

function resolveConfinedInputClip(inputDir: string | undefined, rawClip: string): string {
  if (!inputDir || !existsSync(inputDir) || !lstatSync(inputDir).isDirectory()) {
    throw new AppError("RECAP_INPUT_DISABLED", "Recap input clip directory is not configured", 503);
  }
  const norm = rawClip.trim().replace(/\\/g, "/");
  if (!norm || norm.startsWith("/") || norm.includes("\0")) {
    throw new AppError("INVALID_INPUT_CLIP", `Invalid inputClip: "${rawClip}"`, 400);
  }
  const segments = norm.split("/");
  for (const seg of segments) {
    if (!seg || seg === "." || seg === ".." || seg.startsWith(".")) {
      throw new AppError("INVALID_INPUT_CLIP", `Invalid inputClip: "${rawClip}"`, 400);
    }
  }
  const rootReal = realpathSync(resolve(inputDir));
  const candidate = resolve(rootReal, ...segments);
  if (!candidate.startsWith(`${rootReal}${sep}`)) {
    throw new AppError("INVALID_INPUT_CLIP", "inputClip escapes recap input directory", 400);
  }
  if (!existsSync(candidate)) {
    throw new AppError("INPUT_CLIP_NOT_FOUND", "Input clip not found", 404);
  }
  const stat = lstatSync(candidate);
  if (stat.isSymbolicLink() || !stat.isFile()) {
    throw new AppError("INPUT_CLIP_FORBIDDEN", "Symlinks and non-regular files are not allowed", 403);
  }
  const realFile = realpathSync(candidate);
  if (!realFile.startsWith(`${rootReal}${sep}`)) {
    throw new AppError("INPUT_CLIP_FORBIDDEN", "Input clip escapes recap input directory", 403);
  }
  return realFile;
}

/**
 * Venue-server FFmpeg recap renderer backed by @openpit/extensions FfmpegRecapQueueStub.
 */
export class RecapService {
  private readonly queue: FfmpegRecapQueueStub;
  private readonly outputDir: string | undefined;
  private readonly inputDir: string | undefined;
  private readonly ffmpegBin: string;
  private readonly autoRender: boolean;
  private readonly runFfmpeg: RecapFfmpegRunner;
  private readonly activeControllers = new Map<string, AbortController>();
  private readonly activeTasks = new Set<Promise<void>>();

  constructor(options: RecapServiceOptions = {}) {
    this.queue = new FfmpegRecapQueueStub({
      maxWindowMs: options.maxWindowMs,
      now: options.now,
    });
    const out = options.outputDir?.trim();
    const inp = options.inputDir?.trim();
    this.outputDir = out ? resolve(out) : undefined;
    this.inputDir = inp ? resolve(inp) : undefined;
    this.ffmpegBin = options.ffmpegBin?.trim() || "ffmpeg";
    this.autoRender = options.autoRender ?? true;
    this.runFfmpeg = options.runFfmpeg ?? defaultRunFfmpeg;
  }

  isEnabled(): boolean {
    return this.outputDir !== undefined;
  }

  enqueue(input: EnqueueVenueRecapInput): RecapJob {
    if (!this.outputDir) {
      throw new AppError("RECAP_DISABLED", "Recap output directory is not configured", 503);
    }
    const resolvedInput =
      input.inputClip !== undefined && input.inputClip.trim().length > 0
        ? resolveConfinedInputClip(this.inputDir, input.inputClip)
        : undefined;

    let job: RecapJob;
    try {
      job = this.queue.enqueueJob({
        sessionId: input.sessionId,
        rigIds: input.rigIds,
        driverPublicIds: input.driverPublicIds,
        windowStartMs: input.windowStartMs,
        windowEndMs: input.windowEndMs,
        aspectRatio: input.aspectRatio,
        title: input.title,
        sponsor: input.sponsor,
      });
    } catch (err) {
      throw new AppError(
        "INVALID_RECAP_JOB",
        err instanceof Error ? err.message : "Invalid recap job request",
        400,
      );
    }

    if (this.autoRender) {
      this.startRender(job.id, resolvedInput);
    }
    return this.queue.getJob(job.id) ?? job;
  }

  private startRender(jobId: string, inputPath?: string): void {
    if (!this.outputDir) return;
    mkdirSync(this.outputDir, { recursive: true });
    const outputPath = join(this.outputDir, `${jobId}.mp4`);
    const controller = new AbortController();
    this.activeControllers.set(jobId, controller);

    const task = (async () => {
      try {
        const renderingJob = this.queue.advanceJob(jobId, "rendering", { progressPct: 10 });
        const args = buildFfmpegRecapArgs({
          aspectRatio: renderingJob.aspectRatio,
          durationMs: renderingJob.durationMs,
          windowStartMs: renderingJob.windowStartMs,
          inputPath,
          outputPath,
          title: renderingJob.title,
          sponsorName: renderingJob.sponsor?.name,
        });
        await this.runFfmpeg({
          job: renderingJob,
          ffmpegBin: this.ffmpegBin,
          args,
          outputPath,
          signal: controller.signal,
        });
        const current = this.queue.getJob(jobId);
        if (current && current.status === "rendering") {
          this.queue.advanceJob(jobId, "completed", {
            progressPct: 100,
            outputUri: `/api/v1/recaps/${jobId}/download`,
          });
        }
      } catch (err) {
        const current = this.queue.getJob(jobId);
        if (current && (current.status === "queued" || current.status === "rendering")) {
          this.queue.advanceJob(jobId, "failed", {
            errorMessage: err instanceof Error ? err.message : "Recap render failed",
          });
        }
      } finally {
        this.activeControllers.delete(jobId);
      }
    })();

    this.activeTasks.add(task);
    void task.finally(() => {
      this.activeTasks.delete(task);
    });
  }

  getJob(jobId: string): RecapJob | null {
    return this.queue.getJob(jobId);
  }

  listJobs(filter?: RecapJobFilter): RecapJob[] {
    return this.queue.listJobs(filter);
  }

  cancelJob(jobId: string, reason?: string): RecapJob {
    const existing = this.queue.getJob(jobId);
    if (!existing) {
      throw new AppError("RECAP_NOT_FOUND", `Recap job not found: ${jobId}`, 404);
    }
    const ctrl = this.activeControllers.get(jobId);
    if (ctrl) {
      ctrl.abort();
    }
    try {
      return this.queue.cancelJob(jobId, reason);
    } catch (err) {
      throw new AppError(
        "RECAP_CANCEL_CONFLICT",
        err instanceof Error ? err.message : "Unable to cancel recap job",
        409,
      );
    }
  }

  async readRenderedVideo(jobId: string): Promise<Buffer> {
    if (!this.outputDir) {
      throw new AppError("RECAP_DISABLED", "Recap output directory is not configured", 503);
    }
    if (!RECAP_JOB_ID_RE.test(jobId)) {
      throw new AppError("INVALID_RECAP_ID", "Invalid recap job id", 400);
    }
    const job = this.queue.getJob(jobId);
    if (!job) {
      throw new AppError("RECAP_NOT_FOUND", `Recap job not found: ${jobId}`, 404);
    }
    if (job.status !== "completed") {
      throw new AppError("RECAP_NOT_READY", `Recap job is not completed (status=${job.status})`, 409);
    }
    const filePath = join(this.outputDir, `${jobId}.mp4`);
    if (!existsSync(filePath)) {
      throw new AppError("RECAP_FILE_MISSING", "Rendered recap video file is missing", 404);
    }
    return readFile(filePath);
  }

  async waitForIdle(): Promise<void> {
    while (this.activeTasks.size > 0) {
      await Promise.allSettled([...this.activeTasks]);
    }
  }

  dispose(): void {
    for (const ctrl of this.activeControllers.values()) {
      ctrl.abort();
    }
    this.activeControllers.clear();
  }
}
