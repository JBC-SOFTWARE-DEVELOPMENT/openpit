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
} from "@openpit/protocol";
import type { AdminRig, AiApprovalItem } from "./types.js";

export type LiveChannel = "all" | "rigs" | "telemetry" | "boards" | "open_track" | "ai";

export interface UseVenueStreamOptions {
  channel?: LiveChannel;
  sessionId?: string;
  zone?: string;
  token?: string | null;
  enabled?: boolean;
}

export interface VenueStreamState {
  connected: boolean;
  telemetryByRig: Record<string, TelemetryFrame>;
  latestRigs: Record<string, Rig>;
  latestApprovals: AiApprovalItem[];
  approvalRevision: number;
  recentLaps: Lap[];
  recentIncidents: IncidentEvent[];
  openTrackQueues: Record<string, OpenTrackGuest[]>;
  lastLeaderboardInvalidationAt: number;
  lastEventAt: number;
}

export function mergeRigUpdate(existing: AdminRig, incoming: Rig): AdminRig {
  const merged: AdminRig = { ...existing, ...incoming };
  if (incoming.activeSessionId === null || incoming.activeSessionId === undefined) {
    merged.activeDriverId = null;
    merged.activeDriverPublicId = null;
    merged.clockEndsAt = null;
    merged.clockStartedAt = null;
    merged.clockWaitingSince = null;
    merged.pausedAt = null;
    merged.remainingMsOnPause = null;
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
  const { channel = "all", sessionId, zone, token, enabled = true } = options;
  const [connected, setConnected] = useState(false);
  const [telemetryByRig, setTelemetryByRig] = useState<Record<string, TelemetryFrame>>({});
  const [latestRigs, setLatestRigs] = useState<Record<string, Rig>>({});
  const [latestApprovals, setLatestApprovals] = useState<AiApprovalItem[]>([]);
  const [approvalRevision, setApprovalRevision] = useState(0);
  const [recentLaps, setRecentLaps] = useState<Lap[]>([]);
  const [recentIncidents, setRecentIncidents] = useState<IncidentEvent[]>([]);
  const [openTrackQueues, setOpenTrackQueues] = useState<Record<string, OpenTrackGuest[]>>({});
  const [lastLeaderboardInvalidationAt, setLastLeaderboardInvalidationAt] = useState(0);
  const [lastEventAt, setLastEventAt] = useState(0);

  const retryRef = useRef(0);
  const timerRef = useRef<number | null>(null);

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
        let msg: LiveBroadcastMessage;
        try {
          msg = JSON.parse(String(event.data)) as LiveBroadcastMessage;
        } catch {
          return;
        }
        setLastEventAt(Date.now());

        switch (msg.type) {
          case "rig.updated":
            setLatestRigs((prev) => ({ ...prev, [msg.rig.id]: msg.rig }));
            break;
          case "telemetry.batch":
            setTelemetryByRig((prev) => {
              const next = { ...prev };
              for (const frame of msg.frames) {
                next[frame.rigId] = frame;
              }
              return next;
            });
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
    latestRigs,
    latestApprovals,
    approvalRevision,
    recentLaps,
    recentIncidents,
    openTrackQueues,
    lastLeaderboardInvalidationAt,
    lastEventAt,
  };
}
