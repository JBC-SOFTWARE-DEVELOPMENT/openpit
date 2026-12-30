/**
 * Copyright (c) 2026 JBC Software Development LLC & OpenPit Contributors
 * SPDX-License-Identifier: MIT
 */
import { useCallback, useEffect, useMemo, useState, type FormEvent } from "react";
import { useOutletContext } from "react-router-dom";
import {
  Activity,
  Bot,
  Check,
  Clock,
  Pause,
  Play,
  Plus,
  RefreshCw,
  Rocket,
  ShieldCheck,
  Square,
  TimerReset,
  X,
} from "lucide-react";
import { api } from "../../lib/api.js";
import { useToast } from "../../lib/context.js";
import {
  formatCountdown,
  formatLapTime,
  formatRemainingMs,
  formatSpeed,
  normalizeApprovalSummary,
} from "../../lib/format.js";
import type {
  AdminRig,
  AiApprovalItem,
  DriverRecord,
  LaunchPreset,
  SessionRecord,
  SimulatorStatus,
} from "../../lib/types.js";
import { mergeRigUpdate, useVenueStream, type VenueStreamState } from "../../lib/ws.js";
import {
  CheckBadge,
  EmptyState,
  ErrorBanner,
  LoadingState,
  MetricTile,
  Modal,
  SimBadge,
  StatusBadge,
} from "../../components/ui.js";

