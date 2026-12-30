/**
 * Copyright (c) 2026 JBC Software Development LLC & OpenPit Contributors
 * SPDX-License-Identifier: MIT
 */

export function formatLapTime(ms: number | null | undefined): string {
  if (ms === null || ms === undefined || !Number.isFinite(ms) || ms <= 0) {
    return "--:--.---";
  }
  const rounded = Math.round(ms);
  const minutes = Math.floor(rounded / 60_000);
  const seconds = Math.floor((rounded % 60_000) / 1_000);
  const millis = rounded % 1_000;
  return `${minutes}:${String(seconds).padStart(2, "0")}.${String(millis).padStart(3, "0")}`;
}

export function formatGap(ms: number | null | undefined): string {
  if (ms === null || ms === undefined || !Number.isFinite(ms)) {
    return "--";
  }
  if (ms <= 0) return "LEADER";
  const rounded = Math.round(ms);
  if (rounded >= 60_000) {
    const minutes = Math.floor(rounded / 60_000);
    const seconds = Math.floor((rounded % 60_000) / 1_000);
    const millis = rounded % 1_000;
    return `+${minutes}:${String(seconds).padStart(2, "0")}.${String(millis).padStart(3, "0")}`;
  }
  const seconds = Math.floor(rounded / 1_000);
  const millis = rounded % 1_000;
  return `+${seconds}.${String(millis).padStart(3, "0")}`;
}

export function formatCountdown(
  isoEnd: string | null | undefined,
  nowMs: number = Date.now(),
): string {
  if (!isoEnd) return "--:--";
  const endMs = Date.parse(isoEnd);
  if (!Number.isFinite(endMs)) return "--:--";
  const remainingSec = Math.max(0, Math.floor((endMs - nowMs) / 1_000));
  const hours = Math.floor(remainingSec / 3600);
  const mins = Math.floor((remainingSec % 3600) / 60);
  const secs = remainingSec % 60;
  if (hours > 0) {
    return `${hours}:${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")}`;
  }
  return `${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")}`;
}

export function formatRemainingMs(ms: number | null | undefined): string {
  if (ms === null || ms === undefined || !Number.isFinite(ms)) return "--:--";
  const remainingSec = Math.max(0, Math.floor(ms / 1_000));
  const mins = Math.floor(remainingSec / 60);
  const secs = remainingSec % 60;
  return `${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")}`;
}

export function formatSpeed(kmh: number | null | undefined): string {
  if (kmh === null || kmh === undefined || !Number.isFinite(kmh)) {
    return "0 km/h";
  }
  return `${Math.round(Math.max(0, kmh))} km/h`;
}

export function formatDateTime(iso: string | null | undefined): string {
  if (!iso) return "—";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleString(undefined, {
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

export function slugifyLabel(input: string, fallback = "venue"): string {
  const cleaned = input
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
  return cleaned || fallback;
}

export function normalizeApprovalSummary(approval: {
  impactSummary?: string;
  summary?: string;
}): string {
  return approval.impactSummary ?? approval.summary ?? "Pending AI action";
}
