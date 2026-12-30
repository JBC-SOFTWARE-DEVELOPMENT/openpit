/**
 * Copyright (c) 2026 JBC Software Development LLC & OpenPit Contributors
 * SPDX-License-Identifier: MIT
 */
import { useCallback, useEffect, useState, type FormEvent } from "react";
import { SIM_IDS, type LeagueFormat, type SimId } from "@openpit/protocol";
import {
  CheckCircle2,
  ChevronRight,
  Flag,
  Plus,
  Rocket,
  Split,
  Trash2,
  Trophy,
} from "lucide-react";
import { api } from "../../lib/api.js";
import { useToast } from "../../lib/context.js";
import { formatDateTime, formatLapTime } from "../../lib/format.js";
import type {
  AdminRig,
  ChallengeRecord,
  DriverRecord,
  LeagueEntryRecord,
  LeagueRecord,
  LeagueRoundRecord,
  LeagueStandingRow,
} from "../../lib/types.js";
import { EmptyState, ErrorBanner, LoadingState, Panel, SimBadge } from "../../components/ui.js";

const LEAGUE_FORMATS: LeagueFormat[] = [
  "classic",
  "sprint_feature",
  "double_header",
  "heats_mains",
  "custom",
];

export function CompetitionsPage() {
  const { notify } = useToast();
  const [tab, setTab] = useState<"challenges" | "leagues">("challenges");
  const [challenges, setChallenges] = useState<ChallengeRecord[]>([]);
  const [leagues, setLeagues] = useState<LeagueRecord[]>([]);
  const [rigs, setRigs] = useState<AdminRig[]>([]);
  const [drivers, setDrivers] = useState<DriverRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  // Challenge builder
  const [cTitle, setCTitle] = useState("");
  const [cSim, setCSim] = useState<SimId>("ac");
  const [cTrack, setCTrack] = useState("monza");
  const [cCar, setCCar] = useState("ks_ferrari_488_gt3");
  const [cScope, setCScope] = useState<"venue" | "remote" | "both">("both");
  const [cPrizes, setCPrizes] = useState("");
  const [sendRigIds, setSendRigIds] = useState<string[]>([]);

  // League builder & detail
  const [lName, setLName] = useState("");
  const [lSim, setLSim] = useState<SimId>("ac");
  const [lFormat, setLFormat] = useState<LeagueFormat>("classic");
  const [selectedLeagueId, setSelectedLeagueId] = useState<string | null>(null);
  const [leagueDetail, setLeagueDetail] = useState<{
    league: LeagueRecord;
    entries: LeagueEntryRecord[];
    rounds: LeagueRoundRecord[];
    standings: LeagueStandingRow[];
  } | null>(null);
  const [regDriverId, setRegDriverId] = useState("");
  const [roundName, setRoundName] = useState("");
  const [roundTrack, setRoundTrack] = useState("spa");

  // Penalty / DQ editor
  const [resRoundId, setResRoundId] = useState("");
  const [resDriverId, setResDriverId] = useState("");
  const [resPos, setResPos] = useState(1);
  const [resPenalty, setResPenalty] = useState(0);
  const [resDq, setResDq] = useState(false);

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

  const loadAll = useCallback(async () => {
    try {
      setError(null);
      const [cRes, lRes, rRes, dRes] = await Promise.all([
        api.challenges.list(),
        api.leagues.list(),
        api.rigs.list(),
        api.drivers.list(),
      ]);
      setChallenges(cRes.challenges);
      setLeagues(lRes.leagues);
      setRigs(rRes.rigs);
      setDrivers(dRes.drivers);
      if (rRes.rigs.length > 0) {
        setSendRigIds((prev) => (prev.length > 0 ? prev : rRes.rigs.map((r) => r.id)));
      }
      if (lRes.leagues.length > 0) {
        setSelectedLeagueId((prev) => prev ?? lRes.leagues[0]!.id);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load competitions");
    } finally {
      setLoading(false);
    }
  }, []);

  const loadLeague = useCallback(
    async (id: string) => {
      try {
        const detail = await api.leagues.get(id);
        setLeagueDetail(detail);
        setResRoundId((prev) =>
          detail.rounds.some((r) => r.id === prev) ? prev : (detail.rounds[0]?.id ?? ""),
        );
      } catch (err) {
        notify(err instanceof Error ? err.message : "Failed to load league details", "error");
      }
    },
    [notify],
  );

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  useEffect(() => {
    if (selectedLeagueId) void loadLeague(selectedLeagueId);
  }, [selectedLeagueId, loadLeague]);

  const handleCreateChallenge = async (e: FormEvent) => {
    e.preventDefault();
    try {
      const now = new Date();
      const ends = new Date(now.getTime() + 7 * 86_400_000);
      await api.challenges.create({
        title: cTitle.trim(),
        sim: cSim,
        trackSlug: cTrack.trim(),
        carSlug: cCar.trim(),
        startsAt: now.toISOString(),
        endsAt: ends.toISOString(),
        accessScope: cScope,
        prizesText: cPrizes.trim() || null,
      });
      setCTitle("");
      setCPrizes("");
      notify("Challenge created", "success");
      await loadAll();
    } catch (err) {
      notify(err instanceof Error ? err.message : "Could not create challenge", "error");
    }
  };

  const handleCreateLeague = async (e: FormEvent) => {
    e.preventDefault();
    try {
      const res = await api.leagues.create({
        name: lName.trim(),
        sim: lSim,
        format: lFormat,
      });
      setLName("");
      setSelectedLeagueId(res.league.id);
      notify(`Created league "${res.league.name}"`, "success");
      await loadAll();
    } catch (err) {
      notify(err instanceof Error ? err.message : "Could not create league", "error");
    }
  };

  const handleRecordResult = async (e: FormEvent) => {
    e.preventDefault();
    if (!leagueDetail || !resRoundId || !resDriverId) return;
    try {
      await api.leagues.recordResult(leagueDetail.league.id, resRoundId, {
        driverId: resDriverId,
        position: resPos,
        penaltySeconds: resPenalty,
        disqualified: resDq,
      });
      notify("Result & penalty saved", "success");
      await loadLeague(leagueDetail.league.id);
    } catch (err) {
      notify(err instanceof Error ? err.message : "Failed to save result", "error");
    }
  };

  if (loading) return <LoadingState label="Loading competitions..." />;

  const driverName = (id: string) => drivers.find((d) => d.id === id)?.displayName ?? id.slice(0, 8);

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="font-display text-3xl font-bold uppercase tracking-wide text-white">
            Competitions
          </h1>
          <p className="text-xs text-slate-400">
            Hotlap Challenges and full Multi-Round League management
          </p>
        </div>
        <div className="inline-flex rounded-lg border border-[#273041] bg-[#0e1218] p-1">
          {(["challenges", "leagues"] as const).map((t) => (
            <button
              key={t}
              type="button"
              onClick={() => setTab(t)}
              className={`rounded-md px-4 py-1.5 text-xs font-semibold uppercase tracking-wider ${
                tab === t ? "bg-[var(--op-primary)] text-white" : "text-slate-400 hover:text-white"
              }`}
            >
              {t}
            </button>
          ))}
        </div>
      </div>

      <ErrorBanner message={error} />

      {tab === "challenges" ? (
        <div className="grid gap-5 xl:grid-cols-3">
          <Panel title="New Challenge">
            <form onSubmit={handleCreateChallenge} className="space-y-3">
              <input
                required
                value={cTitle}
                onChange={(e) => setCTitle(e.target.value)}
                placeholder="Miami Sunset Hotlap"
                className="op-input"
              />
              <div className="grid grid-cols-2 gap-2">
                <select value={cSim} onChange={(e) => setCSim(e.target.value as SimId)} className="op-input">
                  {SIM_IDS.map((id) => (
                    <option key={id} value={id}>{id.toUpperCase()}</option>
                  ))}
                </select>
                <select
                  value={cScope}
                  onChange={(e) => setCScope(e.target.value as "venue" | "remote" | "both")}
                  className="op-input"
                >
                  <option value="both">Venue + Remote</option>
                  <option value="venue">Venue Only</option>
                  <option value="remote">Remote Only</option>
                </select>
              </div>
              <input value={cTrack} onChange={(e) => setCTrack(e.target.value)} placeholder="Track slug" className="op-input" />
              <input value={cCar} onChange={(e) => setCCar(e.target.value)} placeholder="Car slug" className="op-input" />
              <input value={cPrizes} onChange={(e) => setCPrizes(e.target.value)} placeholder="Prizes (optional)" className="op-input" />
              <button type="submit" className="op-btn-primary inline-flex w-full items-center justify-center gap-1.5 rounded-lg px-4 py-2 text-xs uppercase tracking-wider">
                <Plus className="h-3.5 w-3.5" /> Create Challenge
              </button>
            </form>
          </Panel>

          <div className="space-y-3 xl:col-span-2">
            {challenges.length === 0 ? (
              <EmptyState title="No challenges yet" description="Create a time-attack challenge to send rigs in." />
            ) : (
              challenges.map((ch) => (
                <div key={ch.id} className="op-panel p-4 flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <div className="flex items-center gap-2">
                      <Flag className="h-4 w-4 text-[var(--op-primary)]" />
                      <h3 className="font-display text-xl font-bold uppercase text-white">{ch.title}</h3>
                      <SimBadge sim={ch.sim} />
                      <span className="rounded border border-[#273041] bg-[#1b212c] px-2 py-0.5 font-mono-num text-[10px] uppercase text-slate-300">
                        {ch.status}
                      </span>
                    </div>
                    <p className="mt-1 text-xs text-slate-400">
                      {ch.trackSlug} · {ch.carSlug} · {ch.accessScope} · ends {formatDateTime(ch.endsAt)}
                    </p>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      disabled={rigs.length === 0}
                      onClick={() =>
                        void runAction(async () => {
                          const target = sendRigIds.length > 0 ? sendRigIds : rigs.map((r) => r.id);
                          await api.challenges.sendRigs(ch.id, target, 15);
                        }, `Sent rigs into "${ch.title}"`)
                      }
                      className="op-btn-primary inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs uppercase tracking-wider"
                    >
                      <Rocket className="h-3.5 w-3.5" /> Send Rigs In
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        void runAction(async () => {
                          await api.challenges.delete(ch.id);
                          await loadAll();
                        }, "Challenge deleted")
                      }
                      aria-label={`Delete ${ch.title}`}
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
      ) : (
        <div className="space-y-5">
          <Panel title="Create League">
            <form onSubmit={handleCreateLeague} className="grid gap-3 md:grid-cols-4">
              <input
                required
                value={lName}
                onChange={(e) => setLName(e.target.value)}
                placeholder="OpenPit Winter Cup"
                className="op-input"
              />
              <select value={lSim} onChange={(e) => setLSim(e.target.value as SimId)} className="op-input">
                {SIM_IDS.map((id) => (
                  <option key={id} value={id}>{id.toUpperCase()}</option>
                ))}
              </select>
              <select value={lFormat} onChange={(e) => setLFormat(e.target.value as LeagueFormat)} className="op-input">
                {LEAGUE_FORMATS.map((f) => (
                  <option key={f} value={f}>{f.replace("_", " ")}</option>
                ))}
              </select>
              <button type="submit" className="op-btn-primary inline-flex items-center justify-center gap-1.5 rounded-lg px-4 py-2 text-xs uppercase tracking-wider">
                <Trophy className="h-3.5 w-3.5" /> Create League
              </button>
            </form>
          </Panel>

          {leagues.length > 0 && (
            <div className="flex flex-wrap gap-2">
              {leagues.map((l) => (
                <button
                  key={l.id}
                  type="button"
                  onClick={() => setSelectedLeagueId(l.id)}
                  className={`rounded-lg border px-3 py-2 text-xs font-semibold ${
                    selectedLeagueId === l.id
                      ? "border-[var(--op-primary)] bg-[var(--op-primary)]/15 text-white"
                      : "border-[#273041] bg-[#12161e] text-slate-400"
                  }`}
                >
                  {l.name}
                </button>
              ))}
            </div>
          )}

          {leagueDetail && (
            <div className="grid gap-5 xl:grid-cols-2">
              <Panel
                title="Entries & Check-In"
                actions={
                  <button
                    type="button"
                    onClick={() =>
                      void runAction(async () => {
                        await api.leagues.splitHeats(leagueDetail.league.id, Math.max(1, rigs.length));
                        await loadLeague(leagueDetail.league.id);
                      }, "Heats auto-split across rigs")
                    }
                    className="op-btn-secondary inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs"
                  >
                    <Split className="h-3.5 w-3.5" /> Auto Heat Split
                  </button>
                }
              >
                <div className="mb-3 flex gap-2">
                  <select value={regDriverId} onChange={(e) => setRegDriverId(e.target.value)} className="op-input">
                    <option value="">Select driver...</option>
                    {drivers.map((d) => (
                      <option key={d.id} value={d.id}>{d.displayName}</option>
                    ))}
                  </select>
                  <button
                    type="button"
                    disabled={!regDriverId}
                    onClick={() =>
                      void runAction(async () => {
                        await api.leagues.addEntry(leagueDetail.league.id, {
                          driverId: regDriverId,
                          checkedIn: true,
                        });
                        setRegDriverId("");
                        await loadLeague(leagueDetail.league.id);
                      }, "Driver registered")
                    }
                    className="op-btn-primary shrink-0 rounded-lg px-3 text-xs uppercase"
                  >
                    Register
                  </button>
                </div>

                <div className="space-y-1.5">
                  {leagueDetail.entries.length === 0 ? (
                    <p className="text-xs text-slate-500 py-4 text-center">No entries yet.</p>
                  ) : (
                    leagueDetail.entries.map((entry) => (
                      <div key={entry.id} className="flex items-center justify-between rounded-lg border border-[#273041] bg-[#0e1218] px-3 py-2 text-sm">
                        <div>
                          <span className="font-medium text-white">{driverName(entry.driverId)}</span>
                          {entry.heatNumber && (
                            <span className="ml-2 rounded bg-sky-500/20 px-1.5 py-0.5 font-mono-num text-[10px] text-sky-300">
                              Heat {entry.heatNumber}
                            </span>
                          )}
                        </div>
                        <button
                          type="button"
                          onClick={() =>
                            void runAction(async () => {
                              await api.leagues.updateEntry(leagueDetail.league.id, entry.id, {
                                checkedIn: !entry.checkedIn,
                              });
                              await loadLeague(leagueDetail.league.id);
                            }, entry.checkedIn ? "Check-in removed" : "Driver checked in")
                          }
                          className={`inline-flex items-center gap-1 rounded px-2 py-1 text-[11px] font-semibold ${
                            entry.checkedIn ? "bg-emerald-500/20 text-emerald-300" : "bg-[#1b212c] text-slate-400"
                          }`}
                        >
                          <CheckCircle2 className="h-3 w-3" /> {entry.checkedIn ? "Checked In" : "Check In"}
                        </button>
                      </div>
                    ))
                  )}
                </div>
              </Panel>

              <Panel title="Rounds & Stage Progression">
                <div className="mb-3 flex flex-wrap gap-2">
                  <input value={roundName} onChange={(e) => setRoundName(e.target.value)} placeholder="Round name" className="op-input flex-1" />
                  <input value={roundTrack} onChange={(e) => setRoundTrack(e.target.value)} placeholder="Track" className="op-input w-32" />
                  <button
                    type="button"
                    disabled={!roundName.trim()}
                    onClick={() =>
                      void runAction(async () => {
                        await api.leagues.createRound(leagueDetail.league.id, {
                          roundNumber: leagueDetail.rounds.length + 1,
                          name: roundName.trim(),
                          trackSlug: roundTrack.trim() || "monza",
                        });
                        setRoundName("");
                        await loadLeague(leagueDetail.league.id);
                      }, "Round added")
                    }
                    className="op-btn-secondary rounded-lg px-3 text-xs uppercase"
                  >
                    Add Round
                  </button>
                </div>

                <div className="space-y-2">
                  {leagueDetail.rounds.map((r) => (
                    <div key={r.id} className="flex items-center justify-between gap-2 rounded-lg border border-[#273041] bg-[#0e1218] px-3 py-2.5">
                      <div>
                        <div className="text-sm font-semibold text-white">R{r.roundNumber}: {r.name}</div>
                        <div className="font-mono-num text-[11px] text-slate-400">{r.trackSlug} · stage: {r.stage.toUpperCase()}</div>
                      </div>
                      <button
                        type="button"
                        disabled={r.stage === "complete"}
                        onClick={() =>
                          void runAction(async () => {
                            await api.leagues.advanceRound(leagueDetail.league.id, r.id);
                            await loadLeague(leagueDetail.league.id);
                          }, `Advanced ${r.name}`)
                        }
                        className="op-btn-primary inline-flex items-center gap-1 rounded-lg px-3 py-1.5 text-xs uppercase"
                      >
                        Next Stage <ChevronRight className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  ))}
                </div>
              </Panel>

              <Panel title="Result, Penalty & DQ Editor">
                <form onSubmit={handleRecordResult} className="space-y-3">
                  <div className="grid grid-cols-2 gap-2">
                    <select value={resRoundId} onChange={(e) => setResRoundId(e.target.value)} className="op-input">
                      <option value="">Round...</option>
                      {leagueDetail.rounds.map((r) => (
                        <option key={r.id} value={r.id}>R{r.roundNumber}: {r.name}</option>
                      ))}
                    </select>
                    <select value={resDriverId} onChange={(e) => setResDriverId(e.target.value)} className="op-input">
                      <option value="">Driver...</option>
                      {drivers.map((d) => (
                        <option key={d.id} value={d.id}>{d.displayName}</option>
                      ))}
                    </select>
                  </div>
                  <div className="grid grid-cols-3 gap-2">
                    <input type="number" min={1} value={resPos} onChange={(e) => setResPos(Number(e.target.value))} placeholder="Pos" className="op-input font-mono-num" />
                    <input type="number" min={0} step="0.5" value={resPenalty} onChange={(e) => setResPenalty(Number(e.target.value))} placeholder="Penalty (s)" className="op-input font-mono-num" />
                    <label className="flex items-center gap-2 rounded-lg border border-[#273041] bg-[#0e1219] px-3 text-xs text-slate-300">
                      <input type="checkbox" checked={resDq} onChange={(e) => setResDq(e.target.checked)} className="accent-[var(--op-primary)]" />
                      DQ
                    </label>
                  </div>
                  <button type="submit" className="op-btn-secondary w-full rounded-lg py-2 text-xs font-semibold uppercase tracking-wider">
                    Save Result / Penalty
                  </button>
                </form>
              </Panel>

              <Panel title="Live Standings">
                <table className="w-full text-left text-sm">
                  <thead>
                    <tr className="border-b border-[#273041] text-[11px] uppercase tracking-wider text-slate-400">
                      <th className="py-2 pr-2">Pos</th>
                      <th className="py-2 pr-2">Driver</th>
                      <th className="py-2 pr-2 text-right">Pts</th>
                      <th className="py-2 pr-2 text-right">Wins</th>
                      <th className="py-2 text-right">Best Lap</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#1e2532]">
                    {leagueDetail.standings.length === 0 ? (
                      <tr><td colSpan={5} className="py-6 text-center text-slate-500">No scored results yet.</td></tr>
                    ) : (
                      leagueDetail.standings.map((row) => (
                        <tr key={row.driverPublicId}>
                          <td className="py-2 pr-2 font-mono-num text-slate-400">{row.rank}</td>
                          <td className="py-2 pr-2 font-medium text-white">{row.displayName}</td>
                          <td className="py-2 pr-2 text-right font-mono-num font-bold text-[var(--op-accent)]">{row.points}</td>
                          <td className="py-2 pr-2 text-right font-mono-num text-slate-300">{row.wins}</td>
                          <td className="py-2 text-right font-mono-num text-slate-300">{formatLapTime(row.bestLapMs)}</td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </Panel>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
