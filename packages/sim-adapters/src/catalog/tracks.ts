/**
 * Copyright (c) 2026 JBC Software Development LLC & OpenPit Contributors
 * SPDX-License-Identifier: MIT
 */
import { TrackInfoSchema } from "@openpit/protocol";
import type { SimId, TrackInfo } from "@openpit/protocol";
import type { CanonicalTrack, TrackSplineSample } from "../types.js";

const VIEWBOX_WIDTH = 1000;
const VIEWBOX_HEIGHT = 600;
const FALLBACK_PADDING_X = 60;
const FALLBACK_PADDING_Y = 50;

function formatCoord(n: number): string {
  return Number(n.toFixed(1)).toString();
}

export function pointsToSvgPath(points: ReadonlyArray<readonly [number, number]>): string {
  if (points.length === 0) {
    return "";
  }
  const [firstX, firstY] = points[0]!;
  const commands = [`M ${formatCoord(firstX)},${formatCoord(firstY)}`];
  for (let i = 1; i < points.length; i++) {
    const [x, y] = points[i]!;
    commands.push(`L ${formatCoord(x)},${formatCoord(y)}`);
  }
  commands.push("Z");
  return commands.join(" ");
}

function closeLoop(points: ReadonlyArray<readonly [number, number]>): Array<[number, number]> {
  if (points.length === 0) {
    return [];
  }
  const copy = points.map(([x, y]): [number, number] => [x, y]);
  const first = copy[0]!;
  const last = copy[copy.length - 1]!;
  if (Math.abs(first[0] - last[0]) > 1e-6 || Math.abs(first[1] - last[1]) > 1e-6) {
    copy.push([first[0], first[1]]);
  }
  return copy;
}

function defineTrack(
  meta: Omit<TrackInfo, "spline" | "svgPath">,
  rawPoints: ReadonlyArray<readonly [number, number]>,
): CanonicalTrack {
  const points = closeLoop(rawPoints);
  const validated = TrackInfoSchema.parse({
    ...meta,
    spline: points.map(([x, z]) => ({ x, z })),
    svgPath: pointsToSvgPath(points),
  });
  return {
    ...validated,
    points,
  };
}

