/**
 * Copyright (c) 2026 JBC Software Development LLC & OpenPit Contributors
 * SPDX-License-Identifier: MIT
 */
import type { SimId } from "@openpit/protocol";

export const TRACK_VIEWBOX = { width: 1000, height: 600 } as const;

export interface TrackDefinition {
  slug: string;
  name: string;
  country: string;
  lengthMeters: number;
  layout: string;
  points: ReadonlyArray<readonly [number, number]>;
  svgPath: string;
  startFinish: { x: number; y: number; angleDeg: number };
  sims: SimId[];
}

export interface CarOption {
  slug: string;
  name: string;
  carClass: string;
  sims: SimId[];
}

function formatCoord(n: number): string {
  return Number(n.toFixed(1)).toString();
}

function closePoints(raw: ReadonlyArray<readonly [number, number]>): Array<[number, number]> {
  const pts = raw.map(([x, y]): [number, number] => [x, y]);
  if (pts.length === 0) return pts;
  const first = pts[0]!;
  const last = pts[pts.length - 1]!;
  if (Math.hypot(first[0] - last[0], first[1] - last[1]) > 1e-4) {
    pts.push([first[0], first[1]]);
  }
  return pts;
}

function pointsToSvgPath(points: ReadonlyArray<readonly [number, number]>): string {
  if (points.length === 0) return "";
  const [fx, fy] = points[0]!;
  const parts = [`M ${formatCoord(fx)},${formatCoord(fy)}`];
  for (let i = 1; i < points.length; i++) {
    const [x, y] = points[i]!;
    parts.push(`L ${formatCoord(x)},${formatCoord(y)}`);
  }
  parts.push("Z");
  return parts.join(" ");
}

function computeAngleDeg(a: readonly [number, number], b: readonly [number, number]): number {
  return (Math.atan2(b[1] - a[1], b[0] - a[0]) * 180) / Math.PI;
}

function buildTrack(
  meta: Omit<TrackDefinition, "points" | "svgPath" | "startFinish">,
  rawPoints: ReadonlyArray<readonly [number, number]>,
): TrackDefinition {
  const points = closePoints(rawPoints);
  const start = points[0] ?? [500, 300];
  const next = points[1] ?? [560, 300];
  return {
    ...meta,
    points,
    svgPath: pointsToSvgPath(points),
    startFinish: { x: start[0], y: start[1], angleDeg: computeAngleDeg(start, next) },
  };
}

