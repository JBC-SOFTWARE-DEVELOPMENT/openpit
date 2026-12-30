/**
 * Copyright (c) 2026 JBC Software Development LLC & OpenPit Contributors
 * SPDX-License-Identifier: MIT
 */
import { useEffect, useRef, useState } from "react";
import type {
  IncidentEvent,
  Lap,
  LiveBroadcastMessage,
  OpenTrackGuest,
  Rig,
  TelemetryFrame,
  TrafficScoreEvent,
} from "@openpit/protocol";
import type { AdminRig, AiApprovalItem, RigInputNavAction } from "./types.js";

export type LiveChannel = "all" | "rigs" | "telemetry" | "boards" | "open_track" | "ai";

const INPUT_NAV_ACTIONS = new Set<RigInputNavAction>([
  "up",
  "down",
  "left",
  "right",
  "confirm",
  "back",
  "menu",
]);

export interface RigInputNavEvent {
  rigId: string;
  action: RigInputNavAction;
  source?: string;
  timestampMs: number;
  seq: number;
}

export interface UseVenueStreamOptions {
  channel?: LiveChannel;
  sessionId?: string;
  zone?: string;
  token?: string | null;
  enabled?: boolean;
  onInputNav?: (event: RigInputNavEvent) => void;
  onTrafficEvent?: (event: TrafficScoreEvent) => void;
}

export interface VenueStreamState {
  connected: boolean;
  telemetryByRig: Record<string, TelemetryFrame>;
  trafficByRig: Record<string, TrafficScoreEvent>;
  latestRigs: Record<string, Rig>;
  latestApprovals: AiApprovalItem[];
  approvalRevision: number;
  recentLaps: Lap[];
  recentIncidents: IncidentEvent[];
  openTrackQueues: Record<string, OpenTrackGuest[]>;
  lastInputNav: RigInputNavEvent | null;
  lastLeaderboardInvalidationAt: number;
  lastEventAt: number;
}

export function mergeRigUpdate(existing: AdminRig, incoming: Rig): AdminRig {
  const incomingAdmin = incoming as Partial<AdminRig>;
  const sessionCleared =
    incoming.activeSessionId === null || incoming.activeSessionId === undefined;
  const sessionChanged = sessionCleared || incoming.activeSessionId !== existing.activeSessionId;

  const merged: AdminRig = { ...existing, ...incoming };
  if (sessionChanged) {
    merged.activeDriverId = incomingAdmin.activeDriverId ?? null;
    merged.activePresetId = incomingAdmin.activePresetId ?? null;
    merged.activeDriverPublicId = incoming.activeDriverPublicId ?? null;
    merged.clockEndsAt = incomingAdmin.clockEndsAt ?? null;
    merged.clockStartedAt = incomingAdmin.clockStartedAt ?? null;
    merged.clockWaitingSince = incomingAdmin.clockWaitingSince ?? null;
    merged.pausedAt = incomingAdmin.pausedAt ?? null;
    merged.remainingMsOnPause = incomingAdmin.remainingMsOnPause ?? null;
  }
  return merged;
}

function buildWsUrl(options: UseVenueStreamOptions): string {
  const protocol = window.location.protocol === "https:" ? "wss:" : "ws:";
  const sp = new URLSearchParams();
  sp.set("channel", options.channel ?? "all");
  if (options.sessionId) sp.set("sessionId", options.sessionId);
  if (options.zone) sp.set("zone", options.zone);
  if (options.token) sp.set("token", options.token);
  return `${protocol}//${window.location.host}/ws/live?${sp.toString()}`;
}

