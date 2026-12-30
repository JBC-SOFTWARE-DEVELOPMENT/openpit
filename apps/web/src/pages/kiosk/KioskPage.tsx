/**
 * Copyright (c) 2026 JBC Software Development LLC & OpenPit Contributors
 * SPDX-License-Identifier: MIT
 */
import { useCallback, useEffect, useMemo, useState, type FormEvent } from "react";
import {
  Ban,
  Bot,
  Check,
  KeyRound,
  ListOrdered,
  LogOut,
  Pause,
  Play,
  Radio,
  Rocket,
  Square,
  Tablet,
  Trophy,
  X,
} from "lucide-react";
import {
  ApiError,
  clearKioskToken,
  createApiClient,
  getKioskToken,
  setKioskToken,
} from "../../lib/api.js";
import { useToast, useVenue } from "../../lib/context.js";
import { formatLapTime, normalizeApprovalSummary } from "../../lib/format.js";
import type {
  AdminRig,
  AiApprovalItem,
  ChallengeRecord,
  DriverRecord,
  LapRecord,
  LaunchPreset,
  LeagueRecord,
  OpenTrackEvent,
  SessionRecord,
} from "../../lib/types.js";
import { mergeRigUpdate, useVenueStream } from "../../lib/ws.js";
import {
  EmptyState,
  ErrorBanner,
  LoadingState,
  StatusBadge,
  WaiverBadge,
} from "../../components/ui.js";

type KioskTab = "rigs" | "open_track" | "groups" | "challenges" | "league" | "ai";

const TABS: Array<{ id: KioskTab; label: string; icon: typeof Tablet }> = [
  { id: "rigs", label: "Rigs", icon: Tablet },
  { id: "open_track", label: "Open Track", icon: ListOrdered },
  { id: "groups", label: "Groups", icon: Radio },
  { id: "challenges", label: "Challenges", icon: Rocket },
  { id: "league", label: "League", icon: Trophy },
  { id: "ai", label: "AI Approvals", icon: Bot },
];

