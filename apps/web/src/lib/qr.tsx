/**
 * Copyright (c) 2026 JBC Software Development LLC & OpenPit Contributors
 * SPDX-License-Identifier: MIT
 */

/**
 * Lightweight zero-dependency QR Code SVG matrix generator (ISO/IEC 18004 Byte Mode, ECC Level L, Versions 1–6).
 * Keeps LAN/offline deployments completely independent of external QR image APIs.
 */

const GF_EXP = new Uint8Array(512);
const GF_LOG = new Uint8Array(256);
(() => {
  let x = 1;
  for (let i = 0; i < 255; i++) {
    GF_EXP[i] = x;
    GF_LOG[x] = i;
    x <<= 1;
    if (x & 0x100) x ^= 0x11d;
  }
  for (let i = 255; i < 512; i++) GF_EXP[i] = GF_EXP[i - 255]!;
})();

function gfMul(a: number, b: number): number {
  if (a === 0 || b === 0) return 0;
  return GF_EXP[GF_LOG[a]! + GF_LOG[b]!]!;
}

function rsGeneratorPoly(degree: number): number[] {
  let poly = [1];
  for (let i = 0; i < degree; i++) {
    const next = new Array<number>(poly.length + 1).fill(0);
    const root = GF_EXP[i]!;
    for (let j = 0; j < poly.length; j++) {
      next[j]! ^= poly[j]!;
      next[j + 1]! ^= gfMul(poly[j]!, root);
    }
    poly = next;
  }
  return poly;
}

function rsEncode(data: number[], ecCount: number): number[] {
  const gen = rsGeneratorPoly(ecCount);
  const res = new Array<number>(ecCount).fill(0);
  for (const byte of data) {
    const factor = byte ^ res[0]!;
    res.shift();
    res.push(0);
    for (let i = 0; i < ecCount; i++) {
      res[i]! ^= gfMul(gen[i + 1]!, factor);
    }
  }
  return res;
}

interface QrVersionSpec {
  version: number;
  size: number;
  dataCodewords: number;
  ecCodewords: number;
  blocks: number;
  alignment: number[];
}

// Single-block ECC-L specs for V1..V5, 2-block for V6
const VERSION_SPECS: QrVersionSpec[] = [
  { version: 1, size: 21, dataCodewords: 19, ecCodewords: 7, blocks: 1, alignment: [] },
  { version: 2, size: 25, dataCodewords: 34, ecCodewords: 10, blocks: 1, alignment: [6, 18] },
  { version: 3, size: 29, dataCodewords: 55, ecCodewords: 15, blocks: 1, alignment: [6, 22] },
  { version: 4, size: 33, dataCodewords: 80, ecCodewords: 20, blocks: 1, alignment: [6, 26] },
  { version: 5, size: 37, dataCodewords: 108, ecCodewords: 26, blocks: 1, alignment: [6, 30] },
  { version: 6, size: 41, dataCodewords: 136, ecCodewords: 18, blocks: 2, alignment: [6, 34] },
];

const FORMAT_BITS_L_MASK0 = 0x77c4; // ECC L (01), mask 0 (000), BCH + XOR 0x5412