export function useVenueStream(options: UseVenueStreamOptions = {}): VenueStreamState {
  const {
    channel = "all",
    sessionId,
    zone,
    token,
    enabled = true,
    onInputNav,
    onTrafficEvent,
  } = options;
  const [connected, setConnected] = useState(false);
  const [telemetryByRig, setTelemetryByRig] = useState<Record<string, TelemetryFrame>>({});
  const [trafficByRig, setTrafficByRig] = useState<Record<string, TrafficScoreEvent>>({});
  const [latestRigs, setLatestRigs] = useState<Record<string, Rig>>({});
  const [latestApprovals, setLatestApprovals] = useState<AiApprovalItem[]>([]);
  const [approvalRevision, setApprovalRevision] = useState(0);
  const [recentLaps, setRecentLaps] = useState<Lap[]>([]);
  const [recentIncidents, setRecentIncidents] = useState<IncidentEvent[]>([]);
  const [openTrackQueues, setOpenTrackQueues] = useState<Record<string, OpenTrackGuest[]>>({});
  const [lastInputNav, setLastInputNav] = useState<RigInputNavEvent | null>(null);
  const [lastLeaderboardInvalidationAt, setLastLeaderboardInvalidationAt] = useState(0);
  const [lastEventAt, setLastEventAt] = useState(0);

  const retryRef = useRef(0);
  const timerRef = useRef<number | null>(null);
  const navSeqRef = useRef(0);
  const latestRigsRef = useRef<Record<string, Rig>>({});
  const onInputNavRef = useRef(onInputNav);
  onInputNavRef.current = onInputNav;
  const onTrafficEventRef = useRef(onTrafficEvent);
  onTrafficEventRef.current = onTrafficEvent;

  useEffect(() => {
    retryRef.current = 0;
    if (!enabled || typeof WebSocket === "undefined") {
      setConnected(false);
      return;
    }

    let disposed = false;
    let socket: WebSocket | null = null;

    const clearReconnectTimer = () => {
      if (timerRef.current !== null) {
        window.clearTimeout(timerRef.current);
        timerRef.current = null;
      }
    };

    const scheduleReconnect = () => {
      if (disposed) return;
      clearReconnectTimer();
      const attempt = Math.min(retryRef.current + 1, 6);
      retryRef.current = attempt;
      const delayMs = Math.min(15_000, 500 * 2 ** attempt);
      timerRef.current = window.setTimeout(connect, delayMs);
    };

    const connect = () => {
      if (disposed) return;
      clearReconnectTimer();
      try {
        socket = new WebSocket(buildWsUrl({ channel, sessionId, zone, token }));
      } catch {
        scheduleReconnect();
        return;
      }

      socket.onopen = () => {
        if (disposed) return;
        retryRef.current = 0;
        setConnected(true);
      };

      socket.onclose = () => {
        if (disposed) return;
        setConnected(false);
        scheduleReconnect();
      };

      socket.onerror = () => {
        socket?.close();
      };

      socket.onmessage = (event) => {
        if (disposed) return;
        let raw: unknown;
        try {
          raw = JSON.parse(String(event.data));
        } catch {
          return;
        }
        if (!raw || typeof raw !== "object") return;
        setLastEventAt(Date.now());

        const candidate = raw as {
          type?: unknown;
          rigId?: unknown;
          action?: unknown;
          source?: unknown;
          timestampMs?: unknown;
        };
        if (candidate.type === "rig.input_nav") {
          if (
            typeof candidate.rigId === "string" &&
            typeof candidate.action === "string" &&
            INPUT_NAV_ACTIONS.has(candidate.action as RigInputNavAction)
          ) {
            navSeqRef.current += 1;
            const navEvent: RigInputNavEvent = {
              rigId: candidate.rigId,
              action: candidate.action as RigInputNavAction,
              source: typeof candidate.source === "string" ? candidate.source : undefined,
              timestampMs:
                typeof candidate.timestampMs === "number" ? candidate.timestampMs : Date.now(),
              seq: navSeqRef.current,
            };
            setLastInputNav(navEvent);
            onInputNavRef.current?.(navEvent);
          }
          return;
        }

        const msg = raw as LiveBroadcastMessage;
        switch (msg.type) {
          case "rig.updated": {
            const prevRig = latestRigsRef.current[msg.rig.id];
            const shouldClearPerSession =
              msg.rig.status === "idle" ||
              msg.rig.status === "offline" ||
              (prevRig !== undefined &&
                (prevRig.activeSessionId ?? null) !== (msg.rig.activeSessionId ?? null));
            latestRigsRef.current = { ...latestRigsRef.current, [msg.rig.id]: msg.rig };
            setLatestRigs(latestRigsRef.current);
            if (shouldClearPerSession) {
              setTelemetryByRig((prev) => {
                if (!(msg.rig.id in prev)) return prev;
                const next = { ...prev };
                delete next[msg.rig.id];
                return next;
              });
              setTrafficByRig((prev) => {
                if (!(msg.rig.id in prev)) return prev;
                const next = { ...prev };
                delete next[msg.rig.id];
                return next;
              });
            }
            break;
          }
          case "telemetry.batch":
            setTelemetryByRig((prev) => {
              const next = { ...prev };
              for (const frame of msg.frames) {
                next[frame.rigId] = frame;
              }
              return next;
            });
            break;
          case "traffic.updated":
            setTrafficByRig((prev) => ({ ...prev, [msg.event.rigId]: msg.event }));
            onTrafficEventRef.current?.(msg.event);
            break;
          case "lap.completed":
            setRecentLaps((prev) => [msg.lap, ...prev].slice(0, 50));
            break;
          case "incident.recorded":
            setRecentIncidents((prev) => [msg.incident, ...prev].slice(0, 30));
            break;
          case "open_track.queue_updated":
            setOpenTrackQueues((prev) => ({ ...prev, [msg.eventId]: msg.guests }));
            break;
          case "leaderboard.invalidated":
            setLastLeaderboardInvalidationAt(Date.now());
            break;
          case "ai.approval_requested":
            setLatestApprovals((prev) => {
              const next = prev.filter((a) => a.id !== msg.approval.id);
              return [msg.approval as AiApprovalItem, ...next];
            });
            setApprovalRevision((r) => r + 1);
            break;
          case "ai.approval_resolved":
            setLatestApprovals((prev) => prev.filter((a) => a.id !== msg.approval.id));
            setApprovalRevision((r) => r + 1);
            break;
        }
      };
    };

    connect();

    return () => {
      disposed = true;
      clearReconnectTimer();
      socket?.close();
    };
  }, [channel, sessionId, zone, token, enabled]);

  return {
    connected,
    telemetryByRig,
    trafficByRig,
    latestRigs,
    latestApprovals,
    approvalRevision,
    recentLaps,
    recentIncidents,
    openTrackQueues,
    lastInputNav,
    lastLeaderboardInvalidationAt,
    lastEventAt,
  };
}