export function KioskPage() {
  const { venue } = useVenue();
  const { notify } = useToast();

  const [token, setToken] = useState<string | null>(() => getKioskToken());
  const [checking, setChecking] = useState(Boolean(getKioskToken()));
  const [code, setCode] = useState("");
  const [pairError, setPairError] = useState<string | null>(null);
  const [pairingBusy, setPairingBusy] = useState(false);

  const [tab, setTab] = useState<KioskTab>("rigs");
  const [rigs, setRigs] = useState<AdminRig[]>([]);
  const [drivers, setDrivers] = useState<DriverRecord[]>([]);
  const [presets, setPresets] = useState<LaunchPreset[]>([]);
  const [laps, setLaps] = useState<LapRecord[]>([]);
  const [approvals, setApprovals] = useState<AiApprovalItem[]>([]);
  const [openEvents, setOpenEvents] = useState<OpenTrackEvent[]>([]);
  const [groups, setGroups] = useState<SessionRecord[]>([]);
  const [challenges, setChallenges] = useState<ChallengeRecord[]>([]);
  const [leagues, setLeagues] = useState<LeagueRecord[]>([]);
  const [selectedPresetByRig, setSelectedPresetByRig] = useState<Record<string, string>>({});

  const client = useMemo(() => createApiClient(token), [token]);
  const stream = useVenueStream({ channel: "all", token, enabled: Boolean(token) });

  const unpair = useCallback(() => {
    clearKioskToken();
    setToken(null);
    setChecking(false);
  }, []);

  const runAction = useCallback(
    async (fn: () => Promise<unknown>, successMsg?: string) => {
      try {
        await fn();
        if (successMsg) notify(successMsg, "success");
      } catch (err) {
        notify(err instanceof Error ? err.message : "Action failed", "error");
      }
    },
    [notify],
  );

  // Verify stored token on mount; keep token on transient network/5xx errors
  useEffect(() => {
    if (!token) {
      setChecking(false);
      return;
    }
    let active = true;
    const verify = async () => {
      try {
        const res = await client.auth.status();
        if (!active) return;
        if (!res.authenticated || res.authKind !== "kiosk") {
          unpair();
        }
      } catch (err) {
        if (!active) return;
        if (err instanceof ApiError && (err.status === 401 || err.status === 403)) {
          unpair();
        } else {
          notify("Unable to verify kiosk session — retrying in background.", "error");
        }
      } finally {
        if (active) setChecking(false);
      }
    };
    void verify();
    return () => {
      active = false;
    };
  }, [client, token, unpair, notify]);

  const loadConsoleData = useCallback(async () => {
    if (!token) return;
    try {
      const [rRes, dRes, pRes, lRes, aRes] = await Promise.all([
        client.rigs.list(),
        client.drivers.list(),
        client.presets.list(),
        client.laps.list({ limit: 25 }),
        client.ai.approvals("pending"),
      ]);
      setRigs(rRes.rigs);
      setDrivers(dRes.drivers);
      setPresets(pRes.presets);
      setLaps(lRes.laps);
      setApprovals(aRes.approvals);
    } catch {
      // handled per-tab
    }
    client.openTrack.list().then((r) => setOpenEvents(r.events)).catch(() => {});
    client.groups.list().then((r) => setGroups(r.groups)).catch(() => {});
    client.challenges.list().then((r) => setChallenges(r.challenges)).catch(() => {});
    client.leagues.list().then((r) => setLeagues(r.leagues)).catch(() => {});
  }, [client, token]);

  useEffect(() => {
    if (token && !checking) {
      void loadConsoleData();
    }
  }, [token, checking, loadConsoleData]);

  useEffect(() => {
    if (Object.keys(stream.latestRigs).length === 0) return;
    setRigs((prev) =>
      prev.map((rig) =>
        stream.latestRigs[rig.id] ? mergeRigUpdate(rig, stream.latestRigs[rig.id]!) : rig,
      ),
    );
  }, [stream.latestRigs]);

  useEffect(() => {
    if (!token || stream.approvalRevision === 0) return;
    let active = true;
    void client.ai
      .approvals("pending")
      .then((res) => {
        if (active) setApprovals(res.approvals);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [client, token, stream.approvalRevision]);

  const handlePair = async (e: FormEvent) => {
    e.preventDefault();
    setPairError(null);
    const cleaned = code.trim();
    if (!/^\d{6}$/.test(cleaned)) {
      setPairError("Enter the 6-digit pairing code shown in Venue Settings.");
      return;
    }
    setPairingBusy(true);
    try {
      const res = await client.pairings.claim(cleaned);
      if (res.pairing.kind !== "kiosk") {
        setPairError("This code is not a kiosk pairing code. Generate a kiosk code in Admin Settings.");
        return;
      }
      setKioskToken(res.token);
      setToken(res.token);
      setChecking(false);
      notify(`Paired as ${res.pairing.label}`, "success");
    } catch (err) {
      setPairError(err instanceof Error ? err.message : "Pairing failed");
    } finally {
      setPairingBusy(false);
    }
  };

  if (checking) return <LoadingState label="Verifying kiosk pairing..." />;

  if (!token) {
    return (
      <div className="op-grid-bg flex min-h-screen items-center justify-center p-6">
        <div className="op-panel w-full max-w-md overflow-hidden shadow-2xl">
          <div className="border-b border-[#273041] bg-[#0e1218] px-6 py-5 text-center">
            <div className="mx-auto mb-3 flex h-12 w-12 items-center justify-center rounded-xl bg-[var(--op-primary)] text-white">
              <KeyRound className="h-6 w-6" />
            </div>
            <h1 className="font-display text-3xl font-bold uppercase tracking-wide text-white">
              {venue.name} Kiosk
            </h1>
            <p className="mt-1 text-sm text-slate-400">
              Enter the 6-digit pairing code from Admin Settings
            </p>
          </div>
          <form onSubmit={handlePair} className="space-y-4 p-6">
            <ErrorBanner message={pairError} />
            <div>
              <label
                htmlFor="kiosk-pairing-code"
                className="mb-1.5 block text-xs font-semibold uppercase tracking-wider text-slate-300"
              >
                Pairing Code
              </label>
              <input
                id="kiosk-pairing-code"
                inputMode="numeric"
                maxLength={6}
                value={code}
                onChange={(e) => setCode(e.target.value.replace(/\D/g, "").slice(0, 6))}
                placeholder="482910"
                className="op-input min-h-[56px] text-center font-mono-num text-3xl tracking-[0.35em]"
              />
            </div>
            <button
              type="submit"
              disabled={pairingBusy}
              className="op-btn-primary min-h-[52px] w-full rounded-xl text-sm uppercase tracking-widest"
            >
              {pairingBusy ? "Pairing..." : "Pair Kiosk"}
            </button>
          </form>
        </div>
      </div>
    );
  }

  const driverMap = new Map(drivers.map((d) => [d.id, d]));

  return (
    <div className="flex min-h-screen flex-col bg-[#0a0c10] text-[#f3f5f8]">
      {/* Top touch header */}
      <header className="flex flex-wrap items-center justify-between gap-3 border-b border-[#273041] bg-[#0e1218] px-4 py-3">
        <div className="flex items-center gap-3">
          <div className="flex h-10 w-10 items-center justify-center rounded-lg bg-[var(--op-primary)] font-display text-xl font-bold text-white">
            OP
          </div>
          <div>
            <h1 className="font-display text-2xl font-bold uppercase leading-none text-white">
              {venue.name} Staff Kiosk
            </h1>
            <div className="mt-1 flex items-center gap-2 font-mono-num text-[11px] text-slate-400">
              <span
                className={`h-2 w-2 rounded-full ${
                  stream.connected ? "bg-emerald-400 animate-op-pulse" : "bg-zinc-500"
                }`}
              />
              {stream.connected ? "LIVE CONNECTED" : "CONNECTING"}
            </div>
          </div>
        </div>
        <button
          type="button"
          onClick={unpair}
          className="op-btn-secondary inline-flex min-h-[44px] items-center gap-2 rounded-lg px-4 text-xs uppercase tracking-wider"
        >
          <LogOut className="h-4 w-4" /> Unpair
        </button>
      </header>

      {/* Large touch tab bar (44px+ hit targets) */}
      <nav className="flex gap-2 overflow-x-auto border-b border-[#273041] bg-[#0c0f15] p-3">
        {TABS.map(({ id, label, icon: Icon }) => {
          const active = tab === id;
          return (
            <button
              key={id}
              type="button"
              onClick={() => setTab(id)}
              className={`inline-flex min-h-[48px] shrink-0 items-center gap-2 rounded-xl border px-5 text-sm font-semibold transition-colors ${
                active
                  ? "border-[var(--op-primary)] bg-[var(--op-primary)] text-white"
                  : "border-[#273041] bg-[#12161e] text-slate-300 hover:bg-[#1b212c]"
              }`}
            >
              <Icon className="h-4 w-4" />
              <span>{label}</span>
              {id === "ai" && approvals.length > 0 && (
                <span className="rounded-full bg-amber-400 px-2 py-0.5 font-mono-num text-xs font-bold text-black">
                  {approvals.length}
                </span>
              )}
            </button>
          );
        })}
      </nav>

      {/* Content */}
      <main className="flex-1 p-4 space-y-5">
        {tab === "rigs" && (
          <div className="space-y-5">
            <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
              {rigs.map((rig) => {
                const drv = rig.activeDriverId ? driverMap.get(rig.activeDriverId) : undefined;
                const chosenPreset = selectedPresetByRig[rig.id] ?? presets[0]?.id ?? "";
                return (
                  <div key={rig.id} className="op-panel p-4 space-y-3">
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <h2 className="font-display text-2xl font-bold uppercase text-white">
                          {rig.name}
                        </h2>
                        <div className="mt-1 flex flex-wrap items-center gap-2">
                          <span className="text-sm font-medium text-slate-200">
                            {drv?.displayName ?? "No Driver Assigned"}
                          </span>
                          {drv && <WaiverBadge signedAt={drv.waiverSignedAt} />}
                        </div>
                      </div>
                      <StatusBadge status={rig.status} />
                    </div>

                    {presets.length > 0 && (
                      <div className="flex gap-2">
                        <select
                          aria-label={`Preset for ${rig.name}`}
                          value={chosenPreset}
                          onChange={(e) =>
                            setSelectedPresetByRig((prev) => ({ ...prev, [rig.id]: e.target.value }))
                          }
                          className="op-input min-h-[44px]"
                        >
                          {presets.map((p) => (
                            <option key={p.id} value={p.id}>
                              {p.name} ({p.durationMinutes}m)
                            </option>
                          ))}
                        </select>
                        <button
                          type="button"
                          onClick={() =>
                            void runAction(async () => {
                              await client.rigs.walkupLaunch(rig.id, { presetId: chosenPreset });
                              await loadConsoleData();
                            }, `Launched on ${rig.name}`)
                          }
                          className="op-btn-primary inline-flex min-h-[44px] shrink-0 items-center gap-1.5 rounded-lg px-4 text-xs uppercase"
                        >
                          <Rocket className="h-4 w-4" /> Launch
                        </button>
                      </div>
                    )}

                    <div className="grid grid-cols-3 gap-2">
                      <button
                        type="button"
                        onClick={() =>
                          void runAction(async () => {
                            await client.rigs.startClock(rig.id);
                            await loadConsoleData();
                          }, `Started ${rig.name}`)
                        }
                        className="op-btn-secondary inline-flex min-h-[48px] items-center justify-center gap-1 rounded-lg text-xs font-semibold"
                      >
                        <Play className="h-4 w-4 text-emerald-400" /> Start
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          void runAction(async () => {
                            if (rig.status === "paused") await client.rigs.resume(rig.id);
                            else await client.rigs.pause(rig.id);
                            await loadConsoleData();
                          }, rig.status === "paused" ? `Resumed ${rig.name}` : `Paused ${rig.name}`)
                        }
                        className="op-btn-secondary inline-flex min-h-[48px] items-center justify-center gap-1 rounded-lg text-xs font-semibold"
                      >
                        <Pause className="h-4 w-4 text-amber-300" />{" "}
                        {rig.status === "paused" ? "Resume" : "Pause"}
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          void runAction(async () => {
                            await client.rigs.end(rig.id);
                            await loadConsoleData();
                          }, `Ended session on ${rig.name}`)
                        }
                        className="inline-flex min-h-[48px] items-center justify-center gap-1 rounded-lg border border-red-500/40 bg-red-500/15 text-xs font-semibold text-red-200"
                      >
                        <Square className="h-4 w-4" /> End
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>

            {/* 1-tap recent lap strike strip */}
            {laps.length > 0 && (
              <div className="op-panel p-4">
                <h3 className="mb-3 font-display text-lg font-bold uppercase text-white">
                  Recent Laps — 1-Tap Strike
                </h3>
                <div className="grid gap-2 md:grid-cols-2 xl:grid-cols-3">
                  {laps.slice(0, 6).map((lap) => (
                    <div
                      key={lap.id}
                      className="flex items-center justify-between gap-2 rounded-lg border border-[#273041] bg-[#0e1218] px-3 py-2"
                    >
                      <div>
                        <div className={`font-mono-num text-base font-bold ${lap.isValid ? "text-emerald-300" : "line-through text-red-400"}`}>
                          {formatLapTime(lap.lapTimeMs)}
                        </div>
                        <div className="text-xs text-slate-400">
                          {lap.driverId ? driverMap.get(lap.driverId)?.displayName ?? "Driver" : "Guest"} · {lap.trackSlug}
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() =>
                          void runAction(async () => {
                            await client.laps.update(lap.id, {
                              isValid: !lap.isValid,
                              invalidReason: lap.isValid ? "staff_strike" : null,
                            });
                            await loadConsoleData();
                          }, lap.isValid ? "Lap struck" : "Lap restored")
                        }
                        className={`inline-flex min-h-[44px] items-center gap-1 rounded-lg px-3 text-xs font-semibold ${
                          lap.isValid
                            ? "border border-red-500/40 bg-red-500/15 text-red-200"
                            : "bg-emerald-600 text-white"
                        }`}
                      >
                        <Ban className="h-3.5 w-3.5" /> {lap.isValid ? "Strike" : "Restore"}
                      </button>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>
        )}

        {tab === "open_track" && (
          <div className="grid gap-3 md:grid-cols-2">
            {openEvents.length === 0 ? (
              <EmptyState title="No active Open Track events" />
            ) : (
              openEvents.map((ev) => (
                <div key={ev.id} className="op-panel p-4 flex items-center justify-between gap-3">
                  <div>
                    <h3 className="font-display text-xl font-bold uppercase text-white">{ev.name}</h3>
                    <p className="text-xs text-slate-400">{ev.trackSlug} · {ev.carSlug} · {ev.minutesPerGuest}m</p>
                  </div>
                  <button
                    type="button"
                    onClick={() =>
                      void runAction(async () => {
                        const targetRig = ev.rigIds[0];
                        if (!targetRig) throw new Error("No rigs assigned to event");
                        await client.openTrack.assignNext(ev.id, targetRig);
                      }, "Assigned next guest")
                    }
                    className="op-btn-primary min-h-[44px] rounded-lg px-4 text-xs uppercase"
                  >
                    Assign Next
                  </button>
                </div>
              ))
            )}
          </div>
        )}

        {tab === "groups" && (
          <div className="grid gap-3 md:grid-cols-2">
            {groups.length === 0 ? (
              <EmptyState title="No group lobbies active" />
            ) : (
              groups.map((g) => (
                <div key={g.id} className="op-panel p-4">
                  <h3 className="font-display text-xl font-bold uppercase text-white">{g.title ?? g.trackSlug}</h3>
                  <p className="font-mono-num text-xs text-slate-400">{g.sim.toUpperCase()} · {g.trackSlug} · {g.status}</p>
                </div>
              ))
            )}
          </div>
        )}

        {tab === "challenges" && (
          <div className="grid gap-3 md:grid-cols-2">
            {challenges.length === 0 ? (
              <EmptyState title="No active challenges" />
            ) : (
              challenges.map((ch) => (
                <div key={ch.id} className="op-panel p-4 flex items-center justify-between gap-3">
                  <div>
                    <h3 className="font-display text-xl font-bold uppercase text-white">{ch.title}</h3>
                    <p className="text-xs text-slate-400">{ch.trackSlug} · {ch.carSlug}</p>
                  </div>
                  <button
                    type="button"
                    disabled={rigs.length === 0}
                    onClick={() =>
                      void runAction(
                        () => client.challenges.sendRigs(ch.id, rigs.map((r) => r.id), 15),
                        "Rigs sent into challenge",
                      )
                    }
                    className="op-btn-primary min-h-[44px] rounded-lg px-4 text-xs uppercase"
                  >
                    Send Rigs
                  </button>
                </div>
              ))
            )}
          </div>
        )}

        {tab === "league" && (
          <div className="grid gap-3 md:grid-cols-2">
            {leagues.length === 0 ? (
              <EmptyState title="No active leagues" />
            ) : (
              leagues.map((l) => (
                <div key={l.id} className="op-panel p-4">
                  <h3 className="font-display text-xl font-bold uppercase text-white">{l.name}</h3>
                  <p className="text-xs text-slate-400 uppercase">{l.sim} · {l.format}</p>
                </div>
              ))
            )}
          </div>
        )}

        {tab === "ai" && (
          <div className="space-y-3">
            {approvals.length === 0 ? (
              <EmptyState title="No pending AI approvals" description="All autonomous actions are clear." />
            ) : (
              approvals.map((apr) => (
                <div key={apr.id} className="op-panel flex flex-wrap items-center justify-between gap-3 p-4">
                  <div>
                    <div className="font-mono-num text-xs text-amber-300 uppercase">{apr.toolName}</div>
                    <div className="text-base font-semibold text-white">{normalizeApprovalSummary(apr)}</div>
                  </div>
                  <div className="flex gap-2">
                    <button
                      type="button"
                      onClick={() =>
                        void runAction(async () => {
                          await client.ai.approve(apr.id);
                          setApprovals((prev) => prev.filter((a) => a.id !== apr.id));
                        }, "Approved")
                      }
                      className="inline-flex min-h-[48px] items-center gap-1.5 rounded-xl bg-emerald-600 px-5 text-sm font-semibold text-white"
                    >
                      <Check className="h-4 w-4" /> Approve
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        void runAction(async () => {
                          await client.ai.reject(apr.id, "Rejected on kiosk");
                          setApprovals((prev) => prev.filter((a) => a.id !== apr.id));
                        }, "Rejected")
                      }
                      className="inline-flex min-h-[48px] items-center gap-1.5 rounded-xl border border-red-500/40 bg-red-500/15 px-5 text-sm font-semibold text-red-200"
                    >
                      <X className="h-4 w-4" /> Reject
                    </button>
                  </div>
                </div>
              ))
            )}
          </div>
        )}
      </main>
    </div>
  );
}
