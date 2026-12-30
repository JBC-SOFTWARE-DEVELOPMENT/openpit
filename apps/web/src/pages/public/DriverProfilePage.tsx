/**
 * Copyright (c) 2026 JBC Software Development LLC & OpenPit Contributors
 * SPDX-License-Identifier: MIT
 */
import { useEffect, useState } from "react";
import { Link, useParams } from "react-router-dom";
import { ArrowLeft, Building2, ShieldCheck, Trophy } from "lucide-react";
import { api } from "../../lib/api.js";
import { useVenue } from "../../lib/context.js";
import { formatLapTime } from "../../lib/format.js";
import { QrCodeSvg } from "../../lib/qr.js";
import type { LeaderboardQueryEntry, PublicDriverProfile } from "../../lib/types.js";
import { isHexColor } from "../../lib/validation.js";
import { EmptyState, ErrorBanner, LoadingState, SimBadge } from "../../components/ui.js";

interface PersonalBestRow {
  boardSlug: string;
  boardTitle: string;
  mode: "laps" | "traffic";
  entry: LeaderboardQueryEntry;
}

function driverInitials(name: string): string {
  const parts = name.trim().split(/\s+/);
  if (parts.length >= 2) {
    return `${parts[0]![0] ?? ""}${parts[1]![0] ?? ""}`.toUpperCase();
  }
  return name.slice(0, 2).toUpperCase() || "DR";
}