export function ControlRoomPage() {
  const { notify } = useToast();
  const outletCtx = useOutletContext<{ stream?: VenueStreamState } | null>();
  const localStream = useVenueStream({ channel: "all", enabled: !outletCtx?.stream });
  const stream = outletCtx?.stream ?? localStream;

  const [rigs, setRigs] = useState<AdminRig[]>([]);
  const [sessions, setSessions] = useState<SessionRecord[]>([]);
  const [presets, setPresets] = useState<LaunchPreset[]>([]);
  const [drivers, setDrivers] = useState<DriverRecord[]>([]);
  const [approvals, setApprovals] = useState<AiApprovalItem[]>([]);
  const [simStatus, setSimStatus] = useState<SimulatorStatus>({
    active: false,
    sessionId: null,
    rigIds: [],
    state: null,
  });
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [nowMs, setNowMs] = useState(() => Date.now());

  // Modals
  const [launchRig, setLaunchRig] = useState<AdminRig | null>(null);
  const [selectedPresetId, setSelectedPresetId] = useState("");
  const [selectedDriverId, setSelectedDriverId] = useState("");
  const [addRigOpen, setAddRigOpen] = useState(false);
  const [newRigName, setNewRigName] = useState("");
  const [newRigZone, setNewRigZone] = useState("main");
  const [createdRigToken, setCreatedRigToken] = useState<string | null>(null);

  const loadAll = useCallback(async () => {
    try {
      setError(null);
      const [rigsRes, sessRes, presetRes, drvRes, simRes, aprRes] = await Promise.all([
        api.rigs.list(),
        api.sessions.list(),
        api.presets.list(),
        api.drivers.list(),
        api.simulator.status(),
        api.ai.approvals("pending"),
      ]);
      setRigs(rigsRes.rigs);
      setSessions(sessRes.sessions);
      setPresets(presetRes.presets);
      setDrivers(drvRes.drivers);
      setSimStatus(simRes);
      setApprovals(aprRes.approvals);
      if (presetRes.presets.length > 0) {
        setSelectedPresetId((prev) => prev || presetRes.presets[0]!.id);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load control room");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  // Merge live WS rig updates cleanly (clearing stale staff fields when session ends)
  useEffect(() => {
    if (Object.keys(stream.latestRigs).length === 0) return;
    setRigs((prev) =>
      prev.map((rig) =>
        stream.latestRigs[rig.id] ? mergeRigUpdate(rig, stream.latestRigs[rig.id]!) : rig,
      ),
    );
  }, [stream.latestRigs]);

  // Re-fetch authoritative pending approvals whenever WS reports requested/resolved
  useEffect(() => {
    if (stream.approvalRevision === 0) return;
    let active = true;
    void api.ai
      .approvals("pending")
      .then((res) => {
        if (active) setApprovals(res.approvals);
      })
      .catch(() => {
        // Keep current list on transient polling failure
      });
    return () => {
      active = false;
    };
  }, [stream.approvalRevision]);

  // 1s ticker for live countdown clocks
  useEffect(() => {
    const id = window.setInterval(() => setNowMs(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, []);

  const sessionMap = useMemo(() => new Map(sessions.map((s) => [s.id, s])), [sessions]);
  const driverMap = useMemo(() => new Map(drivers.map((d) => [d.id, d])), [drivers]);

  const waitingSessions = useMemo(
    () => sessions.filter((s) => s.status === "waiting_start"),
    [sessions],
  );

  const metrics = useMemo(() => {
    const active = rigs.filter((r) => r.status === "running" || r.status === "demo").length;
    const waiting = rigs.filter((r) => r.status === "waiting_start").length;
    const online = rigs.filter((r) => r.status !== "offline").length;
    return { active, waiting, online, total: rigs.length };
  }, [rigs]);

  const runAction = async (key: string, fn: () => Promise<unknown>, successMsg: string) => {
    setBusyKey(key);
    try {
      await fn();
      notify(successMsg, "success");
      await loadAll();
    } catch (err) {
      notify(err instanceof Error ? err.message : "Action failed", "error");
    } finally {
      setBusyKey(null);
    }
  };

  const handleToggleDemo = async () => {
    if (simStatus.active) {
      await runAction("demo", async () => {
        const next = await api.simulator.stop();
        setSimStatus(next);
      }, "Demo simulator stopped");
    } else {
      await runAction("demo", async () => {
        const next = await api.simulator.start({
          rigCount: Math.max(4, Math.min(8, rigs.length || 4)),
          sim: "ac",
          trackSlug: "monza",
          carSlug: "ks_ferrari_488_gt3",
          mode: "race_group",
        });
        setSimStatus(next);
      }, "Live Demo Race started");
    }
  };

  const handleLaunchPreset = async (e: FormEvent) => {
    e.preventDefault();
    if (!launchRig || !selectedPresetId) return;
    await runAction(
      `launch-${launchRig.id}`,
      () =>
        api.rigs.walkupLaunch(launchRig.id, {
          presetId: selectedPresetId,
          driverId: selectedDriverId || null,
        }),
      `Launched preset on ${launchRig.name}`,
    );
    setLaunchRig(null);
    setSelectedDriverId("");
  };

  const handleAddRig = async (e: FormEvent) => {
    e.preventDefault();
    if (!newRigName.trim()) return;
    setBusyKey("add-rig");
    try {
      const res = await api.rigs.create({ name: newRigName.trim(), zone: newRigZone.trim() || "main" });
      setCreatedRigToken(res.rigToken);
      setNewRigName("");
      notify(`Created ${res.rig.name}`, "success");
      await loadAll();
    } catch (err) {
      notify(err instanceof Error ? err.message : "Failed to create rig", "error");
    } finally {
      setBusyKey(null);
    }
  };

  if (loading) return <LoadingState label="Connecting to Control Room..." />;

  return (
    <div className="space-y-5">
      {/* Page header & global actions */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="font-display text-3xl font-bold uppercase tracking-wide text-white">
            Control Room
          </h1>
          <p className="text-xs text-slate-400">
            Real-time rig telemetry, session clocks, and AI action approvals
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {waitingSessions.length > 0 && (
            <button
              type="button"
              disabled={busyKey !== null}
              onClick={() =>
                void runAction(
                  "group-clock",
                  () => api.sessions.startClock(waitingSessions[0]!.id),
                  "Group clock started",
                )
              }
              className="inline-flex items-center gap-1.5 rounded-lg border border-amber-500/40 bg-amber-500/15 px-3.5 py-2 text-xs font-semibold uppercase tracking-wider text-amber-200 hover:bg-amber-500/25"
            >
              <Clock className="h-3.5 w-3.5" />
              Start Group Clock
            </button>
          )}

          <button
            type="button"
            disabled={busyKey === "demo"}
            onClick={() => void handleToggleDemo()}
            className={`inline-flex items-center gap-1.5 rounded-lg px-3.5 py-2 text-xs font-semibold uppercase tracking-wider ${
              simStatus.active
                ? "border border-sky-400/50 bg-sky-500/20 text-sky-200 hover:bg-sky-500/30"
                : "op-btn-primary"
            }`}
          >
            {simStatus.active ? (
              <>
                <Square className="h-3.5 w-3.5 fill-current" />
                Stop Demo
              </>
            ) : (
              <>
                <Play className="h-3.5 w-3.5 fill-current" />
                Start Demo Race
              </>
            )}
          </button>

          <button
            type="button"
            onClick={() => {
              setCreatedRigToken(null);
              setAddRigOpen(true);
            }}
            className="op-btn-secondary inline-flex items-center gap-1.5 rounded-lg px-3 py-2 text-xs uppercase tracking-wider"
          >
            <Plus className="h-3.5 w-3.5" />
            Add Rig
          </button>

          <button
            type="button"
            onClick={() => void loadAll()}
            aria-label="Refresh control room"
            className="op-btn-secondary inline-flex items-center justify-center rounded-lg p-2"
          >
            <RefreshCw className="h-4 w-4" />
          </button>
        </div>
      </div>

      <ErrorBanner message={error} />

      {/* Inline AI Approval Banners */}
      {approvals.length > 0 && (
        <div className="space-y-2">
          {approvals.map((apr) => (
            <div
              key={apr.id}
              className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-amber-500/40 bg-amber-500/10 px-4 py-3"
            >
              <div className="flex items-start gap-3">
                <div className="mt-0.5 rounded-lg bg-amber-500/20 p-2 text-amber-300">
                  <Bot className="h-4 w-4" />
                </div>
                <div>
                  <div className="flex items-center gap-2">
                    <span className="font-mono-num text-[11px] font-bold uppercase tracking-wider text-amber-300">
                      AI Approval Required
                    </span>
                    <span className="rounded bg-[#0e1218] px-1.5 py-0.5 font-mono-num text-[11px] text-slate-300">
                      {apr.toolName}
                    </span>
                  </div>
                  <p className="mt-0.5 text-sm font-medium text-white">
                    {normalizeApprovalSummary(apr)}
                  </p>
                </div>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  disabled={busyKey === `apr-${apr.id}`}
                  onClick={() =>
                    void runAction(
                      `apr-${apr.id}`,
                      async () => {
                        await api.ai.approve(apr.id);
                        setApprovals((prev) => prev.filter((item) => item.id !== apr.id));
                      },
                      `Approved ${apr.toolName}`,
                    )
                  }
                  className="inline-flex items-center gap-1 rounded-lg bg-emerald-600 px-3 py-1.5 text-xs font-semibold uppercase tracking-wider text-white hover:bg-emerald-500"
                >
                  <Check className="h-3.5 w-3.5" />
                  Approve
                </button>
                <button
                  type="button"
                  disabled={busyKey === `apr-${apr.id}`}
                  onClick={() =>
                    void runAction(
                      `apr-${apr.id}`,
                      async () => {
                        await api.ai.reject(apr.id, "Rejected by staff");
                        setApprovals((prev) => prev.filter((item) => item.id !== apr.id));
                      },
                      `Rejected ${apr.toolName}`,
                    )
                  }
                  className="inline-flex items-center gap-1 rounded-lg border border-red-500/40 bg-red-500/15 px-3 py-1.5 text-xs font-semibold uppercase tracking-wider text-red-200 hover:bg-red-500/25"
                >
                  <X className="h-3.5 w-3.5" />
                  Reject
                </button>
              </div>
            </div>
          ))}
        </div>
      )}

      {/* KPI summary strip */}
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <MetricTile label="Active On Track" value={metrics.active} accent="emerald" />
        <MetricTile label="Waiting Start" value={metrics.waiting} accent="amber" />
        <MetricTile label="Online Rigs" value={`${metrics.online} / ${metrics.total}`} accent="sky" />
        <MetricTile
          label="Pending AI Actions"
          value={approvals.length}
          accent={approvals.length > 0 ? "primary" : undefined}
        />
      </div>

      {/* Live Rig Grid */}
      {rigs.length === 0 ? (
        <EmptyState
          title="No rigs registered yet"
          description="Start the built-in Live Demo Race to spin up simulated rigs immediately, or add your physical simulator bays."
          action={
            <div className="flex flex-wrap justify-center gap-2">
              <button
                type="button"
                onClick={() => void handleToggleDemo()}
                className="op-btn-primary inline-flex items-center gap-1.5 rounded-lg px-4 py-2 text-xs uppercase tracking-wider"
              >
                <Play className="h-3.5 w-3.5 fill-current" /> Start Demo Race
              </button>
              <button
                type="button"
                onClick={() => setAddRigOpen(true)}
                className="op-btn-secondary inline-flex items-center gap-1.5 rounded-lg px-4 py-2 text-xs uppercase tracking-wider"
              >
                <Plus className="h-3.5 w-3.5" /> Add Rig
              </button>
            </div>
          }
        />
      ) : (
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3 2xl:grid-cols-4">
          {rigs.map((rig) => {
            const telemetry = stream.telemetryByRig[rig.id];
            const session = rig.activeSessionId ? sessionMap.get(rig.activeSessionId) : undefined;
            const driver = rig.activeDriverId ? driverMap.get(rig.activeDriverId) : undefined;
            const isPaused = rig.status === "paused";
            const isWaiting = rig.status === "waiting_start";
            const hasSession = Boolean(rig.activeSessionId);

            return (
              <article
                key={rig.id}
                className="op-panel flex flex-col justify-between overflow-hidden transition-colors hover:border-[#39465e]"
              >
                {/* Header */}
                <div className="border-b border-[#273041] bg-[#0e1218] px-4 py-3">
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="flex items-center gap-2">
                        <span className="font-mono-num text-xs text-slate-500">
                          #{String(rig.number).padStart(2, "0")}
                        </span>
                        <h3 className="truncate font-display text-xl font-bold uppercase tracking-wide text-white">
                          {rig.name}
                        </h3>
                      </div>
                      <div className="mt-1 flex flex-wrap items-center gap-1.5">
                        <span className="text-[11px] uppercase tracking-wider text-slate-400">
                          {rig.zone}
                        </span>
                        <CheckBadge status={rig.lastCheckStatus} />
                      </div>
                    </div>
                    <StatusBadge status={rig.status} />
                  </div>
                </div>

                {/* Live telemetry & session details */}
                <div className="space-y-3 p-4">
                  <div className="flex items-center justify-between gap-2">
                    <div className="min-w-0">
                      <div className="text-[10px] uppercase tracking-wider text-slate-500">Driver</div>
                      <div className="truncate text-sm font-semibold text-white">
                        {driver?.displayName ?? (rig.activeDriverPublicId ? `Driver ${rig.activeDriverPublicId.slice(0, 6)}` : "Unassigned")}
                      </div>
                    </div>
                    <SimBadge sim={rig.activeSim ?? session?.sim} />
                  </div>

                  <div className="grid grid-cols-2 gap-2 rounded-lg border border-[#202836] bg-[#0c0f15] p-2.5 text-xs">
                    <div>
                      <div className="text-[10px] uppercase tracking-wider text-slate-500">Track</div>
                      <div className="truncate font-medium text-slate-200">
                        {telemetry?.trackSlug ?? session?.trackSlug ?? "—"}
                      </div>
                    </div>
                    <div>
                      <div className="text-[10px] uppercase tracking-wider text-slate-500">Car</div>
                      <div className="truncate font-medium text-slate-200">
                        {telemetry?.carSlug ?? session?.carSlug ?? "—"}
                      </div>
                    </div>
                  </div>

                  <div className="grid grid-cols-3 gap-2 text-center">
                    <div className="rounded-lg bg-[#161c27] px-2 py-2">
                      <div className="text-[10px] uppercase text-slate-500">Speed</div>
                      <div className="font-mono-num text-sm font-semibold text-white">
                        {telemetry ? formatSpeed(telemetry.speedKmh) : "—"}
                      </div>
                    </div>
                    <div className="rounded-lg bg-[#161c27] px-2 py-2">
                      <div className="text-[10px] uppercase text-slate-500">Last Lap</div>
                      <div className="font-mono-num text-sm font-semibold text-emerald-300">
                        {telemetry?.lastLapMs ? formatLapTime(telemetry.lastLapMs) : "--:--.---"}
                      </div>
                    </div>
                    <div className="rounded-lg bg-[#161c27] px-2 py-2">
                      <div className="text-[10px] uppercase text-slate-500">Clock</div>
                      <div className="font-mono-num text-sm font-semibold text-amber-300">
                        {rig.status === "paused"
                          ? formatRemainingMs(rig.remainingMsOnPause)
                          : formatCountdown(rig.clockEndsAt, nowMs)}
                      </div>
                    </div>
                  </div>
                </div>

                {/* 1-click actions */}
                <div className="grid grid-cols-3 gap-1.5 border-t border-[#273041] bg-[#0e1218] p-2.5">
                  {isWaiting ? (
                    <button
                      type="button"
                      disabled={busyKey !== null}
                      onClick={() =>
                        void runAction(`clk-${rig.id}`, () => api.rigs.startClock(rig.id), `Started clock on ${rig.name}`)
                      }
                      className="col-span-2 inline-flex items-center justify-center gap-1 rounded-md bg-emerald-600 px-2 py-1.5 text-[11px] font-semibold uppercase tracking-wide text-white hover:bg-emerald-500"
                    >
                      <Play className="h-3 w-3" /> Start Clock
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={() => {
                        setLaunchRig(rig);
                        if (!selectedPresetId && presets[0]) setSelectedPresetId(presets[0].id);
                      }}
                      className="inline-flex items-center justify-center gap-1 rounded-md bg-[var(--op-primary)] px-2 py-1.5 text-[11px] font-semibold uppercase tracking-wide text-white hover:brightness-110"
                    >
                      <Rocket className="h-3 w-3" /> Launch
                    </button>
                  )}

                  {!isWaiting && (
                    <button
                      type="button"
                      disabled={!hasSession || busyKey !== null}
                      onClick={() =>
                        void runAction(
                          `ext5-${rig.id}`,
                          () => api.rigs.extend(rig.id, 300),
                          `Added +5m to ${rig.name}`,
                        )
                      }
                      className="op-btn-secondary inline-flex items-center justify-center gap-1 rounded-md px-2 py-1.5 font-mono-num text-[11px]"
                    >
                      <TimerReset className="h-3 w-3" /> +5m
                    </button>
                  )}

                  <button
                    type="button"
                    disabled={!hasSession || busyKey !== null}
                    onClick={() =>
                      void runAction(
                        `ext15-${rig.id}`,
                        () => api.rigs.extend(rig.id, 900),
                        `Added +15m to ${rig.name}`,
                      )
                    }
                    className="op-btn-secondary inline-flex items-center justify-center rounded-md px-2 py-1.5 font-mono-num text-[11px]"
                  >
                    +15m
                  </button>

                  <button
                    type="button"
                    disabled={!hasSession || busyKey !== null}
                    onClick={() =>
                      void runAction(
                        `pr-${rig.id}`,
                        () => (isPaused ? api.rigs.resume(rig.id) : api.rigs.pause(rig.id, "staff_pause")),
                        isPaused ? `Resumed ${rig.name}` : `Paused ${rig.name}`,
                      )
                    }
                    className="op-btn-secondary inline-flex items-center justify-center gap-1 rounded-md px-2 py-1.5 text-[11px]"
                  >
                    {isPaused ? <Play className="h-3 w-3" /> : <Pause className="h-3 w-3" />}
                    {isPaused ? "Resume" : "Pause"}
                  </button>

                  <button
                    type="button"
                    disabled={!hasSession || busyKey !== null}
                    onClick={() =>
                      void runAction(`end-${rig.id}`, () => api.rigs.end(rig.id), `Ended session on ${rig.name}`)
                    }
                    className="inline-flex items-center justify-center gap-1 rounded-md border border-red-500/35 bg-red-500/10 px-2 py-1.5 text-[11px] font-medium text-red-300 hover:bg-red-500/20 disabled:opacity-40"
                  >
                    <Square className="h-3 w-3" /> End
                  </button>

                  <button
                    type="button"
                    disabled={busyKey !== null}
                    onClick={() =>
                      void runAction(`chk-${rig.id}`, () => api.rigs.check(rig.id), `Rig check sent to ${rig.name}`)
                    }
                    className="op-btn-secondary inline-flex items-center justify-center gap-1 rounded-md px-2 py-1.5 text-[11px]"
                  >
                    <ShieldCheck className="h-3 w-3" /> Check
                  </button>
                </div>
              </article>
            );
          })}
        </div>
      )}

      {/* Launch Preset Modal */}
      <Modal
        open={launchRig !== null}
        title={launchRig ? `Launch Preset — ${launchRig.name}` : "Launch Preset"}
        onClose={() => setLaunchRig(null)}
      >
        {presets.length === 0 ? (
          <EmptyState
            title="No launch presets configured"
            description="Create launch presets via API or start the Live Demo Race to test rigs."
          />
        ) : (
          <form onSubmit={handleLaunchPreset} className="space-y-4">
            <div>
              <label className="mb-1.5 block text-xs font-semibold uppercase tracking-wider text-slate-300">
                Preset
              </label>
              <select
                value={selectedPresetId}
                onChange={(e) => setSelectedPresetId(e.target.value)}
                className="op-input"
              >
                {presets.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name} ({p.sim.toUpperCase()} · {p.trackSlug} · {p.durationMinutes}m)
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="mb-1.5 block text-xs font-semibold uppercase tracking-wider text-slate-300">
                Assign Driver (optional)
              </label>
              <select
                value={selectedDriverId}
                onChange={(e) => setSelectedDriverId(e.target.value)}
                className="op-input"
              >
                <option value="">Guest / Walk-up</option>
                {drivers.map((d) => (
                  <option key={d.id} value={d.id}>
                    {d.displayName} (@{d.handle})
                  </option>
                ))}
              </select>
            </div>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setLaunchRig(null)}
                className="op-btn-secondary rounded-lg px-4 py-2 text-xs uppercase tracking-wider"
              >
                Cancel
              </button>
              <button
                type="submit"
                className="op-btn-primary rounded-lg px-4 py-2 text-xs uppercase tracking-wider"
              >
                Launch Session
              </button>
            </div>
          </form>
        )}
      </Modal>

      {/* Add Rig Modal */}
      <Modal
        open={addRigOpen}
        title="Register New Rig"
        onClose={() => setAddRigOpen(false)}
      >
        <form onSubmit={handleAddRig} className="space-y-4">
          {createdRigToken && (
            <div className="rounded-lg border border-emerald-500/40 bg-emerald-500/10 p-3">
              <div className="text-xs font-semibold uppercase tracking-wider text-emerald-300">
                Rig Agent Token (Copy now — shown once)
              </div>
              <code className="mt-1 block break-all rounded bg-[#0a0c10] p-2 font-mono-num text-xs text-white">
                {createdRigToken}
              </code>
            </div>
          )}
          <div>
            <label htmlFor="new-rig-name" className="mb-1.5 block text-xs font-semibold uppercase tracking-wider text-slate-300">
              Rig Name
            </label>
            <input
              id="new-rig-name"
              required
              value={newRigName}
              onChange={(e) => setNewRigName(e.target.value)}
              placeholder="Bay 05"
              className="op-input"
            />
          </div>
          <div>
            <label htmlFor="new-rig-zone" className="mb-1.5 block text-xs font-semibold uppercase tracking-wider text-slate-300">
              Zone
            </label>
            <input
              id="new-rig-zone"
              value={newRigZone}
              onChange={(e) => setNewRigZone(e.target.value)}
              placeholder="main"
              className="op-input"
            />
          </div>
          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={() => setAddRigOpen(false)}
              className="op-btn-secondary rounded-lg px-4 py-2 text-xs uppercase tracking-wider"
            >
              Close
            </button>
            <button
              type="submit"
              disabled={busyKey === "add-rig"}
              className="op-btn-primary inline-flex items-center gap-1.5 rounded-lg px-4 py-2 text-xs uppercase tracking-wider"
            >
              <Activity className="h-3.5 w-3.5" /> Create Rig
            </button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
