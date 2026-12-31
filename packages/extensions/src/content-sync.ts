/**
 * Copyright (c) 2026 JBC Software Development LLC & OpenPit Contributors
 * SPDX-License-Identifier: MIT
 */
import { createHash } from "node:crypto";

export type ContentCategory = "car" | "track" | "csp" | "app";

export interface ContentAssetInput {
  category: ContentCategory;
  path: string;
  sizeBytes: number;
  sha256: string;
}

export interface ContentAssetEntry {
  category: ContentCategory;
  path: string;
  sizeBytes: number;
  sha256: string;
}

export interface ContentManifest {
  version: string;
  generatedAt: string;
  entries: ContentAssetEntry[];
  manifestHash: string;
}

export interface BuildManifestOptions {
  version?: string;
  generatedAt?: string;
}

export interface ContentModifiedEntry {
  before: ContentAssetEntry;
  after: ContentAssetEntry;
}

export interface ContentManifestDiff {
  sourceHash: string;
  targetHash: string;
  added: ContentAssetEntry[];
  modified: ContentModifiedEntry[];
  removed: ContentAssetEntry[];
  unchanged: ContentAssetEntry[];
}

export interface PlanDeltaSyncOptions {
  chunkSizeBytes?: number;
}

export interface DeltaSyncChunk {
  chunkId: string;
  category: ContentCategory;
  path: string;
  index: number;
  totalChunks: number;
  offset: number;
  length: number;
  fileSha256: string;
  expectedSha256?: string;
}

export interface DeltaDeleteTarget {
  category: ContentCategory;
  path: string;
}

export interface DeltaSyncPlan {
  chunkSizeBytes: number;
  totalTransferBytes: number;
  chunks: DeltaSyncChunk[];
  deletePaths: string[];
  deleteTargets: DeltaDeleteTarget[];
}

export interface SyncChunkResult {
  accepted: boolean;
  chunkId: string;
  bytesWritten: number;
  verifiedSha256: string;
}

export interface ContentSyncer {
  buildManifest(entries: readonly ContentAssetInput[], options?: BuildManifestOptions): ContentManifest;
  diffManifests(source: ContentManifest, target: ContentManifest): ContentManifestDiff;
  planDeltaSync(diff: ContentManifestDiff, options?: PlanDeltaSyncOptions): DeltaSyncPlan;
  syncChunk(chunk: DeltaSyncChunk, data: Uint8Array): Promise<SyncChunkResult>;
}

const VALID_CATEGORIES = new Set<ContentCategory>(["car", "track", "csp", "app"]);
const SHA256_RE = /^[0-9a-f]{64}$/i;
const DEFAULT_CHUNK_SIZE_BYTES = 1_048_576;

function normalizePath(raw: string): string {
  const normalized = raw.trim().replace(/\\/g, "/").replace(/^\/+/, "");
  if (!normalized || normalized.includes("\0") || normalized.split("/").includes("..")) {
    throw new Error(`Invalid content path: "${raw}"`);
  }
  return normalized;
}

function entryKey(entry: Pick<ContentAssetEntry, "category" | "path">): string {
  return `${entry.category}:${entry.path}`;
}

function compareEntries(a: ContentAssetEntry, b: ContentAssetEntry): number {
  const catCmp = a.category.localeCompare(b.category);
  if (catCmp !== 0) return catCmp;
  return a.path.localeCompare(b.path);
}

function sha256Hex(input: string | Uint8Array): string {
  return createHash("sha256").update(input).digest("hex");
}

function validateEntry(input: ContentAssetInput): ContentAssetEntry {
  if (!VALID_CATEGORIES.has(input.category)) {
    throw new Error(`Unsupported content category: "${String(input.category)}"`);
  }
  const path = normalizePath(input.path);
  if (!Number.isInteger(input.sizeBytes) || input.sizeBytes < 0) {
    throw new RangeError(`sizeBytes must be a non-negative integer for "${path}"`);
  }
  const sha256 = input.sha256.trim().toLowerCase();
  if (!SHA256_RE.test(sha256)) {
    throw new Error(`sha256 must be a 64-char hex digest for "${path}"`);
  }
  return {
    category: input.category,
    path,
    sizeBytes: input.sizeBytes,
    sha256,
  };
}

/**
 * Pure deterministic Phase 2 stub for AC/sim content manifest diffing and chunk sync receipts.
 * Covers cars, tracks, CSP, and apps without performing disk or network I/O.
 */
export class LocalContentSyncStub implements ContentSyncer {
  private readonly receivedChunks = new Map<string, SyncChunkResult>();