// Normalized 1000 x 600 viewBox splines mirroring OpenPit's canonical tracks (zero Node deps).
export const TRACK_CATALOG: readonly TrackDefinition[] = [
  buildTrack(
    {
      slug: "monza",
      name: "Autodromo Nazionale Monza",
      country: "Italy",
      lengthMeters: 5793,
      layout: "GP",
      sims: ["ac", "acc", "iracing", "ams2", "rf2", "lmu", "ac-evo"],
    },
    [
      [250, 495], [560, 495], [785, 495], [840, 488], [848, 462], [872, 448],
      [895, 392], [882, 315], [838, 240], [765, 175], [698, 136], [656, 128],
      [632, 102], [575, 92], [512, 100], [482, 145], [430, 170], [355, 176],
      [286, 165], [226, 192], [182, 232], [158, 286], [165, 342], [130, 392],
      [126, 442], [164, 482],
    ],
  ),
  buildTrack(
    {
      slug: "spa",
      name: "Circuit de Spa-Francorchamps",
      country: "Belgium",
      lengthMeters: 7004,
      layout: "GP",
      sims: ["ac", "acc", "iracing", "ams2", "rf2", "lmu", "ac-evo"],
    },
    [
      [190, 455], [128, 486], [112, 452], [155, 404], [224, 342], [290, 260],
      [326, 206], [410, 166], [518, 132], [628, 96], [705, 86], [738, 118],
      [788, 142], [852, 194], [882, 250], [842, 294], [774, 290], [718, 262],
      [642, 282], [612, 336], [672, 382], [712, 412], [674, 454], [590, 442],
      [505, 412], [412, 416], [324, 434], [246, 440], [220, 424],
    ],
  ),
  buildTrack(
    {
      slug: "nordschleife",
      name: "Nürburgring Nordschleife",
      country: "Germany",
      lengthMeters: 20832,
      layout: "Tourist / Endurance",
      sims: ["ac", "iracing", "ams2", "rf2", "ac-evo"],
    },
    [
      [115, 360], [158, 305], [210, 272], [246, 214], [308, 178], [368, 196],
      [414, 152], [482, 126], [554, 108], [632, 92], [718, 102], [785, 134],
      [844, 182], [898, 232], [918, 282], [872, 314], [818, 296], [772, 328],
      [738, 368], [678, 392], [602, 382], [540, 404], [452, 426], [352, 452],
      [248, 474], [168, 488], [112, 466], [88, 420],
    ],
  ),
  buildTrack(
    {
      slug: "shutoko",
      name: "Shutoko Revival Project",
      country: "Japan",
      lengthMeters: 14800,
      layout: "Shuto C1 Outer / Traffic",
      sims: ["ac"],
    },
    [
      [205, 485], [390, 485], [580, 482], [760, 472], [855, 442], [892, 378],
      [895, 292], [876, 206], [828, 140], [736, 106], [615, 102], [518, 118],
      [430, 152], [338, 148], [240, 132], [158, 156], [112, 224], [108, 318],
      [122, 408], [152, 464],
    ],
  ),
  buildTrack(
    {
      slug: "interlagos",
      name: "Autódromo José Carlos Pace",
      country: "Brazil",
      lengthMeters: 4309,
      layout: "GP",
      sims: ["ac", "iracing", "ams2"],
    },
    [
      [265, 145], [428, 118], [612, 108], [776, 126], [852, 178], [840, 232],
      [762, 250], [726, 286], [798, 336], [826, 398], [764, 462], [660, 486],
      [548, 468], [496, 412], [542, 356], [476, 316], [402, 344], [368, 412],
      [294, 456], [212, 434], [172, 362], [162, 272], [194, 198],
    ],
  ),
  buildTrack(
    {
      slug: "suzuka",
      name: "Suzuka International Racing Course",
      country: "Japan",
      lengthMeters: 5807,
      layout: "GP",
      sims: ["ac", "acc", "iracing", "ams2", "rf2", "ac-evo"],
    },
    [
      [392, 455], [602, 455], [786, 444], [874, 398], [884, 326], [818, 284],
      [756, 294], [716, 248], [656, 224], [596, 232], [536, 186], [464, 146],
      [386, 122], [304, 142], [252, 196], [292, 258], [348, 292], [396, 332],
      [338, 384], [246, 392], [162, 362], [124, 304], [152, 242], [224, 212],
    ],
  ),
];

export const CAR_CATALOG: readonly CarOption[] = [
  { slug: "ks_ferrari_488_gt3", name: "Ferrari 488 GT3", carClass: "GT3", sims: ["ac"] },
  { slug: "ks_porsche_911_gt3_r_2016", name: "Porsche 911 GT3 R", carClass: "GT3", sims: ["ac"] },
  { slug: "ks_nissan_gtr", name: "Nissan GT-R Nismo", carClass: "Street", sims: ["ac"] },
  { slug: "ferrari_296_gt3", name: "Ferrari 296 GT3", carClass: "GT3", sims: ["acc", "iracing"] },
  { slug: "porsche_992_gt3_r", name: "Porsche 992 GT3 R", carClass: "GT3", sims: ["acc", "iracing", "ams2"] },
  { slug: "mclaren_720s_gt3_evo", name: "McLaren 720S GT3 Evo", carClass: "GT3", sims: ["acc", "lmu"] },
  { slug: "bmw_m4_gt3", name: "BMW M4 GT3", carClass: "GT3", sims: ["acc", "iracing", "rf2", "ac-evo"] },
  { slug: "formula_hybrid_2025", name: "Open Wheel Hybrid", carClass: "Formula", sims: ["ac", "ams2", "rf2"] },
];

