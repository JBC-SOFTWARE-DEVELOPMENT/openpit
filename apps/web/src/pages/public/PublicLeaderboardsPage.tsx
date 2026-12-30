/**
 * Copyright (c) 2026 JBC Software Development LLC & OpenPit Contributors
 * SPDX-License-Identifier: MIT
 */
import { useEffect, useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { ExternalLink, Flag, Globe, Monitor, Search, Tv } from "lucide-react";
import { api } from "../../lib/api.js";
import { useVenue } from "../../lib/context.js";
import type { LeaderboardRecord } from "../../lib/types.js";
import { isHexColor, safeAssetUrl } from "../../lib/validation.js";
import { EmptyState, ErrorBanner, LoadingState, SimBadge } from "../../components/ui.js";

export function PublicLeaderboardsPage() {
  const { venue } = useVenue();
  const [boards, setBoards] = useState<LeaderboardRecord[]>([]);
  const [search, setSearch] = useState("");
  const [modeFilter, setModeFilter] = useState<"all" | "laps" | "traffic">("all");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    void api.public
      .leaderboards()
      .then((res) => {
        if (active) setBoards(res.leaderboards);
      })
      .catch((err) => {
        if (active) {
          setError(err instanceof Error ? err.message : "Failed to load leaderboards");
        }
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, []);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return boards.filter((board) => {
      if (modeFilter !== "all" && board.mode !== modeFilter) return false;
      if (!q) return true;
      return (
        board.title.toLowerCase().includes(q) ||
        board.slug.toLowerCase().includes(q) ||
        (board.filters.trackSlug ?? "").toLowerCase().includes(q) ||
        (board.filters.sim ?? "").toLowerCase().includes(q)
      );
    });
  }, [boards, search, modeFilter]);

  const primaryColor = isHexColor(venue.primaryColor) ? venue.primaryColor.trim() : "#ff3b30";
  const accentColor = isHexColor(venue.accentColor) ? venue.accentColor.trim() : "#00e5a0";
  const safeLogo = safeAssetUrl(venue.logoUrl);

  return (
    <div className="op-grid-bg min-h-screen bg-[#0a0c10] text-[#f3f5f8]">
      <header
        className="border-b border-[#273041] bg-[#0d1118]/92 px-6 py-5"
        style={{ borderTop: `4px solid ${primaryColor}` }}
      >
        <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-4">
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
              <div className="font-mono-num text-[11px] uppercase tracking-[0.2em] text-slate-400">
                {venue.name}
              </div>
              <h1 className="font-display text-4xl font-bold uppercase tracking-wide text-white leading-none">
                Public Leaderboards
              </h1>
            </div>
          </div>

          <Link
            to="/tv/live"
            className="op-btn-secondary inline-flex items-center gap-2 rounded-xl px-4 py-2.5 text-xs font-semibold uppercase tracking-wider"
          >
            <Tv className="h-4 w-4 text-emerald-400" /> Live Pit Wall TV
          </Link>
        </div>
      </header>

      <main className="mx-auto max-w-6xl space-y-6 p-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="relative w-full max-w-sm">
            <Search className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-slate-500" />
            <input
              type="search"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search boards, tracks, sims..."
              className="op-input pl-9"
            />
          </div>

          <div className="flex items-center gap-2">
            {(["all", "laps", "traffic"] as const).map((m) => (
              <button
                key={m}
                type="button"
                onClick={() => setModeFilter(m)}
                className={`rounded-lg border px-3 py-1.5 text-xs font-semibold uppercase tracking-wider ${
                  modeFilter === m
                    ? "border-white/30 bg-white/10 text-white"
                    : "border-[#273041] bg-[#12161e] text-slate-400 hover:text-white"
                }`}
              >
                {m}
              </button>
            ))}
          </div>
        </div>

        <ErrorBanner message={error} />

        {loading ? (
          <LoadingState label="Loading public leaderboards..." />
        ) : filtered.length === 0 ? (
          <EmptyState
            title="No Leaderboards Found"
            description="Boards created in the Control Room appear here automatically for drivers and lobby TVs."
          />
        ) : (
          <div className="grid grid-cols-1 gap-4 md:grid-cols-2 lg:grid-cols-3">
            {filtered.map((board) => {
              const safeLogos = board.sponsorLogos
                .map((u) => safeAssetUrl(u))
                .filter((u): u is string => u !== null);
              return (
                <article
                  key={board.id}
                  className="op-panel flex flex-col justify-between gap-4 p-5"
                >
                  <div className="space-y-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex flex-wrap items-center gap-1.5">
                        {board.filters.sim && <SimBadge sim={board.filters.sim} />}
                        <span className="rounded border border-[#273041] bg-[#161c27] px-2 py-0.5 font-mono-num text-[10px] font-semibold uppercase text-slate-300">
                          {board.mode}
                        </span>
                        <span className="rounded border border-[#273041] bg-[#161c27] px-2 py-0.5 font-mono-num text-[10px] uppercase text-slate-400">
                          {board.orientation}
                        </span>
                      </div>
                      {board.includeGlobalTimes && (
                        <span
                          className="inline-flex items-center gap-1 rounded-full border px-2 py-0.5 font-mono-num text-[10px] font-semibold"
                          style={{
                            borderColor: `${accentColor}55`,
                            color: accentColor,
                            backgroundColor: `${accentColor}15`,
                          }}
                        >
                          <Globe className="h-3 w-3" /> Global
                        </span>
                      )}
                    </div>

                    <div>
                      <h2 className="font-display text-2xl font-bold uppercase tracking-wide text-white">
                        {board.title}
                      </h2>
                      <div className="mt-1 font-mono-num text-xs text-slate-400">
                        {board.filters.trackSlug ?? "All tracks"}
                        {board.filters.carSlug ? ` • ${board.filters.carSlug}` : ""}
                      </div>
                    </div>

                    {safeLogos.length > 0 && (
                      <div className="flex flex-wrap items-center gap-2 pt-1">
                        {safeLogos.slice(0, 3).map((src, i) => (
                          <img
                            key={`${src}-${i}`}
                            src={src}
                            alt={`Partner ${i + 1}`}
                            className="h-6 max-w-[90px] rounded bg-white/5 object-contain px-1"
                          />
                        ))}
                      </div>
                    )}
                  </div>

                  <div className="flex items-center gap-2 pt-2 border-t border-[#273041]">
                    <Link
                      to={`/tv/board/${encodeURIComponent(board.slug)}`}
                      className="op-btn-primary flex-1 inline-flex items-center justify-center gap-1.5 rounded-lg px-3 py-2 text-xs uppercase tracking-wider"
                    >
                      <Monitor className="h-3.5 w-3.5" /> Open TV View
                    </Link>
                    <Link
                      to={`/tv/board/${encodeURIComponent(board.slug)}?orientation=portrait`}
                      className="op-btn-secondary inline-flex items-center gap-1 rounded-lg px-3 py-2 text-xs uppercase tracking-wider"
                      title="Open portrait TV layout"
                    >
                      <ExternalLink className="h-3.5 w-3.5" /> 9:16
                    </Link>
                  </div>
                </article>
              );
            })}
          </div>
        )}
      </main>
    </div>
  );
}
