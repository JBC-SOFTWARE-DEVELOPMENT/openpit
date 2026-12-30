/**
 * Copyright (c) 2026 JBC Software Development LLC & OpenPit Contributors
 * SPDX-License-Identifier: MIT
 */
import { useCallback, useEffect, useMemo, useState } from "react";
import { useParams, useSearchParams } from "react-router-dom";
import { Award, Globe, Radio, ShieldCheck, Trophy } from "lucide-react";
import type { LeaderboardOrientation } from "@openpit/protocol";
import { api } from "../../lib/api.js";
import { useVenue } from "../../lib/context.js";
import { formatDateTime, formatGap, formatLapTime, formatSpeed } from "../../lib/format.js";
import { QrCodeSvg } from "../../lib/qr.js";
import type { PublicLeaderboardResponse } from "../../lib/types.js";
import { isHexColor, safeAssetUrl } from "../../lib/validation.js";
import { useVenueStream } from "../../lib/ws.js";
import { ErrorBanner, LoadingState, SimBadge } from "../../components/ui.js";

function rankAccent(rank: number): string {
  if (rank === 1) return "border-l-4 border-l-amber-400 bg-amber-500/8";
  if (rank === 2) return "border-l-4 border-l-slate-300 bg-slate-300/5";
  if (rank === 3) return "border-l-4 border-l-amber-700 bg-amber-700/8";
  return "border-l-4 border-l-transparent";
}

function rankBadgeColor(rank: number): string {
  if (rank === 1) return "bg-amber-400 text-[#0a0c10]";
  if (rank === 2) return "bg-slate-200 text-[#0a0c10]";
  if (rank === 3) return "bg-amber-600 text-white";
  return "bg-[#1b212c] text-slate-300";
}

