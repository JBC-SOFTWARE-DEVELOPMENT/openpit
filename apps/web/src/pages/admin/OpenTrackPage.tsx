/**
 * Copyright (c) 2026 JBC Software Development LLC & OpenPit Contributors
 * SPDX-License-Identifier: MIT
 */
import { useCallback, useEffect, useState, type FormEvent } from "react";
import { Link } from "react-router-dom";
import { SIM_IDS, type SimId } from "@openpit/protocol";
import {
  ArrowRight,
  ExternalLink,
  Pause,
  Play,
  Plus,
  RotateCcw,
  Timer,
  Upload,
  UserPlus,
} from "lucide-react";
import { api } from "../../lib/api.js";
import { useToast } from "../../lib/context.js";
import { formatLapTime, formatRemainingMs } from "../../lib/format.js";
import type { AdminRig, OpenTrackEvent, OpenTrackGuest } from "../../lib/types.js";
import { EmptyState, ErrorBanner, LoadingState, Panel, SimBadge } from "../../components/ui.js";

export function OpenTrackPage() {
  const { notify } = useToast();
  const [events, setEvents] = useState<OpenTrackEvent[]>([]);
  const [rigs, setRigs] = useState<AdminRig[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [activeEvent, setActiveEvent] = useState<OpenTrackEvent | null>(null);
  const [guests, setGuests] = useState<OpenTrackGuest[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  // 5-step creation wizard
  const [wizardOpen, setWizardOpen] = useState(false);
  const [step, setStep] = useState(1);
  const [name, setName] = useState("");
  const [mode, setMode] = useState<"laps" | "traffic">("laps");
  const [sim, setSim] = useState<SimId>("ac");
  const [trackSlug, setTrackSlug] = useState("monza");
  const [carSlug, setCarSlug] = useState("ks_ferrari_488_gt3");
  const [selectedRigIds, setSelectedRigIds] = useState<string[]>([]);
  const [minutesPerGuest, setMinutesPerGuest] = useState(10);
  const [setupGapSeconds, setSetupGapSeconds] = useState(30);
  const [lives, setLives] = useState(3);
  const [autoAdvance, setAutoAdvance] = useState(true);

  // Queue forms
  const [guestName, setGuestName] = useState("");
  const [csvText, setCsvText] = useState("");
  const [moveTargets, setMoveTargets] = useState<Record<string, string>>({});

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

  const loadList = useCallback(async () => {
    try {
      setError(null);
      const [evRes, rigRes] = await Promise.all([api.openTrack.list(), api.rigs.list()]);
      setEvents(evRes.events);
      setRigs(rigRes.rigs);
      if (evRes.events.length > 0) {
        setSelectedId((prev) => prev ?? evRes.events[0]!.id);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load Open Track events");
    } finally {
      setLoading(false);
    }
  }, []);

  const loadDetail = useCallback(async (id: string) => {
    try {
      const res = await api.openTrack.get(id);
      setActiveEvent(res.event);
      setGuests(res.guests);
    } catch (err) {
      notify(err instanceof Error ? err.message : "Failed to load event", "error");
    }
  }, [notify]);

  useEffect(() => {
    void loadList();
  }, [loadList]);

  useEffect(() => {
    if (selectedId) void loadDetail(selectedId);
  }, [selectedId, loadDetail]);

  const toggleRig = (id: string) => {
    setSelectedRigIds((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));
  };

  const handleCreate = async () => {
    try {
      const res = await api.openTrack.create({
        name: name.trim(),
        mode,
        sim,
        trackSlug: trackSlug.trim(),
        carSlug: carSlug.trim(),
        rigIds: selectedRigIds.length > 0 ? selectedRigIds : rigs.slice(0, 1).map((r) => r.id),
        minutesPerGuest,
        setupGapSeconds,
        autoAdvance,
        lives: mode === "traffic" ? lives : null,
        status: "active",
      });
      notify(`Created event "${res.event.name}"`, "success");
      setWizardOpen(false);
      setStep(1);
      setName("");
      setSelectedId(res.event.id);
      await loadList();
      await loadDetail(res.event.id);
    } catch (err) {
      notify(err instanceof Error ? err.message : "Could not create Open Track event", "error");
    }
  };

  const handleAddGuest = async (e: FormEvent) => {
    e.preventDefault();
    if (!activeEvent || !guestName.trim()) return;
    try {
      await api.openTrack.addGuest(activeEvent.id, guestName.trim());
      setGuestName("");
      notify("Guest added to queue", "success");
      await loadDetail(activeEvent.id);
    } catch (err) {
      notify(err instanceof Error ? err.message : "Failed to add guest", "error");
    }
  };

  const handleImportCsv = async (e: FormEvent) => {
    e.preventDefault();
    if (!activeEvent || !csvText.trim()) return;
    try {
      const res = await api.openTrack.importGuests(activeEvent.id, csvText);
      setCsvText("");
      notify(`Imported ${res.importedCount} guest(s)`, "success");
      await loadDetail(activeEvent.id);
    } catch (err) {
      notify(err instanceof Error ? err.message : "CSV import failed", "error");
    }
  };

  if (loading) return <LoadingState label="Loading Open Track queue..." />;

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="font-display text-3xl font-bold uppercase tracking-wide text-white">
            Open Track
          </h1>
          <p className="text-xs text-slate-400">
            High-throughput guest rotation console (Laps &amp; Traffic + Lives 1–9)
          </p>
        </div>
        <button
          type="button"
          onClick={() => {
            setWizardOpen((v) => !v);
            setStep(1);
            if (selectedRigIds.length === 0 && rigs.length > 0) {
              setSelectedRigIds(rigs.map((r) => r.id));
            }
          }}
          className="op-btn-primary inline-flex items-center gap-1.5 rounded-lg px-4 py-2 text-xs uppercase tracking-wider"
        >
          <Plus className="h-3.5 w-3.5" />
          {wizardOpen ? "Close Wizard" : "New Open Track Event"}
        </button>
      </div>

      <ErrorBanner message={error} />

      {/* 5-step creation wizard */}
      {wizardOpen && (
        <Panel
          title={`Create Event Wizard — Step ${step} of 5`}
          subtitle={
            step === 1
              ? "Name & Scoring Mode"
              : step === 2
                ? "Simulator, Track & Car"
                : step === 3
                  ? "Select Rigs"
                  : step === 4
                    ? "Timer & Lives Rules"
                    : "Review & Launch"
          }
        >
          <div className="mb-4 flex gap-1.5">
            {[1, 2, 3, 4, 5].map((n) => (
              <div
                key={n}
                className={`h-1.5 flex-1 rounded-full ${
                  n <= step ? "bg-[var(--op-primary)]" : "bg-[#273041]"
                }`}
              />
            ))}
          </div>

          {step === 1 && (
            <div className="grid gap-4 md:grid-cols-2">
              <div>
                <label className="mb-1.5 block text-xs font-semibold uppercase tracking-wider text-slate-300">
                  Event Name
                </label>
                <input
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="Saturday Corporate Open Track"
                  className="op-input"
                />
              </div>
              <div>
                <label className="mb-1.5 block text-xs font-semibold uppercase tracking-wider text-slate-300">
                  Mode
                </label>
                <div className="grid grid-cols-2 gap-2">
                  {(["laps", "traffic"] as const).map((m) => (
                    <button
                      key={m}
                      type="button"
                      onClick={() => setMode(m)}
                      className={`rounded-lg border px-3 py-2 text-xs font-semibold uppercase tracking-wider ${
                        mode === m
                          ? "border-[var(--op-primary)] bg-[var(--op-primary)]/15 text-white"
                          : "border-[#273041] bg-[#0e1219] text-slate-400"
                      }`}
                    >
                      {m === "laps" ? "Laps (Hotlap)" : "Traffic + Lives"}
                    </button>
                  ))}
                </div>
              </div>
            </div>
          )}

          {step === 2 && (
            <div className="grid gap-4 md:grid-cols-3">
              <div>
                <label className="mb-1.5 block text-xs font-semibold uppercase tracking-wider text-slate-300">
                  Simulator
                </label>
                <select value={sim} onChange={(e) => setSim(e.target.value as SimId)} className="op-input">
                  {SIM_IDS.map((id) => (
                    <option key={id} value={id}>
                      {id.toUpperCase()}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="mb-1.5 block text-xs font-semibold uppercase tracking-wider text-slate-300">
                  Track Slug
                </label>
                <input value={trackSlug} onChange={(e) => setTrackSlug(e.target.value)} className="op-input" />
              </div>
              <div>
                <label className="mb-1.5 block text-xs font-semibold uppercase tracking-wider text-slate-300">
                  Car Slug
                </label>
                <input value={carSlug} onChange={(e) => setCarSlug(e.target.value)} className="op-input" />
              </div>
            </div>
          )}

          {step === 3 && (
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
              {rigs.length === 0 ? (
                <p className="col-span-full text-sm text-slate-400">
                  Add rigs in Control Room first or start the Demo Race.
                </p>
              ) : (
                rigs.map((rig) => {
                  const checked = selectedRigIds.includes(rig.id);
                  return (
                    <button
                      key={rig.id}
                      type="button"
                      onClick={() => toggleRig(rig.id)}
                      className={`rounded-lg border px-3 py-2.5 text-left text-sm ${
                        checked
                          ? "border-[var(--op-primary)] bg-[var(--op-primary)]/15 text-white"
                          : "border-[#273041] bg-[#0e1219] text-slate-400"
                      }`}
                    >
                      <div className="font-semibold">{rig.name}</div>
                      <div className="text-[11px] uppercase text-slate-400">{rig.zone}</div>
                    </button>
                  );
                })
              )}
            </div>
          )}

          {step === 4 && (
            <div className="grid gap-4 md:grid-cols-4">
              <div>
                <label className="mb-1.5 block text-xs font-semibold uppercase tracking-wider text-slate-300">
                  Minutes / Guest
                </label>
                <input
                  type="number"
                  min={1}
                  max={240}
                  value={minutesPerGuest}
                  onChange={(e) => setMinutesPerGuest(Number(e.target.value))}
                  className="op-input font-mono-num"
                />
              </div>
              <div>
                <label className="mb-1.5 block text-xs font-semibold uppercase tracking-wider text-slate-300">
                  Setup Gap (sec)
                </label>
                <input
                  type="number"
                  min={0}
                  max={600}
                  value={setupGapSeconds}
                  onChange={(e) => setSetupGapSeconds(Number(e.target.value))}
                  className="op-input font-mono-num"
                />
              </div>
              {mode === "traffic" && (
                <div>
                  <label className="mb-1.5 block text-xs font-semibold uppercase tracking-wider text-slate-300">
                    Traffic Lives (1–9)
                  </label>
                  <input
                    type="number"
                    min={1}
                    max={9}
                    value={lives}
                    onChange={(e) => setLives(Math.min(9, Math.max(1, Number(e.target.value))))}
                    className="op-input font-mono-num"
                  />
                </div>
              )}
              <div className="flex items-end pb-2">
                <label className="inline-flex cursor-pointer items-center gap-2 text-sm text-slate-200">
                  <input
                    type="checkbox"
                    checked={autoAdvance}
                    onChange={(e) => setAutoAdvance(e.target.checked)}
                    className="accent-[var(--op-primary)]"
                  />
                  Auto-advance queue
                </label>
              </div>
            </div>
          )}

          {step === 5 && (
            <div className="rounded-lg border border-[#273041] bg-[#0c0f15] p-4 text-sm text-slate-300 space-y-1">
              <div><strong className="text-white">Name:</strong> {name || "Untitled Event"}</div>
              <div><strong className="text-white">Mode:</strong> {mode === "traffic" ? `Traffic (${lives} lives)` : "Laps"}</div>
              <div><strong className="text-white">Combo:</strong> {sim.toUpperCase()} · {trackSlug} · {carSlug}</div>
              <div><strong className="text-white">Timing:</strong> {minutesPerGuest}m/guest, {setupGapSeconds}s gap, auto-advance {autoAdvance ? "ON" : "OFF"}</div>
              <div><strong className="text-white">Rigs:</strong> {selectedRigIds.join(", ") || "All available"}</div>
            </div>
          )}

          <div className="mt-4 flex justify-between">
            <button
              type="button"
              disabled={step === 1}
              onClick={() => setStep((s) => Math.max(1, s - 1))}
              className="op-btn-secondary rounded-lg px-4 py-2 text-xs uppercase tracking-wider"
            >
              Back
            </button>
            {step < 5 ? (
              <button
                type="button"
                onClick={() => setStep((s) => Math.min(5, s + 1))}
                className="op-btn-primary inline-flex items-center gap-1.5 rounded-lg px-4 py-2 text-xs uppercase tracking-wider"
              >
                Next <ArrowRight className="h-3.5 w-3.5" />
              </button>
            ) : (
              <button
                type="button"
                disabled={!name.trim() || selectedRigIds.length === 0}
                onClick={() => void handleCreate()}
                className="op-btn-primary rounded-lg px-4 py-2 text-xs uppercase tracking-wider"
              >
                Launch Open Track
              </button>
            )}
          </div>
        </Panel>
      )}

      {/* Event selector tabs */}
      {events.length > 0 && (
        <div className="flex flex-wrap gap-2">
          {events.map((ev) => (
            <button
              key={ev.id}
              type="button"
              onClick={() => setSelectedId(ev.id)}
              className={`inline-flex items-center gap-2 rounded-lg border px-3 py-2 text-xs font-semibold ${
                selectedId === ev.id
                  ? "border-[var(--op-primary)] bg-[var(--op-primary)]/15 text-white"
                  : "border-[#273041] bg-[#12161e] text-slate-400 hover:text-white"
              }`}
            >
              <span>{ev.name}</span>
              <SimBadge sim={ev.sim} />
            </button>
          ))}
        </div>
      )}

      {!activeEvent ? (
        <EmptyState
          title="No Open Track events yet"
          description="Use the 5-step wizard to create a Laps or Traffic + Lives rotation event."
        />
      ) : (
        <div className="grid gap-5 xl:grid-cols-3">
          {/* Guest Queue & Controls */}
          <div className="space-y-5 xl:col-span-2">
            <Panel
              title={activeEvent.name}
              subtitle={`${activeEvent.sim.toUpperCase()} · ${activeEvent.trackSlug} · ${activeEvent.carSlug} · ${activeEvent.minutesPerGuest}m/guest${activeEvent.mode === "traffic" ? ` · ${activeEvent.lives ?? 3} lives` : ""}`}
              actions={
                activeEvent.leaderboardSlug ? (
                  <Link
                    to={`/tv/board/${encodeURIComponent(activeEvent.leaderboardSlug)}`}
                    className="op-btn-secondary inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs"
                  >
                    <ExternalLink className="h-3.5 w-3.5" /> TV Board
                  </Link>
                ) : undefined
              }
            >
              {/* Per-rig quick controls */}
              <div className="mb-4 grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
                {activeEvent.rigIds.map((rigId) => (
                  <div key={rigId} className="rounded-lg border border-[#273041] bg-[#0e1218] p-3">
                    <div className="mb-2 flex items-center justify-between">
                      <span className="font-mono-num text-xs font-semibold text-white">{rigId}</span>
                      <button
                        type="button"
                        onClick={() =>
                          void runAction(async () => {
                            await api.openTrack.assignNext(activeEvent.id, rigId);
                            await loadDetail(activeEvent.id);
                          }, `Assigned next guest to ${rigId}`)
                        }
                        className="text-[11px] font-semibold text-[var(--op-accent)] hover:underline"
                      >
                        Assign Next
                      </button>
                    </div>
                    <div className="flex flex-wrap gap-1.5">
                      <button
                        type="button"
                        onClick={() =>
                          void runAction(async () => {
                            await api.openTrack.addTime(activeEvent.id, rigId, 180);
                            await loadDetail(activeEvent.id);
                          }, `+3m added to ${rigId}`)
                        }
                        className="op-btn-secondary inline-flex items-center gap-1 rounded px-2 py-1 text-[11px]"
                      >
                        <Timer className="h-3 w-3" /> Add Time
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          void runAction(async () => {
                            await api.openTrack.pauseRig(activeEvent.id, rigId);
                            await loadDetail(activeEvent.id);
                          }, `Paused ${rigId}`)
                        }
                        className="op-btn-secondary inline-flex items-center gap-1 rounded px-2 py-1 text-[11px]"
                      >
                        <Pause className="h-3 w-3" /> Pause Rig
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          void runAction(async () => {
                            await api.openTrack.resumeRig(activeEvent.id, rigId);
                            await loadDetail(activeEvent.id);
                          }, `Resumed ${rigId}`)
                        }
                        className="op-btn-secondary inline-flex items-center gap-1 rounded px-2 py-1 text-[11px]"
                      >
                        <Play className="h-3 w-3" /> Resume
                      </button>
                    </div>
                  </div>
                ))}
              </div>

              {/* Guest Queue Table */}
              <div className="overflow-x-auto">
                <table className="w-full text-left text-sm">
                  <thead>
                    <tr className="border-b border-[#273041] text-[11px] uppercase tracking-wider text-slate-400">
                      <th className="py-2 pr-3">#</th>
                      <th className="py-2 pr-3">Guest</th>
                      <th className="py-2 pr-3">Status</th>
                      <th className="py-2 pr-3">Rig</th>
                      <th className="py-2 pr-3">Best</th>
                      <th className="py-2 pr-3">Time Left</th>
                      <th className="py-2 text-right">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#1e2532]">
                    {guests.length === 0 ? (
                      <tr>
                        <td colSpan={7} className="py-8 text-center text-slate-500">
                          Queue is empty. Add guests or import CSV on the right.
                        </td>
                      </tr>
                    ) : (
                      guests.map((g, idx) => (
                        <tr key={g.id} className="hover:bg-[#161c27]/60">
                          <td className="py-2.5 pr-3 font-mono-num text-xs text-slate-500">{idx + 1}</td>
                          <td className="py-2.5 pr-3 font-medium text-white">{g.guestName}</td>
                          <td className="py-2.5 pr-3">
                            <span className="rounded-full border border-[#2f3b52] bg-[#1b212c] px-2 py-0.5 font-mono-num text-[10px] uppercase text-slate-200">
                              {g.status}
                            </span>
                          </td>
                          <td className="py-2.5 pr-3 font-mono-num text-xs text-slate-300">
                            {g.assignedRigId ?? "—"}
                          </td>
                          <td className="py-2.5 pr-3 font-mono-num text-xs text-emerald-300">
                            {activeEvent.mode === "traffic"
                              ? g.bestTrafficScore ?? "—"
                              : formatLapTime(g.bestLapMs)}
                          </td>
                          <td className="py-2.5 pr-3 font-mono-num text-xs text-amber-300">
                            {formatRemainingMs(g.remainingMs)}
                          </td>
                          <td className="py-2.5 text-right">
                            <div className="inline-flex flex-wrap items-center justify-end gap-1.5">
                              {g.status === "assigned" || g.status === "queued" ? (
                                <button
                                  type="button"
                                  onClick={() =>
                                    void runAction(async () => {
                                      await api.openTrack.startGuest(
                                        activeEvent.id,
                                        g.id,
                                        g.assignedRigId ?? activeEvent.rigIds[0],
                                      );
                                      await loadDetail(activeEvent.id);
                                    }, `Started ${g.guestName}`)
                                  }
                                  className="op-btn-primary rounded px-2 py-1 text-[11px]"
                                >
                                  Start
                                </button>
                              ) : null}

                              <select
                                aria-label={`Move ${g.guestName} rig`}
                                value={moveTargets[g.id] ?? activeEvent.rigIds[0] ?? ""}
                                onChange={(e) =>
                                  setMoveTargets((prev) => ({ ...prev, [g.id]: e.target.value }))
                                }
                                className="rounded border border-[#273041] bg-[#0e1219] px-1.5 py-1 text-[11px] text-slate-200"
                              >
                                {activeEvent.rigIds.map((rid) => (
                                  <option key={rid} value={rid}>
                                    {rid}
                                  </option>
                                ))}
                              </select>
                              <button
                                type="button"
                                onClick={() =>
                                  void runAction(async () => {
                                    const target = moveTargets[g.id] ?? activeEvent.rigIds[0];
                                    if (!target) throw new Error("No target rig available");
                                    await api.openTrack.moveRig(activeEvent.id, g.id, target);
                                    await loadDetail(activeEvent.id);
                                  }, `Moved ${g.guestName}`)
                                }
                                className="op-btn-secondary rounded px-2 py-1 text-[11px]"
                              >
                                Move Rig
                              </button>

                              <button
                                type="button"
                                onClick={() =>
                                  void runAction(async () => {
                                    await api.openTrack.sendAgain(activeEvent.id, g.id);
                                    await loadDetail(activeEvent.id);
                                  }, `${g.guestName} queued again`)
                                }
                                className="op-btn-secondary inline-flex items-center gap-1 rounded px-2 py-1 text-[11px]"
                              >
                                <RotateCcw className="h-3 w-3" /> Send Again
                              </button>
                            </div>
                          </td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
            </Panel>
          </div>

          {/* Add Guest + CSV Import */}
          <div className="space-y-5">
            <Panel title="Add Guest">
              <form onSubmit={handleAddGuest} className="space-y-3">
                <input
                  value={guestName}
                  onChange={(e) => setGuestName(e.target.value)}
                  placeholder="Driver / guest display name"
                  className="op-input"
                />
                <button
                  type="submit"
                  className="op-btn-primary inline-flex w-full items-center justify-center gap-1.5 rounded-lg px-4 py-2 text-xs uppercase tracking-wider"
                >
                  <UserPlus className="h-3.5 w-3.5" /> Add to Queue
                </button>
              </form>
            </Panel>

            <Panel title="Bulk CSV Import" subtitle="One guest name per line or comma-separated">
              <form onSubmit={handleImportCsv} className="space-y-3">
                <textarea
                  rows={5}
                  value={csvText}
                  onChange={(e) => setCsvText(e.target.value)}
                  placeholder={"Alex Rivera\nJordan Blake\nTaylor Kim"}
                  className="op-input font-mono-num"
                />
                <button
                  type="submit"
                  className="op-btn-secondary inline-flex w-full items-center justify-center gap-1.5 rounded-lg px-4 py-2 text-xs uppercase tracking-wider"
                >
                  <Upload className="h-3.5 w-3.5" /> Import Guests CSV
                </button>
              </form>
            </Panel>
          </div>
        </div>
      )}
    </div>
  );
}
