/**
 * Copyright (c) 2026 JBC Software Development LLC & OpenPit Contributors
 * SPDX-License-Identifier: MIT
 */
import { useEffect, useMemo, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { AlertTriangle, Flag, Heart, Radio, Trophy } from "lucide-react";
import type { IncidentEvent, TelemetryFrame } from "@openpit/protocol";
import { api, getKioskToken, getRigToken } from "../../lib/api.js";
import { useVenue } from "../../lib/context.js";
import { formatGap, formatLapTime, formatSpeed } from "../../lib/format.js";
import { QrCodeSvg } from "../../lib/qr.js";
import {
  getTrackDefinition,
  samplePointOnSpline,
  TRACK_VIEWBOX,
} from "../../lib/track-map.js";
import type { AdminRig, LeaderboardRecord } from "../../lib/types.js";
import { isHexColor, safeAssetUrl } from "../../lib/validation.js";
import { useVenueStream } from "../../lib/ws.js";
import { SimBadge } from "../../components/ui.js";

const RIG_COLORS = [
  "#ff3b30",
  "#00e5a0",
  "#38bdf8",
  "#f59e0b",
  "#a855f7",
  "#fb7185",
  "#22d3ee",
  "#84cc16",
] as const;

function colorForRig(rigId: string, index: number): string {
  const m = /(\d+)$/.exec(rigId);
  if (m) {
    const n = Number.parseInt(m[1]!, 10);
    if (Number.isInteger(n) && n > 0) {
      return RIG_COLORS[(n - 1) % RIG_COLORS.length]!;
    }
  }
  return RIG_COLORS[index % RIG_COLORS.length]!;
}

function initialsForRig(rigId: string, rigName?: string): string {
  if (rigName) {
    const words = rigName.trim().split(/\s+/);
    if (words.length >= 2) {
      return `${words[0]![0] ?? ""}${words[1]![0] ?? ""}`.toUpperCase();
    }
    if (words[0]) {
      return words[0].slice(0, 3).toUpperCase();
    }
  }
  const m = /(\d+)$/.exec(rigId);
  if (m) return `R${m[1]}`;
  return rigId.slice(0, 3).toUpperCase();
}

function formatGear(gear: number): string {
  if (gear < 0) return "R";
  if (gear === 0) return "N";
  return String(gear);
}

function incidentLabel(type: IncidentEvent["type"]): string {
  switch (type) {
    case "off_track":
      return "OFF TRACK";
    case "cut":
      return "CUT";
    case "collision":
      return "COLLISION";
    case "spin":
      return "SPIN";
    case "pit_speeding":
      return "PIT SPEED";
    case "wrong_way":
      return "WRONG WAY";
    default:
      return "INCIDENT";
  }
}

interface TowerEntry {
  rigId: string;
  label: string;
  initials: string;
  color: string;
  frame: TelemetryFrame;
  score: number | null;
  combo: number | null;
  livesRemaining: number | null;
  gapMs: number | null;
}

export function LiveTrackTvPage() {
  const [searchParams] = useSearchParams();
  const sessionId = searchParams.get("sessionId") ?? undefined;
  const zone = searchParams.get("zone") ?? undefined;
  const [urlToken] = useState<string | null>(() => searchParams.get("token"));

  const { venue } = useVenue();
  const [initialRigs, setInitialRigs] = useState<Record<string, AdminRig>>({});
  const [publicBoards, setPublicBoards] = useState<LeaderboardRecord[]>([]);
  const [dismissedIncidentKey, setDismissedIncidentKey] = useState<string | null>(null);

  useEffect(() => {
    if (typeof window === "undefined") return;
    const url = new URL(window.location.href);
    if (url.searchParams.has("token")) {
      url.searchParams.delete("token");
      window.history.replaceState(window.history.state, "", `${url.pathname}${url.search}${url.hash}`);
    }
  }, []);

  const authToken = urlToken ?? getRigToken() ?? getKioskToken() ?? null;
  const stream = useVenueStream({
    channel: "all",
    sessionId,
    zone,
    token: authToken,
  });

  useEffect(() => {
    void api.public
      .leaderboards()
      .then((res) => setPublicBoards(res.leaderboards))
      .catch(() => {});
  }, []);

  useEffect(() => {
    // Hydrate rig labels when TV runs with an authenticated token (avoids 401 console noise on public TVs).
    if (!authToken) return;
    const headers: Record<string, string> = {
      Authorization: `Bearer ${authToken}`,
    };
    const qs = zone ? `?zone=${encodeURIComponent(zone)}` : "";
    void fetch(`/api/v1/rigs${qs}`, { credentials: "include", headers })
      .then(async (res) => {
        if (!res.ok) return;
        const payload = (await res.json()) as { rigs?: AdminRig[] };
        const map: Record<string, AdminRig> = {};
        for (const r of payload.rigs ?? []) map[r.id] = r;
        setInitialRigs(map);
      })
      .catch(() => {});
  }, [authToken, zone]);

  const primaryColor = isHexColor(venue.primaryColor) ? venue.primaryColor.trim() : "#ff3b30";
  const accentColor = isHexColor(venue.accentColor) ? venue.accentColor.trim() : "#00e5a0";
  const safeLogo = safeAssetUrl(venue.logoUrl);

  const sponsorLogos = useMemo(() => {
    const urls = publicBoards.flatMap((b) => b.sponsorLogos);
    return [...new Set(urls.map((u) => safeAssetUrl(u)).filter((u): u is string => u !== null))].slice(0, 6);
  }, [publicBoards]);

  const activeEntries = useMemo<TowerEntry[]>(() => {
    const frames = Object.values(stream.telemetryByRig);
    if (frames.length === 0) return [];

    const hasTraffic = Object.keys(stream.trafficByRig).length > 0;
    const rows = frames.map((frame, idx) => {
      const rigMeta = stream.latestRigs[frame.rigId] ?? initialRigs[frame.rigId];
      const traffic = stream.trafficByRig[frame.rigId];
      const label = rigMeta?.name ?? frame.rigId.toUpperCase();
      return {
        rigId: frame.rigId,
        label,
        initials: initialsForRig(frame.rigId, rigMeta?.name),
        color: colorForRig(frame.rigId, idx),
        frame,
        score: traffic ? traffic.totalScore : null,
        combo: traffic ? traffic.combo : null,
        livesRemaining: traffic ? traffic.livesRemaining : null,
        gapMs: null as number | null,
      };
    });

    rows.sort((a, b) => {
      if (hasTraffic && (a.score !== null || b.score !== null)) {
        return (b.score ?? 0) - (a.score ?? 0);
      }
      if (b.frame.lapNumber !== a.frame.lapNumber) {
        return b.frame.lapNumber - a.frame.lapNumber;
      }
      return b.frame.normalizedSplinePos - a.frame.normalizedSplinePos;
    });

    const fastestBestMs = rows.reduce<number>((min, r) => {
      const candidate = r.frame.bestLapMs;
      if (candidate !== null && candidate !== undefined && candidate > 0) {
        return Math.min(min, candidate);
      }
      return min;
    }, Number.POSITIVE_INFINITY);
    if (Number.isFinite(fastestBestMs)) {
      for (const entry of rows) {
        const candidate = entry.frame.bestLapMs;
        if (candidate !== null && candidate !== undefined && candidate > 0) {
          entry.gapMs = candidate - fastestBestMs;
        }
      }
    }
    return rows;
  }, [stream.telemetryByRig, stream.trafficByRig, stream.latestRigs, initialRigs]);

  const activeTrackSlug = activeEntries[0]?.frame.trackSlug ?? "monza";
  const track = useMemo(() => getTrackDefinition(activeTrackSlug), [activeTrackSlug]);

  const latestIncident = stream.recentIncidents[0] ?? null;
  const incidentKey = latestIncident
    ? latestIncident.id ?? `${latestIncident.rigId}-${latestIncident.type}-${latestIncident.timestampMs}`
    : null;
  const visibleIncident =
    latestIncident && incidentKey && incidentKey !== dismissedIncidentKey
      ? latestIncident
      : null;

  useEffect(() => {
    if (!incidentKey) return;
    const timer = window.setTimeout(() => {
      setDismissedIncidentKey(incidentKey);
    }, 10_000);
    return () => window.clearTimeout(timer);
  }, [incidentKey]);

  const publicBoardsUrl =
    typeof window !== "undefined" ? `${window.location.origin}/leaderboards` : "/leaderboards";

  return (
    <div
      className="op-grid-bg flex min-h-screen flex-col bg-[#0a0c10] text-[#f3f5f8] select-none"
      style={{
        backgroundImage: `radial-gradient(circle at 8% 0%, ${primaryColor}20 0%, transparent 40%), radial-gradient(circle at 92% 98%, ${accentColor}16 0%, transparent 38%)`,
      }}
    >
      {/* Broadcast Top Bar */}
      <header
        className="border-b border-[#273041] bg-[#0d1118]/92 px-6 py-4 backdrop-blur-xs"
        style={{ borderTop: `4px solid ${primaryColor}` }}
      >
        <div className="mx-auto flex max-w-[1920px] flex-wrap items-center justify-between gap-4">
          <div className="flex items-center gap-3.5">
            {safeLogo ? (
              <img
                src={safeLogo}
                alt={venue.name}
                className="h-11 w-11 rounded-xl border border-[#273041] bg-[#12161e] object-contain p-1"
              />
            ) : (
              <div
                className="flex h-11 w-11 items-center justify-center rounded-xl text-white"
                style={{ backgroundColor: primaryColor }}
              >
                <Flag className="h-5 w-5" />
              </div>
            )}
            <div>
              <div className="text-[11px] font-semibold uppercase tracking-[0.2em] text-slate-400">
                {venue.name} • Pit Wall Race Control
              </div>
              <h1 className="font-display text-3xl font-bold uppercase tracking-wide text-white leading-none">
                {activeEntries.length > 0 ? track.name : "Live Track Display"}
              </h1>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            {activeEntries[0]?.frame.sim && <SimBadge sim={activeEntries[0].frame.sim} />}
            {zone && (
              <span className="rounded-lg border border-[#273041] bg-[#161c27] px-2.5 py-1 font-mono-num text-xs uppercase tracking-wider text-slate-300">
                Zone: {zone}
              </span>
            )}
            {sessionId && (
              <span className="rounded-lg border border-[#273041] bg-[#161c27] px-2.5 py-1 font-mono-num text-xs text-slate-300">
                Session: {sessionId.slice(0, 12)}
              </span>
            )}
            <span
              className={`inline-flex items-center gap-2 rounded-full border px-3 py-1 font-mono-num text-xs font-semibold uppercase tracking-widest ${
                stream.connected
                  ? "border-emerald-500/40 bg-emerald-500/15 text-emerald-300"
                  : "border-amber-500/40 bg-amber-500/15 text-amber-300"
              }`}
            >
              <Radio className={`h-3.5 w-3.5 ${stream.connected ? "animate-op-pulse" : ""}`} />
              {stream.connected ? "LIVE" : "RECONNECTING"}
            </span>
          </div>
        </div>
      </header>

      {/* Incident / Cut Alert Banner */}
      {visibleIncident && (
        <div
          role="status"
          aria-live="assertive"
          className="border-b border-amber-500/50 bg-amber-500/15 px-6 py-2.5"
        >
          <div className="mx-auto flex max-w-[1920px] items-center justify-between gap-4">
            <div className="flex items-center gap-3">
              <span className="inline-flex items-center gap-1.5 rounded bg-amber-400 px-2.5 py-0.5 font-mono-num text-xs font-bold uppercase tracking-wider text-[#0a0c10]">
                <AlertTriangle className="h-3.5 w-3.5" />
                {incidentLabel(visibleIncident.type)}
              </span>
              <span className="font-semibold text-amber-100">
                {stream.latestRigs[visibleIncident.rigId]?.name ??
                  initialRigs[visibleIncident.rigId]?.name ??
                  visibleIncident.rigId.toUpperCase()}
              </span>
              {visibleIncident.message && (
                <span className="text-sm text-amber-200/90">{visibleIncident.message}</span>
              )}
            </div>
            {visibleIncident.speedKmh !== undefined && (
              <span className="font-mono-num text-xs text-amber-200">
                {formatSpeed(visibleIncident.speedKmh)}
              </span>
            )}
          </div>
        </div>
      )}

      {/* Main Content */}
      <main className="mx-auto flex w-full max-w-[1920px] flex-1 flex-col p-6">
        {activeEntries.length === 0 ? (
          /* Podium / Idle Rotation Screen */
          <div className="grid flex-1 grid-cols-1 gap-6 lg:grid-cols-12">
            <section className="op-panel flex flex-col items-center justify-center p-10 text-center lg:col-span-8">
              <Trophy className="h-14 w-14 text-amber-400" />
              <h2 className="mt-4 font-display text-6xl font-bold uppercase tracking-wide text-white">
                Track Clear
              </h2>
              <p className="mt-2 max-w-xl text-base text-slate-400">
                Waiting for rigs to hit the circuit. Live car markers, timing tower, and incident
                alerts appear automatically the moment a session begins.
              </p>

              {stream.recentLaps.length > 0 && (
                <div className="mt-8 w-full max-w-xl overflow-hidden rounded-xl border border-[#273041] bg-[#0e1218] text-left">
                  <div className="border-b border-[#273041] px-4 py-2 font-mono-num text-[11px] font-semibold uppercase tracking-widest text-slate-400">
                    Recent Session Laps
                  </div>
                  <div className="divide-y divide-[#1f2736]">
                    {stream.recentLaps.slice(0, 5).map((lap) => (
                      <div
                        key={lap.id}
                        className="flex items-center justify-between px-4 py-2.5 text-sm"
                      >
                        <div className="flex items-center gap-3">
                          <span className="font-mono-num text-xs text-slate-400">
                            {lap.rigId.toUpperCase()}
                          </span>
                          <span className="text-slate-200">{lap.carSlug}</span>
                        </div>
                        <span className="font-mono-num font-semibold text-white">
                          {formatLapTime(lap.lapTimeMs)}
                        </span>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {sponsorLogos.length > 0 && (
                <div className="mt-8 flex flex-wrap items-center justify-center gap-6">
                  {sponsorLogos.map((src, idx) => (
                    <img
                      key={`${src}-${idx}`}
                      src={src}
                      alt={`Sponsor ${idx + 1}`}
                      className="h-10 max-w-[160px] rounded bg-white/5 object-contain px-2 py-1"
                    />
                  ))}
                </div>
              )}
            </section>

            <aside className="op-panel flex flex-col items-center justify-between gap-6 p-8 text-center lg:col-span-4">
              <div className="space-y-2">
                <div className="font-mono-num text-xs uppercase tracking-[0.2em] text-slate-400">
                  Public Boards
                </div>
                <h3 className="font-display text-3xl font-bold uppercase tracking-wide text-white">
                  Scan To Track Times
                </h3>
                <p className="text-sm text-slate-400">
                  View live venue leaderboards and driver cards right from your phone.
                </p>
              </div>
              <QrCodeSvg value={publicBoardsUrl} size={184} />
              <div className="w-full space-y-2 text-left">
                {publicBoards.slice(0, 3).map((b) => (
                  <div
                    key={b.id}
                    className="flex items-center justify-between rounded-lg border border-[#273041] bg-[#0e1218] px-3 py-2 text-xs"
                  >
                    <span className="font-semibold text-slate-200">{b.title}</span>
                    <span className="font-mono-num uppercase text-slate-400">{b.mode}</span>
                  </div>
                ))}
              </div>
            </aside>
          </div>
        ) : (
          /* Active Live Track Map + Timing Tower */
          <div className="grid flex-1 grid-cols-1 gap-6 xl:grid-cols-12">
            {/* SVG Track Map */}
            <section className="op-panel relative flex flex-col overflow-hidden p-4 xl:col-span-7">
              <div className="mb-2 flex items-center justify-between px-2">
                <div className="flex items-center gap-3">
                  <span className="font-display text-2xl font-bold uppercase tracking-wide text-white">
                    {track.name}
                  </span>
                  <span className="rounded border border-[#273041] bg-[#161c27] px-2 py-0.5 font-mono-num text-[11px] uppercase text-slate-400">
                    {track.layout} • {(track.lengthMeters / 1000).toFixed(2)} km
                  </span>
                </div>
                <span className="font-mono-num text-xs text-slate-400">
                  {activeEntries.length} Active {activeEntries.length === 1 ? "Car" : "Cars"}
                </span>
              </div>

              <div className="flex flex-1 items-center justify-center rounded-xl border border-[#1f2736] bg-[#0b0e14] p-2">
                <svg
                  data-testid="live-track-svg"
                  viewBox={`0 0 ${TRACK_VIEWBOX.width} ${TRACK_VIEWBOX.height}`}
                  className="h-full max-h-[68vh] w-full"
                  role="img"
                  aria-label={`Live track map for ${track.name}`}
                >
                  {/* Track glow */}
                  <path
                    d={track.svgPath}
                    fill="none"
                    stroke={accentColor}
                    strokeOpacity={0.1}
                    strokeWidth={34}
                    strokeLinejoin="round"
                    strokeLinecap="round"
                  />
                  {/* Outer kerb border */}
                  <path
                    d={track.svgPath}
                    fill="none"
                    stroke="#334155"
                    strokeWidth={22}
                    strokeLinejoin="round"
                    strokeLinecap="round"
                  />
                  {/* Asphalt surface */}
                  <path
                    d={track.svgPath}
                    fill="none"
                    stroke="#111827"
                    strokeWidth={15}
                    strokeLinejoin="round"
                    strokeLinecap="round"
                  />
                  {/* Center racing line */}
                  <path
                    d={track.svgPath}
                    fill="none"
                    stroke="#64748b"
                    strokeOpacity={0.5}
                    strokeWidth={1.5}
                    strokeDasharray="8 8"
                    strokeLinejoin="round"
                  />

                  {/* Start / Finish Checkered Line */}
                  <g
                    transform={`translate(${track.startFinish.x}, ${track.startFinish.y}) rotate(${track.startFinish.angleDeg})`}
                  >
                    <rect x={-4} y={-16} width={8} height={32} rx={1} fill="#ffffff" />
                    <rect x={-4} y={-16} width={4} height={8} fill="#0a0c10" />
                    <rect x={0} y={-8} width={4} height={8} fill="#0a0c10" />
                    <rect x={-4} y={0} width={4} height={8} fill="#0a0c10" />
                    <rect x={0} y={8} width={4} height={8} fill="#0a0c10" />
                  </g>

                  {/* Animated Car Markers */}
                  {activeEntries.map((entry, idx) => {
                    const pos = samplePointOnSpline(
                      entry.frame.trackSlug || activeTrackSlug,
                      entry.frame.normalizedSplinePos,
                    );
                    const isLeader = idx === 0;
                    return (
                      <g
                        key={entry.rigId}
                        data-testid={`car-marker-${entry.rigId}`}
                        transform={`translate(${pos.x}, ${pos.y})`}
                        style={{ transition: "transform 160ms linear" }}
                      >
                        {isLeader && (
                          <circle
                            r={23}
                            fill="none"
                            stroke="#fbbf24"
                            strokeWidth={2.5}
                            strokeOpacity={0.85}
                          />
                        )}
                        <circle
                          r={16}
                          fill={entry.color}
                          stroke="#0a0c10"
                          strokeWidth={3}
                        />
                        <text
                          y={4}
                          textAnchor="middle"
                          fontSize={10}
                          fontWeight={700}
                          fill="#ffffff"
                          style={{ fontFamily: "var(--font-mono)" }}
                        >
                          {entry.initials}
                        </text>
                      </g>
                    );
                  })}
                </svg>
              </div>
            </section>

            {/* Live Timing Tower */}
            <section className="op-panel flex flex-col overflow-hidden xl:col-span-5">
              <div className="flex items-center justify-between border-b border-[#273041] bg-[#141a24] px-4 py-3">
                <h2 className="font-display text-2xl font-bold uppercase tracking-wide text-white">
                  Live Timing Tower
                </h2>
                <span className="font-mono-num text-[11px] uppercase tracking-widest text-slate-400">
                  Gap • Best • Speed
                </span>
              </div>

              <div className="flex-1 divide-y divide-[#1f2736] overflow-y-auto">
                {activeEntries.map((entry, idx) => {
                  const totalLives =
                    entry.livesRemaining !== null ? Math.max(3, entry.livesRemaining) : 0;
                  return (
                    <div
                      key={entry.rigId}
                      className={`px-4 py-3.5 ${idx === 0 ? "bg-amber-500/8" : "bg-transparent"}`}
                    >
                      <div className="flex items-center justify-between gap-3">
                        <div className="flex items-center gap-3">
                          <span
                            className={`inline-flex h-7 w-7 items-center justify-center rounded-md font-display text-lg font-bold ${
                              idx === 0
                                ? "bg-amber-400 text-[#0a0c10]"
                                : "bg-[#1b212c] text-slate-200"
                            }`}
                          >
                            {idx + 1}
                          </span>
                          <span
                            className="h-3 w-3 rounded-full shrink-0"
                            style={{ backgroundColor: entry.color }}
                          />
                          <div>
                            <div className="flex items-center gap-2">
                              <span className="font-semibold text-white">{entry.label}</span>
                              {entry.frame.inPit && (
                                <span className="rounded bg-sky-500/20 px-1.5 py-0.5 font-mono-num text-[10px] font-semibold uppercase text-sky-300">
                                  PIT
                                </span>
                              )}
                              {!entry.frame.isValidLap && (
                                <span className="rounded bg-red-500/20 px-1.5 py-0.5 font-mono-num text-[10px] font-semibold uppercase text-red-300">
                                  INVALID
                                </span>
                              )}
                            </div>
                            <div className="font-mono-num text-[11px] text-slate-400">
                              L{entry.frame.lapNumber} • {entry.frame.carSlug}
                            </div>
                          </div>
                        </div>

                        <div className="text-right font-mono-num">
                          <div className="text-base font-semibold text-white tabular-nums">
                            {entry.score !== null
                              ? `${entry.score.toLocaleString()} pts`
                              : formatLapTime(entry.frame.bestLapMs ?? entry.frame.lastLapMs)}
                          </div>
                          <div className="text-[11px] text-slate-400 tabular-nums">
                            {entry.score !== null
                              ? `${entry.combo ?? 1}x combo`
                              : entry.gapMs !== null
                                ? formatGap(entry.gapMs)
                                : `Last ${formatLapTime(entry.frame.lastLapMs)}`}
                          </div>
                        </div>
                      </div>

                      <div className="mt-2.5 flex flex-wrap items-center justify-between gap-2 font-mono-num text-xs text-slate-300">
                        <div className="flex items-center gap-3">
                          <span className="rounded bg-[#1a2231] px-2 py-0.5 font-semibold text-white tabular-nums">
                            {formatSpeed(entry.frame.speedKmh)}
                          </span>
                          <span className="rounded bg-[#1a2231] px-2 py-0.5 text-slate-200">
                            G{formatGear(entry.frame.gear)}
                          </span>
                          <span className="text-slate-400 tabular-nums">
                            Cur {formatLapTime(entry.frame.currentLapMs)}
                          </span>
                        </div>

                        {entry.livesRemaining !== null && (
                          <div
                            data-testid={`traffic-lives-${entry.rigId}`}
                            data-lives={String(entry.livesRemaining)}
                            className="flex items-center gap-1"
                            aria-label={`${entry.livesRemaining} lives remaining`}
                          >
                            {Array.from({ length: totalLives }).map((_, hIdx) => {
                              const alive = hIdx < entry.livesRemaining!;
                              return (
                                <Heart
                                  key={hIdx}
                                  className={`h-4 w-4 ${
                                    alive
                                      ? "fill-rose-500 text-rose-500"
                                      : "fill-transparent text-slate-600"
                                  }`}
                                />
                              );
                            })}
                          </div>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            </section>
          </div>
        )}
      </main>
    </div>
  );
}
