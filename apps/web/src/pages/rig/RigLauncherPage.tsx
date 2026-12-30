/**
 * Copyright (c) 2026 JBC Software Development LLC & OpenPit Contributors
 * SPDX-License-Identifier: MIT
 */
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useParams, useSearchParams } from "react-router-dom";
import type { RigLauncherPolicy, SessionMode, SimId } from "@openpit/protocol";
import {
  Car,
  Clock,
  Flag,
  Gamepad2,
  Heart,
  Lock,
  Pause,
  Play,
  Trophy,
  Users,
} from "lucide-react";
import { api, getKioskToken, getRigToken } from "../../lib/api.js";
import { useToast, useVenue } from "../../lib/context.js";
import {
  type GamepadNavAction,
  useGamepadNavigation,
} from "../../lib/gamepad.js";
import {
  formatCountdown,
  formatLapTime,
  formatRemainingMs,
  formatSpeed,
} from "../../lib/format.js";
import { QrCodeSvg } from "../../lib/qr.js";
import { CAR_CATALOG, TRACK_CATALOG } from "../../lib/track-map.js";
import type { AdminRig, LaunchPreset, PublicGroupSummary } from "../../lib/types.js";
import { isHexColor, safeAssetUrl } from "../../lib/validation.js";
import { mergeRigUpdate, type RigInputNavEvent, useVenueStream } from "../../lib/ws.js";
import { ErrorBanner, LoadingState, SimBadge, StatusBadge } from "../../components/ui.js";

const AUTO_START_FAILSAFE_MS = 15 * 60 * 1000;
const TABS = ["presets", "groups", "catalog"] as const;
type LauncherTab = (typeof TABS)[number];

interface ScoreCardSnapshot {
  endedReason: string;
  sim: SimId | null;
  trackSlug: string | null;
  carSlug: string | null;
  bestLapMs: number | null;
  lastLapMs: number | null;
  lapCount: number;
  topSpeedKmh: number;
  trafficScore: number | null;
  trafficCombo: number | null;
}