function encodeQrMatrix(text: string): boolean[][] {
  const bytes = Array.from(new TextEncoder().encode(text));
  const spec = VERSION_SPECS.find((s) => s.dataCodewords >= bytes.length + 2) ?? VERSION_SPECS[VERSION_SPECS.length - 1]!;
  const maxBytes = spec.dataCodewords - 2;
  const payload = bytes.slice(0, maxBytes);

  const bits: number[] = [];
  const pushBits = (val: number, len: number) => {
    for (let i = len - 1; i >= 0; i--) bits.push((val >> i) & 1);
  };
  pushBits(0b0100, 4); // byte mode
  pushBits(payload.length, 8);
  for (const b of payload) pushBits(b, 8);
  pushBits(0, Math.min(4, spec.dataCodewords * 8 - bits.length));
  while (bits.length % 8 !== 0) bits.push(0);

  const codewords: number[] = [];
  for (let i = 0; i < bits.length; i += 8) {
    let cw = 0;
    for (let j = 0; j < 8; j++) cw = (cw << 1) | (bits[i + j] ?? 0);
    codewords.push(cw);
  }
  const pads = [0xec, 0x11];
  let p = 0;
  while (codewords.length < spec.dataCodewords) {
    codewords.push(pads[p++ % 2]!);
  }

  let finalBytes: number[];
  if (spec.blocks === 1) {
    finalBytes = [...codewords, ...rsEncode(codewords, spec.ecCodewords)];
  } else {
    const perBlock = spec.dataCodewords / spec.blocks;
    const dataBlocks: number[][] = [];
    const ecBlocks: number[][] = [];
    for (let b = 0; b < spec.blocks; b++) {
      const slice = codewords.slice(b * perBlock, (b + 1) * perBlock);
      dataBlocks.push(slice);
      ecBlocks.push(rsEncode(slice, spec.ecCodewords));
    }
    finalBytes = [];
    for (let i = 0; i < perBlock; i++) {
      for (let b = 0; b < spec.blocks; b++) finalBytes.push(dataBlocks[b]![i]!);
    }
    for (let i = 0; i < spec.ecCodewords; i++) {
      for (let b = 0; b < spec.blocks; b++) finalBytes.push(ecBlocks[b]![i]!);
    }
  }

  const size = spec.size;
  const mat: boolean[][] = Array.from({ length: size }, () => Array<boolean>(size).fill(false));
  const reserved: boolean[][] = Array.from({ length: size }, () => Array<boolean>(size).fill(false));

  const setMod = (r: number, c: number, val: boolean, lock = true) => {
    if (r < 0 || c < 0 || r >= size || c >= size) return;
    mat[r]![c] = val;
    if (lock) reserved[r]![c] = true;
  };

  const placeFinder = (row: number, col: number) => {
    for (let r = -1; r <= 7; r++) {
      for (let c = -1; c <= 7; c++) {
        const inOuter = r >= 0 && r <= 6 && c >= 0 && c <= 6;
        const onBorder = r === 0 || r === 6 || c === 0 || c === 6;
        const inCenter = r >= 2 && r <= 4 && c >= 2 && c <= 4;
        setMod(row + r, col + c, inOuter && (onBorder || inCenter));
      }
    }
  };
  placeFinder(0, 0);
  placeFinder(0, size - 7);
  placeFinder(size - 7, 0);

  if (spec.alignment.length >= 2) {
    const pos = spec.alignment[1]!;
    for (let r = -2; r <= 2; r++) {
      for (let c = -2; c <= 2; c++) {
        const dark = Math.max(Math.abs(r), Math.abs(c)) !== 1;
        setMod(pos + r, pos + c, dark);
      }
    }
  }

  for (let i = 8; i < size - 8; i++) {
    setMod(6, i, i % 2 === 0);
    setMod(i, 6, i % 2 === 0);
  }
  setMod(size - 8, 8, true);

  // Reserve format info strips
  for (let i = 0; i < 9; i++) {
    if (i !== 6) {
      reserved[8]![i] = true;
      reserved[i]![8] = true;
    }
  }
  for (let i = size - 8; i < size; i++) {
    reserved[8]![i] = true;
    reserved[i]![8] = true;
  }

  // Place data bits with mask 0 ((r + c) % 2 === 0)
  const stream: number[] = [];
  for (const byte of finalBytes) {
    for (let i = 7; i >= 0; i--) stream.push((byte >> i) & 1);
  }
  let bitIdx = 0;
  let upward = true;
  for (let col = size - 1; col >= 1; col -= 2) {
    if (col === 6) col--;
    for (let step = 0; step < size; step++) {
      const r = upward ? size - 1 - step : step;
      for (let dx = 0; dx < 2; dx++) {
        const c = col - dx;
        if (!reserved[r]![c]) {
          const bit = stream[bitIdx++] ?? 0;
          const masked = (r + c) % 2 === 0 ? bit ^ 1 : bit;
          mat[r]![c] = masked === 1;
        }
      }
    }
    upward = !upward;
  }

  // Write format bits
  const formatCoords1: Array<[number, number]> = [
    [8, 0], [8, 1], [8, 2], [8, 3], [8, 4], [8, 5], [8, 7], [8, 8],
    [7, 8], [5, 8], [4, 8], [3, 8], [2, 8], [1, 8], [0, 8],
  ];
  const formatCoords2: Array<[number, number]> = [
    [size - 1, 8], [size - 2, 8], [size - 3, 8], [size - 4, 8], [size - 5, 8], [size - 6, 8], [size - 7, 8],
    [8, size - 8], [8, size - 7], [8, size - 6], [8, size - 5], [8, size - 4], [8, size - 3], [8, size - 2], [8, size - 1],
  ];
  for (let i = 0; i < 15; i++) {
    const bit = ((FORMAT_BITS_L_MASK0 >> (14 - i)) & 1) === 1;
    const [r1, c1] = formatCoords1[i]!;
    const [r2, c2] = formatCoords2[i]!;
    mat[r1]![c1] = bit;
    mat[r2]![c2] = bit;
  }

  return mat;
}

export function QrCodeSvg({ value, size = 148 }: { value: string; size?: number }) {
  const matrix = encodeQrMatrix(value);
  const count = matrix.length;
  const quiet = 2;
  const total = count + quiet * 2;
  const rects: string[] = [];

  for (let r = 0; r < count; r++) {
    for (let c = 0; c < count; c++) {
      if (matrix[r]![c]) {
        rects.push(`M${c + quiet},${r + quiet}h1v1h-1z`);
      }
    }
  }

  return (
    <svg
      width={size}
      height={size}
      viewBox={`0 0 ${total} ${total}`}
      role="img"
      aria-label={`QR code for ${value}`}
      className="rounded-lg bg-white p-1"
      shapeRendering="crispEdges"
    >
      <rect width={total} height={total} fill="#ffffff" />
      <path d={rects.join("")} fill="#0a0c10" />
    </svg>
  );
}