// Normalized coordinates in a 0..1000 x 0..600 SVG viewBox.
export const CANONICAL_TRACKS: readonly CanonicalTrack[] = [
  defineTrack(
    {
      sim: "ac",
      slug: "monza",
      name: "Autodromo Nazionale Monza",
      country: "Italy",
      lengthMeters: 5793,
      pitCount: 30,
      official: true,
      layout: "GP",
    },
    [
      [250, 495],
      [560, 495],
      [785, 495],
      [840, 488],
      [848, 462],
      [872, 448],
      [895, 392],
      [882, 315],
      [838, 240],
      [765, 175],
      [698, 136],
      [656, 128],
      [632, 102],
      [575, 92],
      [512, 100],
      [482, 145],
      [430, 170],
      [355, 176],
      [286, 165],
      [226, 192],
      [182, 232],
      [158, 286],
      [165, 342],
      [130, 392],
      [126, 442],
      [164, 482],
    ],
  ),
  defineTrack(
    {
      sim: "ac",
      slug: "spa",
      name: "Circuit de Spa-Francorchamps",
      country: "Belgium",
      lengthMeters: 7004,
      pitCount: 28,
      official: true,
      layout: "GP",
    },
    [
      [190, 455],
      [128, 486],
      [112, 452],
      [155, 404],
      [224, 342],
      [290, 260],
      [326, 206],
      [410, 166],
      [518, 132],
      [628, 96],
      [705, 86],
      [738, 118],
      [788, 142],
      [852, 194],
      [882, 250],
      [842, 294],
      [774, 290],
      [718, 262],
      [642, 282],
      [612, 336],
      [672, 382],
      [712, 412],
      [674, 454],
      [590, 442],
      [505, 412],
      [412, 416],
      [324, 434],
      [246, 440],
      [220, 424],
    ],
  ),
  defineTrack(
    {
      sim: "ac",
      slug: "nordschleife",
      name: "Nürburgring Nordschleife",
      country: "Germany",
      lengthMeters: 20832,
      pitCount: 32,
      official: true,
      layout: "Tourist / Endurance",
    },
    [
      [115, 360],
      [158, 305],
      [210, 272],
      [246, 214],
      [308, 178],
      [368, 196],
      [414, 152],
      [482, 126],
      [554, 108],
      [632, 92],
      [718, 102],
      [785, 134],
      [844, 182],
      [898, 232],
      [918, 282],
      [872, 314],
      [818, 296],
      [772, 328],
      [738, 368],
      [678, 392],
      [602, 382],
      [540, 404],
      [452, 426],
      [352, 452],
      [248, 474],
      [168, 488],
      [112, 466],
      [88, 420],
    ],
  ),
  defineTrack(
    {
      sim: "ac",
      slug: "shutoko",
      name: "Shutoko Revival Project",
      country: "Japan",
      lengthMeters: 14800,
      pitCount: 32,
      official: false,
      layout: "Shuto C1 Outer / Traffic",
    },
    [
      [205, 485],
      [390, 485],
      [580, 482],
      [760, 472],
      [855, 442],
      [892, 378],
      [895, 292],
      [876, 206],
      [828, 140],
      [736, 106],
      [615, 102],
      [518, 118],
      [430, 152],
      [338, 148],
      [240, 132],
      [158, 156],
      [112, 224],
      [108, 318],
      [122, 408],
      [152, 464],
    ],
  ),
  defineTrack(
    {
      sim: "ac",
      slug: "interlagos",
      name: "Autódromo José Carlos Pace",
      country: "Brazil",
      lengthMeters: 4309,
      pitCount: 24,
      official: true,
      layout: "GP",
    },
    [
      [265, 145],
      [428, 118],
      [612, 108],
      [776, 126],
      [852, 178],
      [840, 232],
      [762, 250],
      [726, 286],
      [798, 336],
      [826, 398],
      [764, 462],
      [660, 486],
      [548, 468],
      [496, 412],
      [542, 356],
      [476, 316],
      [402, 344],
      [368, 412],
      [294, 456],
      [212, 434],
      [172, 362],
      [162, 272],
      [194, 198],
    ],
  ),
  defineTrack(
    {
      sim: "ac",
      slug: "suzuka",
      name: "Suzuka International Racing Course",
      country: "Japan",
      lengthMeters: 5807,
      pitCount: 24,
      official: true,
      layout: "GP",
    },
    [
      [392, 455],
      [602, 455],
      [786, 444],
      [874, 398],
      [884, 326],
      [818, 284],
      [756, 294],
      [716, 248],
      [656, 224],
      [596, 232],
      [536, 186],
      [464, 146],
      [386, 122],
      [304, 142],
      [252, 196],
      [292, 258],
      [348, 292],
      [396, 332],
      [338, 384],
      [246, 392],
      [162, 362],
      [124, 304],
      [152, 242],
      [224, 212],
      [314, 268],
      [364, 346],
      [294, 408],
      [320, 442],
      [352, 456],
    ],
  ),
];

export type TrackSplineInput =
  | { points: ReadonlyArray<readonly [number, number]> }
  | { spline?: ReadonlyArray<{ x: number; z: number }> }
  | ReadonlyArray<readonly [number, number]>;

function extractPoints(input: TrackSplineInput): Array<[number, number]> {
  if (Array.isArray(input)) {
    return input.map(([x, y]): [number, number] => [x, y]);
  }
  if ("points" in input) {
    return input.points.map(([x, y]): [number, number] => [x, y]);
  }
  if ("spline" in input && Array.isArray(input.spline)) {
    return input.spline.map((pt): [number, number] => [pt.x, pt.z]);
  }
  return [];
}

/**
 * Sample a position and heading tangent along a closed track polyline using
 * cumulative arc-length normalization (`normalizedPos` wraps cleanly over [0, 1)).
 */