  buildManifest(
    entries: readonly ContentAssetInput[],
    options: BuildManifestOptions = {},
  ): ContentManifest {
    const deduped = new Map<string, ContentAssetEntry>();
    for (const raw of entries) {
      const normalized = validateEntry(raw);
      const key = entryKey(normalized);
      if (deduped.has(key)) {
        throw new Error(`Duplicate manifest entry: ${key}`);
      }
      deduped.set(key, normalized);
    }

    const sorted = [...deduped.values()].sort(compareEntries);
    const canonicalBody = sorted
      .map((e) => `${e.category}\t${e.path}\t${e.sizeBytes}\t${e.sha256}`)
      .join("\n");

    return {
      version: options.version?.trim() || "1.0.0",
      generatedAt: options.generatedAt ?? new Date().toISOString(),
      entries: sorted,
      manifestHash: sha256Hex(canonicalBody),
    };
  }

  diffManifests(source: ContentManifest, target: ContentManifest): ContentManifestDiff {
    const sourceMap = new Map<string, ContentAssetEntry>();
    for (const entry of source.entries) {
      sourceMap.set(entryKey(entry), { ...entry });
    }
    const targetMap = new Map<string, ContentAssetEntry>();
    for (const entry of target.entries) {
      targetMap.set(entryKey(entry), { ...entry });
    }

    const added: ContentAssetEntry[] = [];
    const modified: ContentModifiedEntry[] = [];
    const removed: ContentAssetEntry[] = [];
    const unchanged: ContentAssetEntry[] = [];

    for (const [key, src] of sourceMap.entries()) {
      const tgt = targetMap.get(key);
      if (!tgt) {
        added.push(src);
      } else if (tgt.sha256 !== src.sha256 || tgt.sizeBytes !== src.sizeBytes) {
        modified.push({ before: tgt, after: src });
      } else {
        unchanged.push(src);
      }
    }

    for (const [key, tgt] of targetMap.entries()) {
      if (!sourceMap.has(key)) {
        removed.push(tgt);
      }
    }

    added.sort(compareEntries);
    modified.sort((a, b) => compareEntries(a.after, b.after));
    removed.sort(compareEntries);
    unchanged.sort(compareEntries);

    return {
      sourceHash: source.manifestHash,
      targetHash: target.manifestHash,
      added,
      modified,
      removed,
      unchanged,
    };
  }

  planDeltaSync(diff: ContentManifestDiff, options: PlanDeltaSyncOptions = {}): DeltaSyncPlan {
    const chunkSizeBytes = options.chunkSizeBytes ?? DEFAULT_CHUNK_SIZE_BYTES;
    if (!Number.isInteger(chunkSizeBytes) || chunkSizeBytes <= 0) {
      throw new RangeError("chunkSizeBytes must be a positive integer");
    }

    const toTransfer: ContentAssetEntry[] = [
      ...diff.added,
      ...diff.modified.map((item) => item.after),
    ].sort(compareEntries);

    const chunks: DeltaSyncChunk[] = [];
    let totalTransferBytes = 0;

    for (const entry of toTransfer) {
      totalTransferBytes += entry.sizeBytes;
      const totalChunks = Math.max(1, Math.ceil(entry.sizeBytes / chunkSizeBytes));
      for (let index = 0; index < totalChunks; index += 1) {
        const offset = index * chunkSizeBytes;
        const length = Math.min(chunkSizeBytes, Math.max(0, entry.sizeBytes - offset));
        const chunkId = sha256Hex(
          `${entry.category}:${entry.path}:${entry.sha256}:${index}:${offset}:${length}`,
        ).slice(0, 16);
        chunks.push({
          chunkId,
          category: entry.category,
          path: entry.path,
          index,
          totalChunks,
          offset,
          length,
          fileSha256: entry.sha256,
        });
      }
    }

    const sortedRemoved = [...diff.removed].sort(compareEntries);
    const deletePaths = sortedRemoved.map((entry) => entry.path).sort((a, b) => a.localeCompare(b));
    const deleteTargets: DeltaDeleteTarget[] = sortedRemoved.map((entry) => ({
      category: entry.category,
      path: entry.path,
    }));

    return {
      chunkSizeBytes,
      totalTransferBytes,
      chunks,
      deletePaths,
      deleteTargets,
    };
  }

  async syncChunk(chunk: DeltaSyncChunk, data: Uint8Array): Promise<SyncChunkResult> {
    if (data.byteLength !== chunk.length) {
      throw new Error(
        `Chunk length mismatch for ${chunk.chunkId}: expected ${chunk.length} bytes, received ${data.byteLength}`,
      );
    }

    const actualSha256 = sha256Hex(data);
    if (chunk.expectedSha256 && actualSha256 !== chunk.expectedSha256.trim().toLowerCase()) {
      throw new Error(
        `Chunk checksum mismatch for ${chunk.chunkId}: expected ${chunk.expectedSha256}, received ${actualSha256}`,
      );
    }

    const receipt: SyncChunkResult = {
      accepted: true,
      chunkId: chunk.chunkId,
      bytesWritten: data.byteLength,
      verifiedSha256: actualSha256,
    };
    this.receivedChunks.set(chunk.chunkId, receipt);
    return { ...receipt };
  }

  getReceivedChunkCount(): number {
    return this.receivedChunks.size;
  }
}
