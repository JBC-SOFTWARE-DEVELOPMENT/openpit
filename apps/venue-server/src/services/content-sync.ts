/**
 * Copyright (c) 2026 JBC Software Development LLC & OpenPit Contributors
 * SPDX-License-Identifier: MIT
 */
import { createHash } from "node:crypto";
import { createReadStream, existsSync, lstatSync, realpathSync } from "node:fs";
import { open, readdir } from "node:fs/promises";
import { join, resolve, sep } from "node:path";
import {
  LocalContentSyncStub,
  type ContentAssetInput,
  type ContentCategory,
  type ContentManifest,
  type ContentManifestDiff,
  type DeltaSyncPlan,
} from "@openpit/extensions";
import { AppError } from "../errors.js";

export const CONTENT_CATEGORIES: readonly ContentCategory[] = ["car", "track", "csp", "app"];
export const MAX_CHUNK_BYTES = 8 * 1024 * 1024; // 8 MiB per HTTP chunk request
export const DEFAULT_CHUNK_BYTES = 1024 * 1024; // 1 MiB

const CATEGORY_SET = new Set<string>(CONTENT_CATEGORIES);

interface CachedDigest {
  sizeBytes: number;
  mtimeMs: number;
  sha256: string;
}

export interface ContentSyncServiceOptions {
  contentDir?: string;
}

export interface ReadContentChunkParams {
  category: ContentCategory;
  path: string;
  offset: number;
  length: number;
}

export interface ReadContentChunkResult {
  data: Buffer;
  sha256: string;
  totalSizeBytes: number;
}

export interface ContentSyncPlanResult {
  manifestHash: string;
  diff: ContentManifestDiff;
  plan: DeltaSyncPlan;
}

function isContentCategory(value: string): value is ContentCategory {
  return CATEGORY_SET.has(value);
}

function normalizeRelativePath(raw: string): string {
  const normalized = raw.trim().replace(/\\/g, "/");
  if (!normalized || normalized.startsWith("/") || normalized.includes("\0")) {
    throw new AppError("INVALID_CONTENT_PATH", `Invalid content path: "${raw}"`, 400);
  }
  const segments = normalized.split("/");
  for (const seg of segments) {
    if (!seg || seg === "." || seg === "..") {
      throw new AppError("INVALID_CONTENT_PATH", `Invalid content path: "${raw}"`, 400);
    }
  }
  return segments.join("/");
}

async function hashFileSha256(absPath: string): Promise<string> {
  return new Promise<string>((resolveHash, rejectHash) => {
    const hash = createHash("sha256");
    const stream = createReadStream(absPath);
    stream.on("data", (chunk) => hash.update(chunk));
    stream.on("error", rejectHash);
    stream.on("end", () => resolveHash(hash.digest("hex")));
  });
}

function isIgnoredEntryName(name: string): boolean {
  return name.startsWith(".") || name.endsWith(".openpit.tmp");
}

/**
 * Local LAN content sync service.
 * Scans `<contentDir>/{car,track,csp,app}`, computes deterministic SHA-256 manifests,
 * plans chunked delta syncs, and serves verified byte ranges without allowing symlink or path escapes.
 */
export class ContentSyncService {
  private readonly contentDir: string | undefined;
  private readonly syncer = new LocalContentSyncStub();
  private readonly digestCache = new Map<string, CachedDigest>();

  constructor(options: ContentSyncServiceOptions = {}) {
    const trimmed = options.contentDir?.trim();
    this.contentDir = trimmed ? resolve(trimmed) : undefined;
  }

  isEnabled(): boolean {
    if (!this.contentDir) return false;
    try {
      return existsSync(this.contentDir) && lstatSync(this.contentDir).isDirectory();
    } catch {
      return false;
    }
  }

  private requireRootRealPath(): string {
    if (!this.contentDir || !this.isEnabled()) {
      throw new AppError(
        "CONTENT_SYNC_DISABLED",
        "LAN content sync directory is not configured",
        503,
      );
    }
    return realpathSync(this.contentDir);
  }

  private async scanCategory(
    rootReal: string,
    category: ContentCategory,
    out: ContentAssetInput[],
  ): Promise<void> {
    const categoryDir = join(rootReal, category);
    if (!existsSync(categoryDir)) return;
    const catStat = lstatSync(categoryDir);
    if (catStat.isSymbolicLink() || !catStat.isDirectory()) return;

    const categoryReal = realpathSync(categoryDir);
    if (categoryReal !== rootReal && !categoryReal.startsWith(`${rootReal}${sep}`)) {
      return;
    }

    const walk = async (dirAbs: string, relPrefix: string): Promise<void> => {
      const dirents = await readdir(dirAbs, { withFileTypes: true });
      for (const dirent of dirents) {
        if (isIgnoredEntryName(dirent.name)) continue;
        if (dirent.isSymbolicLink()) continue;

        const entryAbs = join(dirAbs, dirent.name);
        const entryRel = relPrefix ? `${relPrefix}/${dirent.name}` : dirent.name;

        if (dirent.isDirectory()) {
          await walk(entryAbs, entryRel);
          continue;
        }
        if (!dirent.isFile()) continue;

        const stat = lstatSync(entryAbs);
        if (stat.isSymbolicLink() || !stat.isFile()) continue;

        const cached = this.digestCache.get(entryAbs);
        let digest: string;
        if (cached && cached.sizeBytes === stat.size && cached.mtimeMs === stat.mtimeMs) {
          digest = cached.sha256;
        } else {
          digest = await hashFileSha256(entryAbs);
          this.digestCache.set(entryAbs, {
            sizeBytes: stat.size,
            mtimeMs: stat.mtimeMs,
            sha256: digest,
          });
        }

        out.push({
          category,
          path: entryRel,
          sizeBytes: stat.size,
          sha256: digest,
        });
      }
    };

    await walk(categoryReal, "");
  }