const TRACK_BY_SLUG = new Map<string, TrackDefinition>(
  TRACK_CATALOG.map((t) => [t.slug.toLowerCase(), t]),
);

function hashSlug(input: string): number {
  let h = 2166136261;
  for (let i = 0; i < input.length; i++) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

function buildFallbackTrack(slug: string): TrackDefinition {
  const seed = hashSlug(slug || "circuit");
  const phases = [((seed & 0xff) / 255) * Math.PI * 2, (((seed >> 8) & 0xff) / 255) * Math.PI * 2];
  const count = 24;
  const pts: Array<[number, number]> = [];
  for (let i = 0; i < count; i++) {
    const t = (i / count) * Math.PI * 2;
    const rx = 340 + Math.sin(t * 2 + phases[0]!) * 45 + Math.cos(t * 3 + phases[1]!) * 22;
    const ry = 185 + Math.cos(t * 2 + phases[1]!) * 32 + Math.sin(t * 3 + phases[0]!) * 16;
    const x = Math.min(910, Math.max(90, 500 + Math.cos(t) * rx));
    const y = Math.min(510, Math.max(90, 300 + Math.sin(t) * ry));
    pts.push([Number(x.toFixed(1)), Number(y.toFixed(1))]);
  }
  const readable = slug
    ? slug.replace(/[_-]+/g, " ").replace(/\b\w/g, (ch) => ch.toUpperCase())
    : "Circuit";
  return buildTrack(
    {
      slug: slug || "circuit",
      name: readable,
      country: "Custom",
      lengthMeters: 4800,
      layout: "GP",
      sims: ["ac", "acc", "iracing", "ams2", "rf2", "lmu", "ac-evo"],
    },
    pts,
  );
}

const fallbackCache = new Map<string, TrackDefinition>();

export function getTrackDefinition(slug: string | null | undefined): TrackDefinition {
  const key = (slug ?? "").trim().toLowerCase();
  const known = TRACK_BY_SLUG.get(key);
  if (known) return known;
  const effectiveKey = key || "monza";
  const cachedKnown = TRACK_BY_SLUG.get(effectiveKey);
  if (cachedKnown) return cachedKnown;
  let fb = fallbackCache.get(effectiveKey);
  if (!fb) {
    fb = buildFallbackTrack(effectiveKey);
    fallbackCache.set(effectiveKey, fb);
  }
  return fb;
}

export function samplePointOnSpline(
  slug: string | null | undefined,
  normalizedPos: number,
): { x: number; y: number; angleDeg: number } {
  const track = getTrackDefinition(slug);
  const pts = track.points;
  if (pts.length < 2) {
    return { x: 500, y: 300, angleDeg: 0 };
  }

  let wrapped = Number.isFinite(normalizedPos) ? normalizedPos % 1 : 0;
  if (wrapped < 0) wrapped += 1;

  const segLengths: number[] = [];
  let total = 0;
  for (let i = 0; i < pts.length - 1; i++) {
    const a = pts[i]!;
    const b = pts[i + 1]!;
    const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
    segLengths.push(len);
    total += len;
  }

  if (total <= 0) {
    const p = pts[0]!;
    return { x: p[0], y: p[1], angleDeg: 0 };
  }

  const targetDist = wrapped * total;
  let acc = 0;
  for (let i = 0; i < segLengths.length; i++) {
    const len = segLengths[i]!;
    if (acc + len >= targetDist || i === segLengths.length - 1) {
      const a = pts[i]!;
      const b = pts[i + 1]!;
      const t = len > 0 ? Math.min(1, Math.max(0, (targetDist - acc) / len)) : 0;
      const x = a[0] + (b[0] - a[0]) * t;
      const y = a[1] + (b[1] - a[1]) * t;
      return {
        x: Number(x.toFixed(2)),
        y: Number(y.toFixed(2)),
        angleDeg: computeAngleDeg(a, b),
      };
    }
    acc += len;
  }

  const first = pts[0]!;
  return { x: first[0], y: first[1], angleDeg: track.startFinish.angleDeg };
}