export function LeaderboardTvPage() {
  const { slug = "" } = useParams<{ slug: string }>();
  const [searchParams] = useSearchParams();
  const { venue } = useVenue();

  const [data, setData] = useState<PublicLeaderboardResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const { connected, lastLeaderboardInvalidationAt } = useVenueStream({ channel: "boards" });

  const loadBoard = useCallback(async () => {
    if (!slug) return;
    try {
      setError(null);
      const res = await api.public.leaderboard(slug);
      setData(res);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load leaderboard");
    } finally {
      setLoading(false);
    }
  }, [slug]);

  useEffect(() => {
    setLoading(true);
    void loadBoard();
  }, [loadBoard]);

  useEffect(() => {
    if (lastLeaderboardInvalidationAt > 0) {
      void loadBoard();
    }
  }, [lastLeaderboardInvalidationAt, loadBoard]);

  const board = data?.leaderboard ?? null;
  const orientationParam = searchParams.get("orientation");
  const orientation: LeaderboardOrientation =
    orientationParam === "portrait" || orientationParam === "landscape"
      ? orientationParam
      : board?.orientation ?? "landscape";
  const isPortrait = orientation === "portrait";

  const theme = board?.theme ?? {};
  const primaryColor = useMemo(() => {
    const boardPrimary = typeof theme.primaryColor === "string" ? theme.primaryColor : null;
    if (isHexColor(boardPrimary)) return boardPrimary.trim();
    if (isHexColor(venue.primaryColor)) return venue.primaryColor.trim();
    return "#ff3b30";
  }, [theme.primaryColor, venue.primaryColor]);

  const accentColor = useMemo(() => {
    const boardAccent = typeof theme.accentColor === "string" ? theme.accentColor : null;
    if (isHexColor(boardAccent)) return boardAccent.trim();
    if (isHexColor(venue.accentColor)) return venue.accentColor.trim();
    return "#00e5a0";
  }, [theme.accentColor, venue.accentColor]);

  const safeVenueLogo = safeAssetUrl(venue.logoUrl);
  const safeSponsorLogos = useMemo(() => {
    const list = board?.sponsorLogos ?? [];
    return list.map((u) => safeAssetUrl(u)).filter((u): u is string => u !== null);
  }, [board?.sponsorLogos]);

  const publicBoardUrl =
    typeof window !== "undefined"
      ? `${window.location.origin}/leaderboards`
      : "/leaderboards";

  if (loading) {
    return (
      <div className="op-grid-bg flex min-h-screen items-center justify-center bg-[#0a0c10]">
        <LoadingState label="Loading TV leaderboard..." />
      </div>
    );
  }

  if (error || !board) {
    return (
      <div className="op-grid-bg flex min-h-screen items-center justify-center bg-[#0a0c10] p-8">
        <div className="max-w-lg w-full space-y-4 text-center">
          <h1 className="font-display text-4xl font-bold uppercase tracking-wide text-white">
            Leaderboard Unavailable
          </h1>
          <ErrorBanner message={error ?? `Board "${slug}" was not found.`} />
        </div>
      </div>
    );
  }

  const isTraffic = board.mode === "traffic";
  const entries = data?.entries ?? [];

  return (
    <div
      data-testid="tv-board-root"
      data-orientation={orientation}
      className="op-grid-bg flex min-h-screen flex-col justify-between bg-[#0a0c10] text-[#f3f5f8] select-none"
      style={{
        backgroundImage: `radial-gradient(circle at 12% 0%, ${primaryColor}24 0%, transparent 45%), radial-gradient(circle at 88% 100%, ${accentColor}1c 0%, transparent 42%)`,
      }}
    >
      {/* Top Broadcast Header */}
      <header
        className={`border-b border-[#273041] bg-[#0d1118]/90 backdrop-blur-xs ${
          isPortrait ? "px-5 py-5" : "px-8 py-5"
        }`}
        style={{ borderTop: `4px solid ${primaryColor}` }}
      >
        <div
          className={`mx-auto flex max-w-[1920px] ${
            isPortrait ? "flex-col gap-4" : "items-center justify-between gap-6"
          }`}
        >
          <div className="flex items-center gap-4">
            {safeVenueLogo ? (
              <img
                src={safeVenueLogo}
                alt={venue.name}
                className="h-12 w-12 rounded-xl border border-[#273041] bg-[#12161e] object-contain p-1.5"
              />
            ) : (
              <div
                className="flex h-12 w-12 items-center justify-center rounded-xl font-display text-2xl font-bold text-white"
                style={{ backgroundColor: primaryColor }}
              >
                <Trophy className="h-6 w-6" />
              </div>
            )}
            <div>
              <div className="flex flex-wrap items-center gap-2 text-xs font-semibold uppercase tracking-[0.2em] text-slate-400">
                <span>{venue.name}</span>
                <span>•</span>
                <span>{isTraffic ? "Traffic High Scores" : "Hotlap Standings"}</span>
                {board.includeGlobalTimes && (
                  <span
                    className="inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[10px] tracking-wider"
                    style={{
                      borderColor: `${accentColor}66`,
                      color: accentColor,
                      backgroundColor: `${accentColor}18`,
                    }}
                  >
                    <Globe className="h-3 w-3" /> OpenLaps Global
                  </span>
                )}
              </div>
              <h1
                className={`font-display font-bold uppercase tracking-wide text-white ${
                  isPortrait ? "text-4xl leading-none mt-1" : "text-5xl leading-none mt-0.5"
                }`}
              >
                {board.title}
              </h1>
            </div>
          </div>

          <div className={`flex flex-wrap items-center gap-2.5 ${isPortrait ? "" : "justify-end"}`}>
            {board.filters.sim && <SimBadge sim={board.filters.sim} />}
            {board.filters.trackSlug && (
              <span className="rounded-lg border border-[#273041] bg-[#161c27] px-3 py-1 font-mono-num text-xs uppercase tracking-wider text-slate-200">
                {board.filters.trackSlug}
              </span>
            )}
            {board.filters.carSlug && (
              <span className="rounded-lg border border-[#273041] bg-[#161c27] px-3 py-1 font-mono-num text-xs text-slate-300">
                {board.filters.carSlug}
              </span>
            )}
            <span
              className={`inline-flex items-center gap-2 rounded-full border px-3 py-1 font-mono-num text-xs font-semibold uppercase tracking-widest ${
                connected
                  ? "border-emerald-500/40 bg-emerald-500/15 text-emerald-300"
                  : "border-amber-500/40 bg-amber-500/15 text-amber-300"
              }`}
            >
              <Radio className={`h-3.5 w-3.5 ${connected ? "animate-op-pulse" : ""}`} />
              {connected ? "LIVE" : "SYNCING"}
            </span>
          </div>
        </div>
      </header>

      {/* Standings Table */}
      <main className={`mx-auto w-full max-w-[1920px] flex-1 ${isPortrait ? "px-4 py-5" : "px-8 py-6"}`}>
        {entries.length === 0 ? (
          <div className="op-panel flex h-80 flex-col items-center justify-center gap-2 text-center">
            <Award className="h-10 w-10 text-slate-500" />
            <p className="font-display text-3xl font-bold uppercase tracking-wide text-slate-200">
              No Qualifying Entries Yet
            </p>
            <p className="text-sm text-slate-400">
              Set a clean {isTraffic ? "traffic run" : "lap time"} on track to appear on this board.
            </p>
          </div>
        ) : (
          <div className="overflow-hidden rounded-2xl border border-[#273041] bg-[#10141c]/95 shadow-2xl">
            <table className="w-full border-collapse text-left">
              <thead>
                <tr className="border-b border-[#273041] bg-[#151b26] font-mono-num text-[11px] font-semibold uppercase tracking-[0.18em] text-slate-400">
                  <th className="w-16 px-4 py-3 text-center">Pos</th>
                  <th className="px-4 py-3">Driver</th>
                  {!isPortrait && <th className="px-4 py-3">Car</th>}
                  <th className="px-4 py-3 text-right">{isTraffic ? "Score" : "Best Lap"}</th>
                  <th className="px-4 py-3 text-right">{isTraffic ? "Combo" : "Gap"}</th>
                  {!isPortrait && (
                    <th className="px-4 py-3 text-right">{isTraffic ? "Top Speed" : "Sectors"}</th>
                  )}
                </tr>
              </thead>
              <tbody className="divide-y divide-[#1e2636]">
                {entries.map((entry) => (
                  <tr
                    key={`${entry.rank}-${entry.driverPublicId}-${entry.recordedAt}`}
                    className={`${rankAccent(entry.rank)} transition-colors hover:bg-[#19202e]`}
                  >
                    <td className="px-4 py-3.5 text-center">
                      <span
                        className={`inline-flex h-8 w-8 items-center justify-center rounded-lg font-display text-xl font-bold tabular-nums ${rankBadgeColor(entry.rank)}`}
                      >
                        {entry.rank}
                      </span>
                    </td>
                    <td className="px-4 py-3.5">
                      <div className="flex flex-wrap items-center gap-2">
                        <span
                          className={`font-semibold text-white ${
                            isPortrait ? "text-lg" : "text-xl"
                          }`}
                        >
                          {entry.displayName}
                        </span>
                        <span className="font-mono-num text-xs text-slate-400">
                          @{entry.driverHandle}
                        </span>
                        {entry.organizationName && (
                          <span className="rounded border border-[#2f3b52] bg-[#1a2231] px-2 py-0.5 text-[10px] font-medium uppercase tracking-wider text-slate-300">
                            {entry.organizationName}
                          </span>
                        )}
                        {entry.isGlobal && (
                          <span
                            className="inline-flex items-center gap-1 rounded-full border px-2 py-0.5 font-mono-num text-[10px] font-semibold uppercase tracking-wide"
                            style={{
                              borderColor: `${accentColor}66`,
                              color: accentColor,
                              backgroundColor: `${accentColor}16`,
                            }}
                          >
                            <Globe className="h-3 w-3" />
                            <span>{entry.venueSlug ?? entry.venueName ?? "global"}</span>
                          </span>
                        )}
                        {entry.verifiedContent && !isTraffic && (
                          <ShieldCheck
                            className="h-4 w-4 text-emerald-400"
                            aria-label="Verified content"
                          />
                        )}
                      </div>
                      {isPortrait && (
                        <div className="mt-0.5 font-mono-num text-xs text-slate-400">
                          {entry.carSlug}
                        </div>
                      )}
                    </td>
                    {!isPortrait && (
                      <td className="px-4 py-3.5 font-mono-num text-sm text-slate-300">
                        <div>{entry.carSlug}</div>
                        {entry.carClass && (
                          <div className="text-[11px] uppercase tracking-wider text-slate-500">
                            {entry.carClass}
                          </div>
                        )}
                      </td>
                    )}
                    <td
                      className="px-4 py-3.5 text-right font-mono-num text-xl font-semibold tabular-nums text-white"
                      style={entry.rank === 1 ? { color: accentColor } : undefined}
                    >
                      {isTraffic
                        ? (entry.score ?? 0).toLocaleString()
                        : formatLapTime(entry.lapTimeMs)}
                    </td>
                    <td className="px-4 py-3.5 text-right font-mono-num text-sm tabular-nums text-slate-300">
                      {isTraffic ? (
                        <span className="font-semibold text-amber-300">
                          {entry.maxCombo ?? 1}x
                        </span>
                      ) : entry.rank === 1 || entry.gapMs === 0 ? (
                        <span
                          className="rounded px-2 py-0.5 text-xs font-bold tracking-wider"
                          style={{
                            color: "#0a0c10",
                            backgroundColor: accentColor,
                          }}
                        >
                          {formatGap(0)}
                        </span>
                      ) : (
                        formatGap(entry.gapMs)
                      )}
                    </td>
                    {!isPortrait && (
                      <td className="px-4 py-3.5 text-right font-mono-num text-xs tabular-nums text-slate-400">
                        {isTraffic ? (
                          <span className="text-sm text-slate-200">
                            {formatSpeed(entry.topSpeedKmh)}
                          </span>
                        ) : entry.sectorTimesMs.length > 0 ? (
                          <div className="flex justify-end gap-2">
                            {entry.sectorTimesMs.slice(0, 3).map((sMs, idx) => (
                              <span
                                key={idx}
                                className="rounded bg-[#19202e] px-2 py-0.5 text-slate-300"
                              >
                                S{idx + 1} {(sMs / 1000).toFixed(2)}
                              </span>
                            ))}
                          </div>
                        ) : (
                          "—"
                        )}
                      </td>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </main>

      {/* Sponsor Strip + QR Footer */}
      <footer
        className={`border-t border-[#273041] bg-[#0d1118]/90 ${
          isPortrait ? "px-5 py-4" : "px-8 py-4"
        }`}
      >
        <div
          className={`mx-auto flex max-w-[1920px] ${
            isPortrait ? "flex-col items-center gap-4 text-center" : "items-center justify-between gap-6"
          }`}
        >
          <div className="flex flex-wrap items-center gap-5">
            {safeSponsorLogos.length > 0 ? (
              <>
                <span className="text-[10px] font-semibold uppercase tracking-[0.22em] text-slate-500">
                  Partners
                </span>
                {safeSponsorLogos.map((src, idx) => (
                  <img
                    key={`${src}-${idx}`}
                    src={src}
                    alt={`Sponsor ${idx + 1}`}
                    className="h-9 max-w-[150px] rounded bg-white/5 object-contain px-2 py-1"
                  />
                ))}
              </>
            ) : (
              <span className="font-mono-num text-xs text-slate-500">
                Updated {formatDateTime(data?.generatedAt)}
              </span>
            )}
          </div>

          <div className="flex items-center gap-3">
            <div className={isPortrait ? "text-center" : "text-right"}>
              <div className="font-display text-lg font-bold uppercase tracking-wide text-white">
                Scan For Live Boards
              </div>
              <div className="font-mono-num text-[11px] text-slate-400">
                /tv/board/{board.slug} • {orientation.toUpperCase()}
              </div>
            </div>
            <QrCodeSvg value={publicBoardUrl} size={64} />
          </div>
        </div>
      </footer>
    </div>
  );
}