export function DriverProfilePage() {
  const { id = "" } = useParams<{ id: string }>();
  const { venue } = useVenue();

  const [driver, setDriver] = useState<PublicDriverProfile | null>(null);
  const [bests, setBests] = useState<PersonalBestRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    setLoading(true);
    setError(null);
    void (async () => {
      try {
        const res = await api.public.driver(id);
        if (!active) return;
        // Strict zero-PII projection: copy only public display fields.
        const safeDriver: PublicDriverProfile = {
          publicId: res.driver.publicId,
          displayName: res.driver.displayName,
          handle: res.driver.handle,
          passportId: res.driver.passportId ?? null,
          organizationName: res.driver.organizationName ?? null,
        };
        setDriver(safeDriver);

        // Best-effort aggregate personal bests across public leaderboards.
        try {
          const boardsRes = await api.public.leaderboards();
          const rows: PersonalBestRow[] = [];
          await Promise.all(
            boardsRes.leaderboards.slice(0, 12).map(async (board) => {
              try {
                const detail = await api.public.leaderboard(board.slug);
                const match = detail.entries.find(
                  (entry) =>
                    entry.driverPublicId === safeDriver.publicId ||
                    (safeDriver.passportId !== null &&
                      entry.passportId === safeDriver.passportId),
                );
                if (match) {
                  rows.push({
                    boardSlug: board.slug,
                    boardTitle: board.title,
                    mode: board.mode,
                    entry: match,
                  });
                }
              } catch {
                // Skip boards that fail individually.
              }
            }),
          );
          if (active) setBests(rows);
        } catch {
          if (active) setBests([]);
        }
      } catch (err) {
        if (!active) return;
        setError(err instanceof Error ? err.message : "Driver profile not found");
      } finally {
        if (active) setLoading(false);
      }
    })();

    return () => {
      active = false;
    };
  }, [id]);

  const primaryColor = isHexColor(venue.primaryColor) ? venue.primaryColor.trim() : "#ff3b30";
  const accentColor = isHexColor(venue.accentColor) ? venue.accentColor.trim() : "#00e5a0";

  if (loading) {
    return (
      <div className="op-grid-bg flex min-h-screen items-center justify-center bg-[#0a0c10]">
        <LoadingState label="Loading driver card..." />
      </div>
    );
  }

  if (error || !driver) {
    return (
      <div className="op-grid-bg flex min-h-screen items-center justify-center bg-[#0a0c10] p-6">
        <div className="op-panel w-full max-w-md space-y-4 p-6 text-center">
          <h1 className="font-display text-3xl font-bold uppercase text-white">Driver Not Found</h1>
          <ErrorBanner message={error ?? "No public driver card exists for this ID."} />
          <Link
            to="/leaderboards"
            className="op-btn-secondary inline-flex rounded-lg px-4 py-2 text-xs uppercase tracking-wider"
          >
            Back to Leaderboards
          </Link>
        </div>
      </div>
    );
  }

  const profileUrl =
    typeof window !== "undefined"
      ? `${window.location.origin}/drivers/${encodeURIComponent(driver.publicId)}`
      : `/drivers/${driver.publicId}`;

  return (
    <div className="op-grid-bg min-h-screen bg-[#0a0c10] px-4 py-8">
      <div className="mx-auto max-w-3xl space-y-6">
        <Link
          to="/leaderboards"
          className="inline-flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wider text-slate-400 hover:text-white"
        >
          <ArrowLeft className="h-3.5 w-3.5" /> Public Leaderboards
        </Link>

        {/* Zero-PII Driver Card */}
        <section
          className="op-panel flex flex-col justify-between gap-6 p-6 sm:flex-row sm:items-center"
          style={{ borderTop: `4px solid ${primaryColor}` }}
        >
          <div className="flex items-center gap-4">
            <div
              className="flex h-20 w-20 shrink-0 items-center justify-center rounded-2xl font-display text-4xl font-bold text-white shadow-xl"
              style={{ backgroundColor: primaryColor }}
            >
              {driverInitials(driver.displayName)}
            </div>
            <div className="space-y-1.5">
              <div className="font-mono-num text-[11px] uppercase tracking-[0.2em] text-slate-400">
                {venue.name} • Public Driver Card
              </div>
              <h1 className="font-display text-4xl font-bold uppercase tracking-wide text-white leading-none">
                {driver.displayName}
              </h1>
              <div className="flex flex-wrap items-center gap-2 text-xs">
                <span className="font-mono-num text-slate-300">@{driver.handle}</span>
                {driver.organizationName && (
                  <span className="inline-flex items-center gap-1 rounded-full border border-[#2f3b52] bg-[#1a2231] px-2.5 py-0.5 text-slate-200">
                    <Building2 className="h-3 w-3" /> {driver.organizationName}
                  </span>
                )}
                {driver.passportId && (
                  <span
                    className="inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 font-mono-num font-semibold"
                    style={{
                      borderColor: `${accentColor}66`,
                      color: accentColor,
                      backgroundColor: `${accentColor}16`,
                    }}
                  >
                    <ShieldCheck className="h-3.5 w-3.5" />
                    {driver.passportId}
                  </span>
                )}
              </div>
            </div>
          </div>

          <div className="flex flex-col items-center gap-1">
            <QrCodeSvg value={profileUrl} size={96} />
            <span className="font-mono-num text-[10px] text-slate-500">{driver.publicId}</span>
          </div>
        </section>

        {/* Personal Bests */}
        <section className="space-y-3">
          <div className="flex items-center gap-2">
            <Trophy className="h-5 w-5 text-amber-400" />
            <h2 className="font-display text-2xl font-bold uppercase tracking-wide text-white">
              Personal Bests
            </h2>
          </div>

          {bests.length === 0 ? (
            <EmptyState
              title="No Recorded Times Yet"
              description="Complete a valid lap or traffic run at this venue to populate your public driver card."
            />
          ) : (
            <div className="overflow-hidden rounded-xl border border-[#273041] bg-[#12161e]">
              <table className="w-full text-left text-sm">
                <thead>
                  <tr className="border-b border-[#273041] bg-[#161c27] font-mono-num text-[11px] uppercase tracking-wider text-slate-400">
                    <th className="px-4 py-3">Board</th>
                    <th className="px-4 py-3">Combo</th>
                    <th className="px-4 py-3 text-center">Rank</th>
                    <th className="px-4 py-3 text-right">Best</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#1f2736]">
                  {bests.map((row) => (
                    <tr key={row.boardSlug} className="hover:bg-[#19202e]">
                      <td className="px-4 py-3">
                        <Link
                          to={`/tv/board/${encodeURIComponent(row.boardSlug)}`}
                          className="font-semibold text-white hover:underline"
                        >
                          {row.boardTitle}
                        </Link>
                      </td>
                      <td className="px-4 py-3">
                        <div className="flex items-center gap-2">
                          <SimBadge sim={row.entry.sim} />
                          <span className="font-mono-num text-xs text-slate-300">
                            {row.entry.trackSlug} / {row.entry.carSlug}
                          </span>
                        </div>
                      </td>
                      <td className="px-4 py-3 text-center font-mono-num font-bold text-amber-300">
                        P{row.entry.rank}
                      </td>
                      <td className="px-4 py-3 text-right font-mono-num font-semibold text-emerald-400">
                        {row.mode === "traffic"
                          ? `${(row.entry.score ?? 0).toLocaleString()} pts`
                          : formatLapTime(row.entry.lapTimeMs)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      </div>
    </div>
  );
}
