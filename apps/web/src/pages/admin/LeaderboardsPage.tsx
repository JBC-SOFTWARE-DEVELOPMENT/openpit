/**
 * Copyright (c) 2026 JBC Software Development LLC & OpenPit Contributors
 * SPDX-License-Identifier: MIT
 */
import { useCallback, useEffect, useState, type FormEvent } from "react";
import { Link } from "react-router-dom";
import { SIM_IDS, type LeaderboardOrientation, type SimId } from "@openpit/protocol";
import { ExternalLink, Globe, Plus, Trash2 } from "lucide-react";
import { api } from "../../lib/api.js";
import { useToast } from "../../lib/context.js";
import { slugifyLabel } from "../../lib/format.js";
import type { LeaderboardRecord } from "../../lib/types.js";
import { isHexColor, safeAssetUrl } from "../../lib/validation.js";
import { EmptyState, ErrorBanner, LoadingState, Panel, SimBadge } from "../../components/ui.js";

export function LeaderboardsPage() {
  const { notify } = useToast();
  const [boards, setBoards] = useState<LeaderboardRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [title, setTitle] = useState("");
  const [slug, setSlug] = useState("");
  const [slugTouched, setSlugTouched] = useState(false);
  const [mode, setMode] = useState<"laps" | "traffic">("laps");
  const [orientation, setOrientation] = useState<LeaderboardOrientation>("landscape");
  const [sim, setSim] = useState<SimId | "">("");
  const [trackSlug, setTrackSlug] = useState("");
  const [primaryColor, setPrimaryColor] = useState("#ff3b30");
  const [accentColor, setAccentColor] = useState("#00e5a0");
  const [sponsorLogos, setSponsorLogos] = useState("");
  const [includeGlobalTimes, setIncludeGlobalTimes] = useState(false);
  const [maxRows, setMaxRows] = useState(15);

  const runAction = useCallback(
    async (fn: () => Promise<unknown>, successMsg: string) => {
      try {
        await fn();
        notify(successMsg, "success");
      } catch (err) {
        notify(err instanceof Error ? err.message : "Action failed", "error");
      }
    },
    [notify],
  );

  const loadBoards = useCallback(async () => {
    try {
      setError(null);
      const res = await api.leaderboards.list();
      setBoards(res.leaderboards);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load leaderboards");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadBoards();
  }, [loadBoards]);

  const handleCreate = async (e: FormEvent) => {
    e.preventDefault();
    if (!isHexColor(primaryColor) || !isHexColor(accentColor)) {
      notify("Theme colors must be valid hex values (e.g. #ff3b30).", "error");
      return;
    }
    const rawLogos = sponsorLogos
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean);
    const validatedLogos: string[] = [];
    for (const logo of rawLogos) {
      const checked = safeAssetUrl(logo);
      if (!checked) {
        notify(`Invalid sponsor logo URL: ${logo}`, "error");
        return;
      }
      validatedLogos.push(checked);
    }

    try {
      const normalizedSlug = slugifyLabel(slug || title, "board");
      await api.leaderboards.create({
        slug: normalizedSlug,
        title: title.trim(),
        mode,
        orientation,
        theme: { primaryColor: primaryColor.trim(), accentColor: accentColor.trim() },
        filters: {
          ...(sim ? { sim } : {}),
          ...(trackSlug.trim() ? { trackSlug: trackSlug.trim() } : {}),
        },
        includeGlobalTimes,
        maxRows,
        sponsorLogos: validatedLogos,
      });
      setTitle("");
      setSlug("");
      setSlugTouched(false);
      setTrackSlug("");
      setSponsorLogos("");
      notify(`Created board /tv/board/${normalizedSlug}`, "success");
      await loadBoards();
    } catch (err) {
      notify(err instanceof Error ? err.message : "Could not create leaderboard", "error");
    }
  };

  if (loading) return <LoadingState label="Loading leaderboards..." />;

  return (
    <div className="space-y-5">
      <div>
        <h1 className="font-display text-3xl font-bold uppercase tracking-wide text-white">
          Leaderboard Builder
        </h1>
        <p className="text-xs text-slate-400">
          Build custom TV boards in landscape or portrait with sponsor logos and OpenLaps Hub global times
        </p>
      </div>

      <ErrorBanner message={error} />

      <div className="grid gap-5 xl:grid-cols-3">
        <Panel title="Create Board">
          <form onSubmit={handleCreate} className="space-y-3">
            <div>
              <label className="mb-1 block text-xs font-semibold uppercase text-slate-300">Title</label>
              <input
                required
                value={title}
                onChange={(e) => {
                  const next = e.target.value;
                  setTitle(next);
                  if (!slugTouched) setSlug(slugifyLabel(next, ""));
                }}
                placeholder="GT3 Monza Fastest Laps"
                className="op-input"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-semibold uppercase text-slate-300">Slug</label>
              <input
                required
                value={slug}
                onChange={(e) => {
                  setSlugTouched(true);
                  setSlug(e.target.value);
                }}
                placeholder="gt3-monza"
                className="op-input font-mono-num"
              />
            </div>
            <div className="grid grid-cols-2 gap-2">
              <div>
                <label className="mb-1 block text-xs font-semibold uppercase text-slate-300">Mode</label>
                <select value={mode} onChange={(e) => setMode(e.target.value as "laps" | "traffic")} className="op-input">
                  <option value="laps">Hotlap Times</option>
                  <option value="traffic">Traffic Score</option>
                </select>
              </div>
              <div>
                <label className="mb-1 block text-xs font-semibold uppercase text-slate-300">Orientation</label>
                <select value={orientation} onChange={(e) => setOrientation(e.target.value as LeaderboardOrientation)} className="op-input">
                  <option value="landscape">Landscape</option>
                  <option value="portrait">Portrait</option>
                </select>
              </div>
            </div>
            <div className="grid grid-cols-2 gap-2">
              <select value={sim} onChange={(e) => setSim(e.target.value as SimId | "")} className="op-input">
                <option value="">Any Sim</option>
                {SIM_IDS.map((id) => (
                  <option key={id} value={id}>{id.toUpperCase()}</option>
                ))}
              </select>
              <input value={trackSlug} onChange={(e) => setTrackSlug(e.target.value)} placeholder="Track filter" className="op-input" />
            </div>
            <div className="grid grid-cols-2 gap-2">
              <div>
                <label className="mb-1 block text-xs font-semibold uppercase text-slate-300">Primary</label>
                <input type="color" value={primaryColor} onChange={(e) => setPrimaryColor(e.target.value)} className="h-9 w-full rounded border border-[#273041] bg-[#0e1219] p-0.5" />
              </div>
              <div>
                <label className="mb-1 block text-xs font-semibold uppercase text-slate-300">Accent</label>
                <input type="color" value={accentColor} onChange={(e) => setAccentColor(e.target.value)} className="h-9 w-full rounded border border-[#273041] bg-[#0e1219] p-0.5" />
              </div>
            </div>
            <input
              value={sponsorLogos}
              onChange={(e) => setSponsorLogos(e.target.value)}
              placeholder="Sponsor logo URLs (comma-separated)"
              className="op-input"
            />
            <div className="flex items-center justify-between gap-2">
              <label className="inline-flex cursor-pointer items-center gap-2 text-xs text-slate-200">
                <input
                  type="checkbox"
                  checked={includeGlobalTimes}
                  onChange={(e) => setIncludeGlobalTimes(e.target.checked)}
                  className="accent-[var(--op-primary)]"
                />
                Include Global Hub Times
              </label>
              <input
                type="number"
                min={1}
                max={200}
                value={maxRows}
                onChange={(e) => setMaxRows(Number(e.target.value))}
                className="op-input w-20 font-mono-num"
              />
            </div>
            <button type="submit" className="op-btn-primary inline-flex w-full items-center justify-center gap-1.5 rounded-lg py-2.5 text-xs uppercase tracking-wider">
              <Plus className="h-3.5 w-3.5" /> Create Leaderboard
            </button>
          </form>
        </Panel>

        <div className="space-y-3 xl:col-span-2">
          {boards.length === 0 ? (
            <EmptyState title="No custom leaderboards yet" description="Build your first TV display board on the left." />
          ) : (
            boards.map((board) => (
              <div key={board.id} className="op-panel p-4 flex flex-wrap items-center justify-between gap-3">
                <div>
                  <div className="flex items-center gap-2">
                    <h3 className="font-display text-xl font-bold uppercase text-white">{board.title}</h3>
                    <SimBadge sim={board.filters.sim} />
                    <span className="rounded border border-[#273041] bg-[#1b212c] px-2 py-0.5 font-mono-num text-[10px] uppercase text-slate-300">
                      {board.orientation} · {board.mode}
                    </span>
                    {board.includeGlobalTimes && (
                      <span className="inline-flex items-center gap-1 rounded bg-sky-500/15 px-2 py-0.5 text-[10px] font-semibold text-sky-300">
                        <Globe className="h-3 w-3" /> GLOBAL
                      </span>
                    )}
                  </div>
                  <p className="mt-1 font-mono-num text-xs text-slate-400">
                    /tv/board/{board.slug} · top {board.maxRows}
                  </p>
                </div>
                <div className="flex items-center gap-2">
                  <Link
                    to={`/tv/board/${encodeURIComponent(board.slug)}`}
                    className="op-btn-secondary inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs"
                  >
                    <ExternalLink className="h-3.5 w-3.5" /> Open TV
                  </Link>
                  <button
                    type="button"
                    onClick={() =>
                      void runAction(async () => {
                        await api.leaderboards.delete(board.id);
                        await loadBoards();
                      }, "Leaderboard deleted")
                    }
                    aria-label={`Delete ${board.title}`}
                    className="op-btn-secondary rounded-lg p-1.5 text-red-400 hover:text-red-300"
                  >
                    <Trash2 className="h-4 w-4" />
                  </button>
                </div>
              </div>
            ))
          )}
        </div>
      </div>
    </div>
  );
}