export function sampleTrackPoint(
  track: TrackSplineInput,
  normalizedPos: number,
): TrackSplineSample {
  const rawPoints = extractPoints(track);
  if (rawPoints.length === 0) {
    return { x: VIEWBOX_WIDTH / 2, y: VIEWBOX_HEIGHT / 2, tangentRad: 0 };
  }
  if (rawPoints.length === 1) {
    return { x: rawPoints[0]![0], y: rawPoints[0]![1], tangentRad: 0 };
  }

  const points = closeLoop(rawPoints);
  const segLengths: number[] = [];
  let totalLength = 0;

  for (let i = 0; i < points.length - 1; i++) {
    const a = points[i]!;
    const b = points[i + 1]!;
    const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
    segLengths.push(len);
    totalLength += len;
  }

  if (totalLength <= 0) {
    return { x: points[0]![0], y: points[0]![1], tangentRad: 0 };
  }

  const safePos = Number.isFinite(normalizedPos) ? normalizedPos : 0;
  const wrapped = ((safePos % 1) + 1) % 1;
  const targetDist = wrapped * totalLength;

  let accum = 0;
  for (let i = 0; i < segLengths.length; i++) {
    const len = segLengths[i]!;
    if (len <= 0) {
      continue;
    }
    const nextAccum = accum + len;
    if (targetDist <= nextAccum || i === segLengths.length - 1) {
      const a = points[i]!;
      const b = points[i + 1]!;
      const t = Math.min(1, Math.max(0, (targetDist - accum) / len));
      return {
        x: a[0] + (b[0] - a[0]) * t,
        y: a[1] + (b[1] - a[1]) * t,
        tangentRad: Math.atan2(b[1] - a[1], b[0] - a[0]),
      };
    }
    accum = nextAccum;
  }

  const first = points[0]!;
  const second = points[1]!;
  return {
    x: first[0],
    y: first[1],
    tangentRad: Math.atan2(second[1] - first[1], second[0] - first[0]),
  };
}

function hashSeed(seed: string): number {
  let hash = 0x811c9dc5;
  for (let i = 0; i < seed.length; i++) {
    hash ^= seed.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return hash >>> 0;
}

function mulberry32(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * Deterministically synthesize a smooth, closed circuit silhouette inside
 * 0..1000 x 0..600 so `/tv/live` renders cleanly for arbitrary modded tracks.
 */
export function generateFallbackSpline(seed: string): {
  points: Array<[number, number]>;
  svgPath: string;
} {
  const rng = mulberry32(hashSeed(seed || "openpit-default-track"));
  const phase2 = rng() * Math.PI * 2;
  const phase3 = rng() * Math.PI * 2;
  const phase4 = rng() * Math.PI * 2;
  const amp2 = 0.14 + rng() * 0.14;
  const amp3 = 0.08 + rng() * 0.12;
  const amp4 = 0.05 + rng() * 0.08;

  const segments = 48;
  const cx = VIEWBOX_WIDTH / 2;
  const cy = VIEWBOX_HEIGHT / 2;
  const rx = 340;
  const ry = 185;
  const raw: Array<[number, number]> = [];

  for (let i = 0; i < segments; i++) {
    const angle = (i / segments) * Math.PI * 2;
    const harmonic =
      1 +
      amp2 * Math.sin(angle * 2 + phase2) +
      amp3 * Math.cos(angle * 3 + phase3) +
      amp4 * Math.sin(angle * 4 + phase4);
    const x = Math.min(
      VIEWBOX_WIDTH - FALLBACK_PADDING_X,
      Math.max(FALLBACK_PADDING_X, cx + Math.cos(angle) * rx * harmonic),
    );
    const y = Math.min(
      VIEWBOX_HEIGHT - FALLBACK_PADDING_Y,
      Math.max(FALLBACK_PADDING_Y, cy + Math.sin(angle) * ry * harmonic),
    );
    raw.push([Number(x.toFixed(1)), Number(y.toFixed(1))]);
  }

  const points = closeLoop(raw);
  return {
    points,
    svgPath: pointsToSvgPath(points),
  };
}

const TRACK_SLUGS_BY_SIM: Record<SimId, readonly string[]> = {
  ac: ["monza", "spa", "nordschleife", "shutoko", "interlagos", "suzuka"],
  acc: ["monza", "spa", "suzuka"],
  iracing: ["monza", "spa", "interlagos", "suzuka", "nordschleife"],
  ams2: ["interlagos", "monza", "spa", "suzuka", "nordschleife"],
  rf2: ["monza", "spa", "suzuka", "nordschleife"],
  lmu: ["monza", "spa"],
  "ac-evo": ["monza", "spa", "nordschleife", "suzuka"],
};

export function getTracksForSim(sim: SimId): TrackInfo[] {
  const allowed = new Set(TRACK_SLUGS_BY_SIM[sim]);
  return CANONICAL_TRACKS.filter((t) => allowed.has(t.slug)).map((track) => ({
    sim,
    slug: track.slug,
    name: track.name,
    country: track.country,
    lengthMeters: track.lengthMeters,
    pitCount: track.pitCount,
    official: sim === "ac" ? track.official : track.slug !== "shutoko",
    layout: track.layout,
    spline: track.spline?.map((pt) => ({ x: pt.x, z: pt.z })),
    svgPath: track.svgPath,
  }));
}
