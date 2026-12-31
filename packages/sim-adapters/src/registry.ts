/**
 * Copyright (c) 2026 JBC Software Development LLC & OpenPit Contributors
 * SPDX-License-Identifier: MIT
 */
import type { SimCapabilities, SimId } from "@openpit/protocol";
import { acEvoAdapter } from "./adapters/ac-evo.js";
import { acAdapter } from "./adapters/ac.js";
import { accAdapter } from "./adapters/acc.js";
import { ams2Adapter } from "./adapters/ams2.js";
import { iracingAdapter } from "./adapters/iracing.js";
import { lmuAdapter } from "./adapters/lmu.js";
import { rf2Adapter } from "./adapters/rf2.js";
import {
  CANONICAL_TRACKS,
  generateFallbackSpline,
  sampleTrackPoint as sampleSplinePoint,
} from "./catalog/tracks.js";
import type { CanonicalTrack, SimAdapter, TrackSplineSample } from "./types.js";

const DEFAULT_ADAPTERS: readonly SimAdapter[] = [
  acAdapter,
  accAdapter,
  iracingAdapter,
  ams2Adapter,
  rf2Adapter,
  lmuAdapter,
  acEvoAdapter,
];

const MAX_FALLBACK_CACHE_ENTRIES = 256;
const MAX_CACHED_SLUG_LENGTH = 128;

export class SimAdapterRegistry {
  private readonly adapters = new Map<SimId, SimAdapter>();
  private readonly tracksBySlug = new Map<string, CanonicalTrack>();
  private readonly fallbackCache = new Map<string, Array<[number, number]>>();

  constructor(adapters: readonly SimAdapter[] = DEFAULT_ADAPTERS) {
    for (const adapter of adapters) {
      this.adapters.set(adapter.id, adapter);
    }
    for (const track of CANONICAL_TRACKS) {
      this.tracksBySlug.set(track.slug.toLowerCase(), track);
    }
  }

  get(simId: SimId): SimAdapter {
    const adapter = this.adapters.get(simId);
    if (!adapter) {
      throw new Error(`Unknown sim adapter: ${String(simId)}`);
    }
    return adapter;
  }

  list(): SimAdapter[] {
    return [...this.adapters.values()];
  }

  listCapabilities(): Record<SimId, SimCapabilities> {
    const result = {} as Record<SimId, SimCapabilities>;
    for (const [id, adapter] of this.adapters.entries()) {
      result[id] = adapter.capabilities;
    }
    return result;
  }

  findTrack(slug: string): CanonicalTrack | undefined {
    return this.tracksBySlug.get(slug.trim().toLowerCase());
  }

  sampleTrackPoint(slug: string, normalizedPos: number): TrackSplineSample {
    const track = this.findTrack(slug);
    if (track) {
      return sampleSplinePoint(track, normalizedPos);
    }
    const key = slug.trim().toLowerCase();
    if (key.length > MAX_CACHED_SLUG_LENGTH) {
      return sampleSplinePoint(generateFallbackSpline(key).points, normalizedPos);
    }
    let fallbackPoints = this.fallbackCache.get(key);
    if (fallbackPoints) {
      this.fallbackCache.delete(key);
      this.fallbackCache.set(key, fallbackPoints);
    } else {
      fallbackPoints = generateFallbackSpline(key).points;
      if (this.fallbackCache.size >= MAX_FALLBACK_CACHE_ENTRIES) {
        const oldestKey = this.fallbackCache.keys().next().value;
        if (oldestKey !== undefined) {
          this.fallbackCache.delete(oldestKey);
        }
      }
      this.fallbackCache.set(key, fallbackPoints);
    }
    return sampleSplinePoint(fallbackPoints, normalizedPos);
  }
}

export const defaultSimAdapterRegistry = new SimAdapterRegistry();