  async getManifest(): Promise<ContentManifest> {
    const rootReal = this.requireRootRealPath();
    const entries: ContentAssetInput[] = [];
    for (const category of CONTENT_CATEGORIES) {
      await this.scanCategory(rootReal, category, entries);
    }
    return this.syncer.buildManifest(entries);
  }

  async planForRig(
    rigEntries: readonly ContentAssetInput[],
    chunkSizeBytes = DEFAULT_CHUNK_BYTES,
  ): Promise<ContentSyncPlanResult> {
    if (!Number.isInteger(chunkSizeBytes) || chunkSizeBytes < 1 || chunkSizeBytes > MAX_CHUNK_BYTES) {
      throw new AppError(
        "INVALID_CHUNK_SIZE",
        `chunkSizeBytes must be an integer between 1 and ${MAX_CHUNK_BYTES}`,
        400,
      );
    }
    const serverManifest = await this.getManifest();
    let rigManifest: ContentManifest;
    try {
      rigManifest = this.syncer.buildManifest(rigEntries);
    } catch (err) {
      throw new AppError(
        "INVALID_RIG_MANIFEST",
        err instanceof Error ? err.message : "Invalid rig manifest entries",
        400,
      );
    }
    const diff = this.syncer.diffManifests(serverManifest, rigManifest);
    const plan = this.syncer.planDeltaSync(diff, { chunkSizeBytes });
    return {
      manifestHash: serverManifest.manifestHash,
      diff,
      plan,
    };
  }

  async readChunk(params: ReadContentChunkParams): Promise<ReadContentChunkResult> {
    const rootReal = this.requireRootRealPath();
    if (!isContentCategory(params.category)) {
      throw new AppError(
        "INVALID_CONTENT_CATEGORY",
        `Unsupported category: "${String(params.category)}"`,
        400,
      );
    }
    const relPath = normalizeRelativePath(params.path);
    const segments = relPath.split("/");
    if (segments.some((s) => isIgnoredEntryName(s))) {
      throw new AppError("CONTENT_NOT_FOUND", "Content file not found", 404);
    }

    if (!Number.isInteger(params.offset) || params.offset < 0) {
      throw new AppError("INVALID_CHUNK_RANGE", "offset must be a non-negative integer", 400);
    }
    if (
      !Number.isInteger(params.length) ||
      params.length < 0 ||
      params.length > MAX_CHUNK_BYTES
    ) {
      throw new AppError(
        "INVALID_CHUNK_RANGE",
        `length must be an integer between 0 and ${MAX_CHUNK_BYTES}`,
        400,
      );
    }

    const categoryDir = join(rootReal, params.category);
    if (!existsSync(categoryDir)) {
      throw new AppError("CONTENT_NOT_FOUND", "Content file not found", 404);
    }
    const categoryReal = realpathSync(categoryDir);
    if (!categoryReal.startsWith(`${rootReal}${sep}`)) {
      throw new AppError("CONTENT_FORBIDDEN", "Content category escapes root", 403);
    }

    const candidateAbs = resolve(categoryReal, ...segments);
    if (!candidateAbs.startsWith(`${categoryReal}${sep}`)) {
      throw new AppError("INVALID_CONTENT_PATH", "Content path escapes category root", 400);
    }

    if (!existsSync(candidateAbs)) {
      throw new AppError("CONTENT_NOT_FOUND", "Content file not found", 404);
    }
    const stat = lstatSync(candidateAbs);
    if (stat.isSymbolicLink() || !stat.isFile()) {
      throw new AppError("CONTENT_FORBIDDEN", "Symlinks and non-regular files are not served", 403);
    }

    const fileReal = realpathSync(candidateAbs);
    if (!fileReal.startsWith(`${categoryReal}${sep}`)) {
      throw new AppError("CONTENT_FORBIDDEN", "Content file escapes category root", 403);
    }

    const totalSizeBytes = stat.size;
    if (params.offset > totalSizeBytes) {
      throw new AppError("INVALID_CHUNK_RANGE", "offset exceeds file size", 400);
    }
    const bytesToRead = Math.min(params.length, totalSizeBytes - params.offset);
    if (bytesToRead === 0) {
      const empty = Buffer.alloc(0);
      return {
        data: empty,
        sha256: createHash("sha256").update(empty).digest("hex"),
        totalSizeBytes,
      };
    }

    const fh = await open(fileReal, "r");
    try {
      const buf = Buffer.allocUnsafe(bytesToRead);
      let totalRead = 0;
      while (totalRead < bytesToRead) {
        const { bytesRead } = await fh.read(
          buf,
          totalRead,
          bytesToRead - totalRead,
          params.offset + totalRead,
        );
        if (bytesRead === 0) break;
        totalRead += bytesRead;
      }
      const data = totalRead === bytesToRead ? buf : buf.subarray(0, totalRead);
      const sha256 = createHash("sha256").update(data).digest("hex");
      return { data, sha256, totalSizeBytes };
    } finally {
      await fh.close();
    }
  }
}