export function RigLauncherPage() {
  const { rigId = "rig-1" } = useParams<{ rigId: string }>();
  const [searchParams] = useSearchParams();
  const { venue } = useVenue();
  const { notify } = useToast();

  const authToken = searchParams.get("token") ?? getRigToken() ?? getKioskToken() ?? null;
  const rigApi = useMemo(() => api, []);

  const [rig, setRig] = useState<AdminRig | null>(null);
  const [policy, setPolicy] = useState<RigLauncherPolicy>("locked_to_staff");
  const [presets, setPresets] = useState<LaunchPreset[]>([]);
  const [groups, setGroups] = useState<PublicGroupSummary[]>([]);
  const [loading, setLoading] = useState(true);
  const [actionError, setActionError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const [awake, setAwake] = useState(false);
  const [activeTab, setActiveTab] = useState<LauncherTab>("presets");
  const [selectedIndex, setSelectedIndex] = useState(0);
  const [catalogTrackIdx, setCatalogTrackIdx] = useState(0);
  const [catalogCarIdx, setCatalogCarIdx] = useState(0);
  const [catalogMode, setCatalogMode] = useState<SessionMode>("hotlap");
  const [catalogDuration, setCatalogDuration] = useState(15);

  const [scoreCard, setScoreCard] = useState<ScoreCardSnapshot | null>(null);
  const [nowMs, setNowMs] = useState(() => Date.now());

  const prevStatusRef = useRef<AdminRig["status"] | null>(null);
  const topSpeedRef = useRef(0);
  const lastFrameRef = useRef<{
    sim: SimId | null;
    trackSlug: string | null;
    carSlug: string | null;
    bestLapMs: number | null;
    lastLapMs: number | null;
    lapNumber: number;
  }>({
    sim: null,
    trackSlug: null,
    carSlug: null,
    bestLapMs: null,
    lastLapMs: null,
    lapNumber: 0,
  });

  const primaryColor = isHexColor(venue.primaryColor) ? venue.primaryColor.trim() : "#ff3b30";
  const accentColor = isHexColor(venue.accentColor) ? venue.accentColor.trim() : "#00e5a0";
  const safeLogo = safeAssetUrl(venue.logoUrl);
  const safeIdleVideo = safeAssetUrl(venue.idleVideoUrl);

  const authHeaders = useMemo(() => {
    const h: Record<string, string> = {};
    if (authToken) h.Authorization = `Bearer ${authToken}`;
    return h;
  }, [authToken]);

  const loadLauncherData = useCallback(async () => {
    setLoading(true);
    try {
      const [rigRes, policyRes, presetsRes, groupsRes] = await Promise.allSettled([
        fetch(`/api/v1/rigs/${encodeURIComponent(rigId)}`, {
          credentials: "include",
          headers: authHeaders,
        }).then(async (r) => (r.ok ? ((await r.json()) as { rig: AdminRig }) : null)),
        fetch(`/api/v1/rigs/${encodeURIComponent(rigId)}/policy`, {
          credentials: "include",
          headers: authHeaders,
        }).then(async (r) =>
          r.ok ? ((await r.json()) as { launcherPolicy: RigLauncherPolicy }) : null,
        ),
        fetch("/api/v1/presets", {
          credentials: "include",
          headers: authHeaders,
        }).then(async (r) => (r.ok ? ((await r.json()) as { presets: LaunchPreset[] }) : null)),
        rigApi.public.groups(),
      ]);

      if (rigRes.status === "fulfilled" && rigRes.value?.rig) {
        setRig(rigRes.value.rig);
        setPolicy(rigRes.value.rig.launcherPolicy);
        prevStatusRef.current = rigRes.value.rig.status;
      }
      if (policyRes.status === "fulfilled" && policyRes.value?.launcherPolicy) {
        setPolicy(policyRes.value.launcherPolicy);
      }
      if (presetsRes.status === "fulfilled" && presetsRes.value?.presets) {
        setPresets(presetsRes.value.presets);
      }
      if (groupsRes.status === "fulfilled" && groupsRes.value?.groups) {
        setGroups(groupsRes.value.groups);
      }
    } finally {
      setLoading(false);
    }
  }, [rigId, authHeaders, rigApi]);

  useEffect(() => {
    void loadLauncherData();
  }, [loadLauncherData]);

  useEffect(() => {
    const id = window.setInterval(() => setNowMs(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, []);

  const showScoreCardFromSnapshot = useCallback(
    (reason: string, trafficScore: number | null, trafficCombo: number | null) => {
      const f = lastFrameRef.current;
      setScoreCard({
        endedReason: reason,
        sim: f.sim,
        trackSlug: f.trackSlug,
        carSlug: f.carSlug,
        bestLapMs: f.bestLapMs,
        lastLapMs: f.lastLapMs,
        lapCount: f.lapNumber,
        topSpeedKmh: topSpeedRef.current,
        trafficScore,
        trafficCombo,
      });
      setAwake(false);
      topSpeedRef.current = 0;
    },
    [],
  );

  const launchPreset = useCallback(
    async (preset: LaunchPreset) => {
      setBusy(true);
      setActionError(null);
      try {
        const res = await fetch(`/api/v1/rigs/${encodeURIComponent(rigId)}/walkup-launch`, {
          method: "POST",
          credentials: "include",
          headers: { ...authHeaders, "Content-Type": "application/json" },
          body: JSON.stringify({ presetId: preset.id }),
        });
        if (!res.ok) {
          const payload = (await res.json().catch(() => ({}))) as { error?: string };
          throw new Error(payload.error ?? `Launch failed (${res.status})`);
        }
        const data = (await res.json()) as { rig?: AdminRig };
        if (data.rig) {
          setRig((prev) => (prev ? mergeRigUpdate(prev, data.rig!) : data.rig!));
        }
        setScoreCard(null);
        notify(`Launching ${preset.name}`, "success");
      } catch (err) {
        setActionError(err instanceof Error ? err.message : "Could not launch preset");
      } finally {
        setBusy(false);
      }
    },
    [rigId, authHeaders, notify],
  );

  const launchCustom = useCallback(async (overrideTrackIdx?: number) => {
    const track = TRACK_CATALOG[overrideTrackIdx ?? catalogTrackIdx] ?? TRACK_CATALOG[0]!;
    const car = CAR_CATALOG[catalogCarIdx] ?? CAR_CATALOG[0]!;
    const sim: SimId = car.sims.includes("ac") ? "ac" : car.sims[0] ?? "ac";
    setBusy(true);
    setActionError(null);
    try {
      const res = await fetch(`/api/v1/rigs/${encodeURIComponent(rigId)}/walkup-launch`, {
        method: "POST",
        credentials: "include",
        headers: { ...authHeaders, "Content-Type": "application/json" },
        body: JSON.stringify({
          sim,
          trackSlug: track.slug,
          carSlug: car.slug,
          mode: catalogMode,
          durationMinutes: catalogDuration,
        }),
      });
      if (!res.ok) {
        const payload = (await res.json().catch(() => ({}))) as { error?: string };
        throw new Error(payload.error ?? `Launch failed (${res.status})`);
      }
      const data = (await res.json()) as { rig?: AdminRig };
      if (data.rig) {
        setRig((prev) => (prev ? mergeRigUpdate(prev, data.rig!) : data.rig!));
      }
      setScoreCard(null);
      notify(`Launching ${track.name}`, "success");
    } catch (err) {
      setActionError(err instanceof Error ? err.message : "Could not launch session");
    } finally {
      setBusy(false);
    }
  }, [rigId, authHeaders, catalogTrackIdx, catalogCarIdx, catalogMode, catalogDuration, notify]);

  const hostGroup = useCallback(async () => {
    const track = TRACK_CATALOG[catalogTrackIdx] ?? TRACK_CATALOG[0]!;
    const car = CAR_CATALOG[catalogCarIdx] ?? CAR_CATALOG[0]!;
    setBusy(true);
    setActionError(null);
    try {
      const res = await fetch("/api/v1/groups", {
        method: "POST",
        credentials: "include",
        headers: { ...authHeaders, "Content-Type": "application/json" },
        body: JSON.stringify({
          title: `${rig?.name ?? rigId} Lobby`,
          mode: "race_group",
          sim: "ac",
          trackSlug: track.slug,
          carSlug: car.slug,
          durationMinutes: catalogDuration,
          rigIds: [rigId],
          serverMode: "external",
          selfHosted: true,
        }),
      });
      if (!res.ok) {
        const payload = (await res.json().catch(() => ({}))) as { error?: string };
        throw new Error(payload.error ?? `Host group failed (${res.status})`);
      }
      const data = (await res.json()) as { rigs?: AdminRig[] };
      const updated = data.rigs?.find((r) => r.id === rigId);
      if (updated) {
        setRig((prev) => (prev ? mergeRigUpdate(prev, updated) : updated));
      }
      notify("Group lobby created", "success");
    } catch (err) {
      setActionError(err instanceof Error ? err.message : "Could not host group");
    } finally {
      setBusy(false);
    }
  }, [authHeaders, catalogTrackIdx, catalogCarIdx, catalogDuration, rig?.name, rigId, notify]);

  const joinGroup = useCallback(
    async (group: PublicGroupSummary) => {
      setBusy(true);
      setActionError(null);
      try {
        const res = await fetch(`/api/v1/groups/${encodeURIComponent(group.id)}/join`, {
          method: "POST",
          credentials: "include",
          headers: { ...authHeaders, "Content-Type": "application/json" },
          body: JSON.stringify({ rigId }),
        });
        if (!res.ok) {
          const payload = (await res.json().catch(() => ({}))) as { error?: string };
          throw new Error(payload.error ?? `Join failed (${res.status})`);
        }
        const data = (await res.json()) as { rig?: AdminRig };
        if (data.rig) {
          setRig((prev) => (prev ? mergeRigUpdate(prev, data.rig!) : data.rig!));
        }
        notify(`Joined ${group.title ?? group.trackSlug}`, "success");
      } catch (err) {
        setActionError(err instanceof Error ? err.message : "Could not join group");
      } finally {
        setBusy(false);
      }
    },
    [authHeaders, rigId, notify],
  );

  const rigStatus = rig?.status ?? "idle";
  const isRunningView = rigStatus === "running" || rigStatus === "demo" || rigStatus === "paused";
  const isWaitingView = rigStatus === "waiting_start";

  const activeItemCount = useMemo(() => {
    if (activeTab === "presets") return Math.max(1, presets.length);
    if (activeTab === "groups") return 1 + groups.length; // index 0 = Host Lobby
    return Math.max(1, TRACK_CATALOG.length);
  }, [activeTab, presets.length, groups.length]);

  useEffect(() => {
    setSelectedIndex(0);
  }, [activeTab]);

  const handleNavAction = useCallback(
    (action: GamepadNavAction) => {
      if (isRunningView || isWaitingView) {
        return;
      }

      if (scoreCard) {
        if (action === "confirm" || action === "back" || action === "menu") {
          setScoreCard(null);
        }
        return;
      }

      if (!awake) {
        setAwake(true);
        return;
      }

      if (policy === "locked_to_staff") {
        if (action === "back") {
          setAwake(false);
        }
        return;
      }

      switch (action) {
        case "left": {
          const idx = TABS.indexOf(activeTab);
          setActiveTab(TABS[(idx - 1 + TABS.length) % TABS.length]!);
          break;
        }
        case "right":
        case "menu": {
          const idx = TABS.indexOf(activeTab);
          setActiveTab(TABS[(idx + 1) % TABS.length]!);
          break;
        }
        case "up":
          setSelectedIndex((prev) => (prev - 1 + activeItemCount) % activeItemCount);
          break;
        case "down":
          setSelectedIndex((prev) => (prev + 1) % activeItemCount);
          break;
        case "back":
          setAwake(false);
          break;
        case "confirm": {
          if (busy) return;
          if (activeTab === "presets") {
            const preset = presets[selectedIndex];
            if (preset) void launchPreset(preset);
          } else if (activeTab === "groups") {
            if (selectedIndex === 0) {
              void hostGroup();
            } else {
              const group = groups[selectedIndex - 1];
              if (group) void joinGroup(group);
            }
          } else if (activeTab === "catalog" && policy === "full_self_service") {
            const nextTrackIdx = selectedIndex % TRACK_CATALOG.length;
            setCatalogTrackIdx(nextTrackIdx);
            void launchCustom(nextTrackIdx);
          }
          break;
        }
      }
    },
    [
      isRunningView,
      isWaitingView,
      scoreCard,
      awake,
      policy,
      activeTab,
      activeItemCount,
      selectedIndex,
      busy,
      presets,
      groups,
      launchPreset,
      hostGroup,
      joinGroup,
      launchCustom,
    ],
  );

  const handleWsInputNav = useCallback(
    (ev: RigInputNavEvent) => {
      if (ev.rigId === rigId) {
        handleNavAction(ev.action);
      }
    },
    [rigId, handleNavAction],
  );

  const stream = useVenueStream({
    channel: "all",
    token: authToken,
    onInputNav: handleWsInputNav,
  });

  useGamepadNavigation({
    onAction: (action) => handleNavAction(action),
    enabled: !isRunningView && !isWaitingView,
  });

  // React to live WS rig updates (staff preemption & Score Card transition)
  useEffect(() => {
    const incoming = stream.latestRigs[rigId];
    if (!incoming) return;
    setPolicy(incoming.launcherPolicy);
    setRig((prev) => (prev ? mergeRigUpdate(prev, incoming) : (incoming as AdminRig)));

    const prevStatus = prevStatusRef.current;
    const wasActive =
      prevStatus === "running" || prevStatus === "demo" || prevStatus === "paused";
    const nowEnded = incoming.status === "idle" || incoming.status === "ending";
    if (wasActive && nowEnded) {
      const traffic = stream.trafficByRig[rigId];
      showScoreCardFromSnapshot(
        "Session Complete",
        traffic ? traffic.totalScore : null,
        traffic ? traffic.combo : null,
      );
    } else if (
      incoming.status === "waiting_start" ||
      incoming.status === "running" ||
      incoming.status === "demo"
    ) {
      setScoreCard(null);
    }
    prevStatusRef.current = incoming.status;
  }, [stream.latestRigs, stream.trafficByRig, rigId, showScoreCardFromSnapshot]);

  // Track live telemetry for HUD & Score Card snapshot
  const liveFrame = stream.telemetryByRig[rigId] ?? null;
  const liveTraffic = stream.trafficByRig[rigId] ?? null;

  useEffect(() => {
    if (!liveFrame) return;
    if (liveFrame.speedKmh > topSpeedRef.current) {
      topSpeedRef.current = liveFrame.speedKmh;
    }
    lastFrameRef.current = {
      sim: liveFrame.sim,
      trackSlug: liveFrame.trackSlug,
      carSlug: liveFrame.carSlug,
      bestLapMs: liveFrame.bestLapMs ?? lastFrameRef.current.bestLapMs,
      lastLapMs: liveFrame.lastLapMs ?? lastFrameRef.current.lastLapMs,
      lapNumber: liveFrame.lapNumber,
    };
  }, [liveFrame]);

  useEffect(() => {
    if (liveTraffic?.type === "lives_exhausted") {
      showScoreCardFromSnapshot("Out of Lives", liveTraffic.totalScore, liveTraffic.combo);
    }
  }, [liveTraffic, showScoreCardFromSnapshot]);

  const failsafeRemainingMs = useMemo(() => {
    if (!rig?.clockWaitingSince) return AUTO_START_FAILSAFE_MS;
    const startMs = Date.parse(rig.clockWaitingSince);
    if (!Number.isFinite(startMs)) return AUTO_START_FAILSAFE_MS;
    return Math.max(0, startMs + AUTO_START_FAILSAFE_MS - nowMs);
  }, [rig?.clockWaitingSince, nowMs]);

  if (loading && !rig) {
    return (
      <div className="op-grid-bg flex min-h-screen items-center justify-center bg-[#0a0c10]">
        <LoadingState label={`Connecting ${rigId}...`} />
      </div>
    );
  }

  const rigDisplayName = rig?.name ?? rigId.toUpperCase();
  const publicBoardsUrl =
    typeof window !== "undefined" ? `${window.location.origin}/leaderboards` : "/leaderboards";

  // 1. Running / Paused / Demo HUD
  if (isRunningView) {
    const rpmPct = liveFrame ? Math.min(100, Math.round((liveFrame.rpm / 9000) * 100)) : 0;
    const totalLives = liveTraffic ? Math.max(3, liveTraffic.livesRemaining) : 0;
    return (
      <div
        className="flex min-h-screen flex-col justify-between bg-[#06080c] p-8 text-white select-none"
        style={{ borderTop: `5px solid ${primaryColor}` }}
      >
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-3">
            <StatusBadge status={rigStatus} />
            <span className="font-display text-3xl font-bold uppercase tracking-wide">
              {rigDisplayName}
            </span>
            {liveFrame?.sim && <SimBadge sim={liveFrame.sim} />}
          </div>
          <div className="flex items-center gap-4 font-mono-num text-2xl font-semibold text-white">
            <Clock className="h-5 w-5 text-slate-400" />
            <span>
              {rigStatus === "paused"
                ? formatRemainingMs(rig?.remainingMsOnPause)
                : formatCountdown(rig?.clockEndsAt, nowMs)}
            </span>
          </div>
        </div>

        {rigStatus === "paused" && (
          <div className="mx-auto my-6 flex items-center gap-3 rounded-2xl border border-amber-500/40 bg-amber-500/15 px-8 py-4">
            <Pause className="h-8 w-8 text-amber-300" />
            <span className="font-display text-4xl font-bold uppercase tracking-wide text-amber-200">
              Session Paused By Staff
            </span>
          </div>
        )}

        <div className="grid grid-cols-1 items-center gap-8 md:grid-cols-3">
          <div className="op-panel p-6 text-center">
            <div className="text-xs font-semibold uppercase tracking-[0.2em] text-slate-400">
              Lap / Best
            </div>
            <div className="mt-2 font-display text-6xl font-bold tabular-nums text-white">
              {liveFrame ? `L${liveFrame.lapNumber}` : "—"}
            </div>
            <div className="mt-1 font-mono-num text-xl text-emerald-400 tabular-nums">
              {formatLapTime(liveFrame?.bestLapMs)}
            </div>
          </div>

          <div className="flex flex-col items-center text-center">
            <div
              className="font-display text-8xl font-bold leading-none tabular-nums"
              style={{ color: accentColor }}
            >
              {formatSpeed(liveFrame?.speedKmh ?? 0)}
            </div>
            <div className="mt-2 font-mono-num text-2xl font-semibold text-slate-300">
              GEAR {liveFrame ? (liveFrame.gear <= 0 ? (liveFrame.gear < 0 ? "R" : "N") : liveFrame.gear) : "N"}
            </div>
            <div className="mt-5 h-3 w-full max-w-md overflow-hidden rounded-full bg-[#1b212c]">
              <div
                className="h-full transition-all duration-100"
                style={{ width: `${rpmPct}%`, backgroundColor: rpmPct > 85 ? primaryColor : accentColor }}
              />
            </div>
          </div>

          <div className="op-panel p-6 text-center">
            {liveTraffic ? (
              <>
                <div className="text-xs font-semibold uppercase tracking-[0.2em] text-slate-400">
                  Traffic Score
                </div>
                <div className="mt-2 font-display text-6xl font-bold tabular-nums text-white">
                  {liveTraffic.totalScore.toLocaleString()}
                </div>
                <div className="mt-2 flex items-center justify-center gap-1.5">
                  {Array.from({ length: totalLives }).map((_, i) => (
                    <Heart
                      key={i}
                      className={`h-6 w-6 ${
                        i < liveTraffic.livesRemaining
                          ? "fill-rose-500 text-rose-500"
                          : "text-slate-700"
                      }`}
                    />
                  ))}
                  <span className="ml-2 font-mono-num text-sm text-amber-300">
                    {liveTraffic.combo}x
                  </span>
                </div>
              </>
            ) : (
              <>
                <div className="text-xs font-semibold uppercase tracking-[0.2em] text-slate-400">
                  Current Lap
                </div>
                <div className="mt-2 font-mono-num text-5xl font-bold tabular-nums text-white">
                  {formatLapTime(liveFrame?.currentLapMs)}
                </div>
                <div className="mt-1 font-mono-num text-sm text-slate-400">
                  Last {formatLapTime(liveFrame?.lastLapMs)}
                </div>
              </>
            )}
          </div>
        </div>

        <div className="flex items-center justify-between font-mono-num text-xs uppercase tracking-wider text-slate-500">
          <span>{liveFrame?.trackSlug ?? rig?.activeSim ?? "LIVE TELEMETRY"}</span>
          <span>{liveFrame?.carSlug ?? ""}</span>
        </div>
      </div>
    );
  }

  // 2. Waiting Start Countdown Screen
  if (isWaitingView) {
    return (
      <div
        className="op-grid-bg flex min-h-screen flex-col items-center justify-center bg-[#0a0c10] p-8 text-center select-none"
        style={{ borderTop: `5px solid ${accentColor}` }}
      >
        <div className="op-panel max-w-2xl w-full space-y-6 p-10">
          <div className="inline-flex items-center gap-2 rounded-full border border-amber-500/40 bg-amber-500/15 px-4 py-1.5 font-mono-num text-xs font-semibold uppercase tracking-widest text-amber-300">
            <Flag className="h-4 w-4 animate-op-pulse" /> {rigDisplayName}
          </div>
          <h1 className="font-display text-6xl font-bold uppercase tracking-wide text-white">
            Ready — Waiting for Clock
          </h1>
          <p className="text-base text-slate-400">
            Your simulator is loading. The session timer starts when staff presses Start Clock or
            automatically when the failsafe expires.
          </p>
          <div className="rounded-xl border border-[#273041] bg-[#0e1218] px-6 py-5">
            <div className="font-mono-num text-xs uppercase tracking-[0.2em] text-slate-500">
              15m Auto-Start Failsafe
            </div>
            <div className="mt-1 font-mono-num text-5xl font-bold tabular-nums text-amber-300">
              {formatRemainingMs(failsafeRemainingMs)}
            </div>
          </div>
        </div>
      </div>
    );
  }

  // 3. Score Card after session end or zero-lives traffic end
  if (scoreCard) {
    return (
      <div
        className="op-grid-bg flex min-h-screen flex-col items-center justify-center bg-[#0a0c10] p-8 text-center select-none"
        style={{ borderTop: `5px solid ${primaryColor}` }}
      >
        <div className="op-panel max-w-2xl w-full space-y-6 p-10">
          <Trophy className="mx-auto h-14 w-14 text-amber-400" />
          <div>
            <div className="font-mono-num text-xs uppercase tracking-[0.2em] text-slate-400">
              {rigDisplayName} • {scoreCard.endedReason}
            </div>
            <h1 className="mt-1 font-display text-6xl font-bold uppercase tracking-wide text-white">
              Session Score Card
            </h1>
          </div>

          <div className="grid grid-cols-2 gap-4 text-left sm:grid-cols-3">
            <div className="rounded-xl border border-[#273041] bg-[#0e1218] p-4">
              <div className="text-[11px] uppercase tracking-wider text-slate-500">Best Lap</div>
              <div className="mt-1 font-mono-num text-2xl font-bold text-emerald-400 tabular-nums">
                {formatLapTime(scoreCard.bestLapMs)}
              </div>
            </div>
            <div className="rounded-xl border border-[#273041] bg-[#0e1218] p-4">
              <div className="text-[11px] uppercase tracking-wider text-slate-500">Laps</div>
              <div className="mt-1 font-mono-num text-2xl font-bold text-white tabular-nums">
                {scoreCard.lapCount}
              </div>
            </div>
            <div className="rounded-xl border border-[#273041] bg-[#0e1218] p-4">
              <div className="text-[11px] uppercase tracking-wider text-slate-500">Top Speed</div>
              <div className="mt-1 font-mono-num text-2xl font-bold text-white tabular-nums">
                {formatSpeed(scoreCard.topSpeedKmh)}
              </div>
            </div>
          </div>

          {scoreCard.trafficScore !== null && (
            <div className="rounded-xl border border-amber-500/30 bg-amber-500/10 p-4">
              <div className="text-xs uppercase tracking-widest text-amber-300">
                Final Traffic Score
              </div>
              <div className="mt-1 font-display text-5xl font-bold text-white tabular-nums">
                {scoreCard.trafficScore.toLocaleString()}
              </div>
              <div className="font-mono-num text-xs text-amber-200">
                Peak Combo: {scoreCard.trafficCombo ?? 1}x
              </div>
            </div>
          )}

          <button
            type="button"
            onClick={() => setScoreCard(null)}
            className="op-btn-primary w-full rounded-xl px-6 py-4 font-display text-2xl uppercase tracking-wider"
          >
            Done
          </button>
        </div>
      </div>
    );
  }

  // 4. Idle Attract Screen
  if (!awake) {
    return (
      <div
        role="button"
        tabIndex={0}
        onClick={() => setAwake(true)}
        onKeyDown={(e) => {
          if (e.key === "Enter" || e.key === " ") setAwake(true);
        }}
        className="op-grid-bg relative flex min-h-screen cursor-pointer flex-col items-center justify-center overflow-hidden bg-[#0a0c10] p-8 text-center select-none"
        style={{
          backgroundImage: `radial-gradient(circle at 50% 30%, ${primaryColor}28 0%, transparent 55%)`,
        }}
      >
        {safeIdleVideo && (
          <video
            src={safeIdleVideo}
            autoPlay
            loop
            muted
            playsInline
            className="pointer-events-none absolute inset-0 h-full w-full object-cover opacity-20"
          />
        )}
        <div className="relative z-10 flex max-w-3xl flex-col items-center gap-6">
          {safeLogo ? (
            <img
              src={safeLogo}
              alt={venue.name}
              className="h-20 w-20 rounded-2xl border border-[#273041] bg-[#12161e] object-contain p-2 shadow-2xl"
            />
          ) : (
            <div
              className="flex h-20 w-20 items-center justify-center rounded-2xl text-white shadow-2xl"
              style={{ backgroundColor: primaryColor }}
            >
              <Flag className="h-10 w-10" />
            </div>
          )}
          <div className="inline-flex items-center gap-2 rounded-full border border-[#273041] bg-[#12161e]/90 px-4 py-1 font-mono-num text-xs uppercase tracking-[0.2em] text-slate-300">
            {venue.name} • {rigDisplayName}
          </div>
          <h1 className="font-display text-7xl font-bold uppercase tracking-wide text-white leading-none sm:text-8xl">
            {venue.idleHeadline || `Welcome to ${venue.name}`}
          </h1>
          <p className="text-xl text-slate-300">
            {venue.idlePrompt || "Next-gen sim racing cockpit"}
          </p>
          <div
            className="mt-4 inline-flex items-center gap-3 rounded-full border px-7 py-3.5 font-display text-2xl font-semibold uppercase tracking-wider text-white animate-op-pulse"
            style={{
              borderColor: `${accentColor}88`,
              backgroundColor: `${accentColor}1c`,
            }}
          >
            <Gamepad2 className="h-6 w-6" style={{ color: accentColor }} />
            Press any wheel button, paddle, or key to start
          </div>
        </div>
      </div>
    );
  }

  // 5. Locked-to-staff notice
  if (policy === "locked_to_staff") {
    return (
      <div
        className="op-grid-bg flex min-h-screen flex-col items-center justify-center bg-[#0a0c10] p-8 text-center select-none"
        style={{ borderTop: `5px solid ${primaryColor}` }}
      >
        <div className="op-panel flex max-w-xl w-full flex-col items-center gap-6 p-10">
          <div className="flex h-16 w-16 items-center justify-center rounded-2xl border border-[#273041] bg-[#1b212c] text-amber-400">
            <Lock className="h-8 w-8" />
          </div>
          <div>
            <div className="font-mono-num text-xs uppercase tracking-[0.2em] text-slate-400">
              {venue.name} • {rigDisplayName}
            </div>
            <h1 className="mt-2 font-display text-5xl font-bold uppercase tracking-wide text-white">
              Ask staff at front desk to begin
            </h1>
            <p className="mt-3 text-sm text-slate-400">
              This cockpit is managed by staff. Once your session is assigned it will launch
              automatically.
            </p>
          </div>
          <QrCodeSvg value={publicBoardsUrl} size={120} />
          <button
            type="button"
            onClick={() => setAwake(false)}
            className="op-btn-secondary rounded-xl px-6 py-2.5 text-sm uppercase tracking-wider"
          >
            Back
          </button>
        </div>
      </div>
    );
  }

  // 6. Active Self-Service / Walk-Up Menu
  return (
    <div
      className="op-grid-bg flex min-h-screen flex-col bg-[#0a0c10] text-white select-none"
      style={{ borderTop: `5px solid ${primaryColor}` }}
    >
      <header className="border-b border-[#273041] bg-[#0d1118]/92 px-8 py-4">
        <div className="mx-auto flex max-w-7xl items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            {safeLogo ? (
              <img
                src={safeLogo}
                alt={venue.name}
                className="h-10 w-10 rounded-lg border border-[#273041] object-contain p-1"
              />
            ) : (
              <Flag className="h-7 w-7" style={{ color: primaryColor }} />
            )}
            <div>
              <div className="font-mono-num text-[11px] uppercase tracking-[0.2em] text-slate-400">
                {venue.name} • {rigDisplayName}
              </div>
              <h1 className="font-display text-3xl font-bold uppercase tracking-wide leading-none">
                Cockpit Launcher
              </h1>
            </div>
          </div>

          <div className="flex items-center gap-2">
            {TABS.map((tab) => {
              const label =
                tab === "presets"
                  ? "Presets"
                  : tab === "groups"
                    ? "Group Session"
                    : "Cars & Tracks";
              const isActive = activeTab === tab;
              return (
                <button
                  key={tab}
                  type="button"
                  onClick={() => setActiveTab(tab)}
                  className={`flex items-center gap-2 rounded-xl border px-4 py-2.5 font-display text-lg font-semibold uppercase tracking-wider transition ${
                    isActive
                      ? "border-white/30 bg-white/10 text-white"
                      : "border-[#273041] bg-[#12161e] text-slate-400 hover:text-white"
                  }`}
                  style={isActive ? { borderColor: primaryColor } : undefined}
                >
                  {tab === "presets" && <Play className="h-4 w-4" />}
                  {tab === "groups" && <Users className="h-4 w-4" />}
                  {tab === "catalog" && <Car className="h-4 w-4" />}
                  {label}
                </button>
              );
            })}
          </div>
        </div>
      </header>

      <main className="mx-auto w-full max-w-7xl flex-1 p-8">
        <ErrorBanner message={actionError} />

        {activeTab === "presets" && (
          <div className="mt-4 grid grid-cols-1 gap-4 md:grid-cols-2 lg:grid-cols-3">
            {presets.length === 0 ? (
              <div className="op-panel col-span-full p-10 text-center text-slate-400">
                No walk-up presets configured yet.
              </div>
            ) : (
              presets.map((preset, idx) => {
                const selected = idx === selectedIndex;
                return (
                  <button
                    key={preset.id}
                    type="button"
                    disabled={busy}
                    onClick={() => {
                      setSelectedIndex(idx);
                      void launchPreset(preset);
                    }}
                    className={`op-panel p-6 text-left transition ${
                      selected ? "ring-2 scale-[1.01] bg-[#1a2231]" : "hover:bg-[#161d29]"
                    }`}
                    style={selected ? { borderColor: accentColor, boxShadow: `0 0 0 2px ${accentColor}55` } : undefined}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <SimBadge sim={preset.sim} />
                      <span className="font-mono-num text-xs uppercase text-slate-400">
                        {preset.mode} • {preset.durationMinutes}m
                      </span>
                    </div>
                    <h2 className="mt-3 font-display text-3xl font-bold uppercase tracking-wide text-white">
                      {preset.name}
                    </h2>
                    <div className="mt-2 font-mono-num text-xs text-slate-400">
                      {preset.trackSlug} / {preset.carSlug}
                    </div>
                  </button>
                );
              })
            )}
          </div>
        )}

        {activeTab === "groups" && (
          <div className="mt-4 space-y-4">
            <button
              type="button"
              disabled={busy}
              onClick={() => void hostGroup()}
              className={`op-panel flex w-full items-center justify-between p-6 text-left ${
                selectedIndex === 0 ? "bg-[#1a2231]" : ""
              }`}
              style={
                selectedIndex === 0
                  ? { borderColor: accentColor, boxShadow: `0 0 0 2px ${accentColor}55` }
                  : undefined
              }
            >
              <div>
                <div className="font-display text-3xl font-bold uppercase tracking-wide text-white">
                  Host New Group Session
                </div>
                <p className="text-sm text-slate-400">
                  Start a lobby on {TRACK_CATALOG[catalogTrackIdx]?.name} for friends to join.
                </p>
              </div>
              <span className="op-btn-primary rounded-xl px-5 py-2.5 font-display text-xl uppercase">
                Host Lobby
              </span>
            </button>

            <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
              {groups.map((group, idx) => {
                const selected = selectedIndex === idx + 1;
                return (
                  <button
                    key={group.id}
                    type="button"
                    disabled={busy}
                    onClick={() => void joinGroup(group)}
                    className={`op-panel p-5 text-left ${selected ? "bg-[#1a2231]" : ""}`}
                    style={
                      selected
                        ? { borderColor: accentColor, boxShadow: `0 0 0 2px ${accentColor}55` }
                        : undefined
                    }
                  >
                    <div className="flex items-center justify-between">
                      <SimBadge sim={group.sim} />
                      <span className="font-mono-num text-xs text-slate-400">
                        {group.durationMinutes}m • {group.status}
                      </span>
                    </div>
                    <div className="mt-2 font-display text-2xl font-bold uppercase text-white">
                      {group.title ?? `${group.trackSlug} Lobby`}
                    </div>
                    <div className="font-mono-num text-xs text-slate-400">
                      {group.trackSlug} / {group.carSlug}
                    </div>
                  </button>
                );
              })}
            </div>
          </div>
        )}

        {activeTab === "catalog" && (
          <div className="mt-4 space-y-6">
            {policy === "walkup_presets" && (
              <div className="rounded-xl border border-amber-500/40 bg-amber-500/10 px-4 py-3 text-sm text-amber-200">
                Custom car and track selection requires full self-service policy. Use the Presets
                tab to launch.
              </div>
            )}

            <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
              <div className="space-y-3">
                <h2 className="font-display text-xl font-bold uppercase tracking-wider text-slate-300">
                  Tracks
                </h2>
                <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                  {TRACK_CATALOG.map((t, idx) => {
                    const selected = idx === catalogTrackIdx || idx === selectedIndex;
                    return (
                      <button
                        key={t.slug}
                        type="button"
                        disabled={policy !== "full_self_service"}
                        onClick={() => {
                          setCatalogTrackIdx(idx);
                          setSelectedIndex(idx);
                        }}
                        className={`op-panel p-4 text-left disabled:opacity-50 ${
                          selected ? "bg-[#1a2231]" : ""
                        }`}
                        style={
                          selected
                            ? { borderColor: accentColor, boxShadow: `0 0 0 2px ${accentColor}44` }
                            : undefined
                        }
                      >
                        <div className="font-semibold text-white">{t.name}</div>
                        <div className="font-mono-num text-[11px] text-slate-400">
                          {t.country} • {(t.lengthMeters / 1000).toFixed(1)} km
                        </div>
                      </button>
                    );
                  })}
                </div>
              </div>

              <div className="space-y-4">
                <h2 className="font-display text-xl font-bold uppercase tracking-wider text-slate-300">
                  Cars & Setup
                </h2>
                <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                  {CAR_CATALOG.map((c, idx) => (
                    <button
                      key={c.slug}
                      type="button"
                      disabled={policy !== "full_self_service"}
                      onClick={() => setCatalogCarIdx(idx)}
                      className={`op-panel p-3.5 text-left disabled:opacity-50 ${
                        idx === catalogCarIdx ? "bg-[#1a2231]" : ""
                      }`}
                      style={
                        idx === catalogCarIdx ? { borderColor: primaryColor } : undefined
                      }
                    >
                      <div className="font-semibold text-white">{c.name}</div>
                      <div className="font-mono-num text-[11px] text-slate-400">{c.carClass}</div>
                    </button>
                  ))}
                </div>

                <div className="flex flex-wrap items-center gap-3">
                  <select
                    aria-label="Session Mode"
                    disabled={policy !== "full_self_service"}
                    value={catalogMode}
                    onChange={(e) => setCatalogMode(e.target.value as SessionMode)}
                    className="op-input max-w-[160px]"
                  >
                    <option value="hotlap">Hotlap</option>
                    <option value="practice">Practice</option>
                    <option value="traffic">Traffic</option>
                  </select>
                  <select
                    aria-label="Duration Minutes"
                    disabled={policy !== "full_self_service"}
                    value={catalogDuration}
                    onChange={(e) => setCatalogDuration(Number(e.target.value))}
                    className="op-input max-w-[160px]"
                  >
                    <option value={10}>10 Minutes</option>
                    <option value={15}>15 Minutes</option>
                    <option value={20}>20 Minutes</option>
                    <option value={30}>30 Minutes</option>
                  </select>
                  <button
                    type="button"
                    disabled={busy || policy !== "full_self_service"}
                    onClick={() => void launchCustom()}
                    className="op-btn-primary rounded-xl px-6 py-2.5 font-display text-xl uppercase tracking-wider"
                  >
                    Launch Session
                  </button>
                </div>
              </div>
            </div>
          </div>
        )}
      </main>

      <footer className="border-t border-[#273041] bg-[#0d1118]/90 px-8 py-3">
        <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-4 font-mono-num text-[11px] uppercase tracking-wider text-slate-400">
          <div className="flex flex-wrap items-center gap-5">
            <span>D-Pad / Arrows: Navigate</span>
            <span>A / Enter: Select</span>
            <span>B / Esc: Back</span>
            <span>Start / Tab: Switch Tab</span>
          </div>
          <span>Policy: {policy.replace(/_/g, " ")}</span>
        </div>
      </footer>
    </div>
  );
}
