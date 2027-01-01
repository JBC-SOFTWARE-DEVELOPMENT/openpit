/**
 * Copyright (c) 2026 JBC Software Development LLC & OpenPit Contributors
 * SPDX-License-Identifier: MIT
 */
import { useEffect, useMemo, useState } from "react";
import { useSearchParams } from "react-router-dom";
import type { IncidentEvent } from "@openpit/protocol";
import { getKioskToken, getRigToken } from "../../lib/api.js";
import { formatGap, formatLapTime } from "../../lib/format.js";
import { useVenueStream } from "../../lib/ws.js";

const MAX_ROWS = 20;

function incidentLabel(type: IncidentEvent["type"]): string {
  switch (type) {
    case "off_track":
      return "OFF TRACK";
    case "cut":
      return "CUT";
    case "collision":
      return "COLLISION";
    case "spin":
      return "SPIN";
    case "pit_speeding":
      return "PIT SPEED";
    case "wrong_way":
      return "WRONG WAY";
    default:
      return "INCIDENT";
  }
}

/**
 * Chroma-free, transparent broadcast overlay intended as an OBS/vMix browser source.
 * Query params: sessionId, zone, token (stripped from URL), rows (1-20, default 8).
 */
export function BroadcastOverlayPage() {
  const [searchParams] = useSearchParams();
  const sessionId = searchParams.get("sessionId") ?? undefined;
  const zone = searchParams.get("zone") ?? undefined;
  const rowsParam = Number.parseInt(searchParams.get("rows") ?? "8", 10);
  const maxRows = Number.isInteger(rowsParam) ? Math.min(MAX_ROWS, Math.max(1, rowsParam)) : 8;
  const [urlToken] = useState<string | null>(() => searchParams.get("token"));
  const [dismissed, setDismissed] = useState<string | null>(null);

  useEffect(() => {
    const url = new URL(window.location.href);
    if (url.searchParams.has("token")) {
      url.searchParams.delete("token");
      window.history.replaceState(window.history.state, "", `${url.pathname}${url.search}${url.hash}`);
    }
  }, []);

  useEffect(() => {
    // OBS/vMix browser sources need a fully transparent page, so clear the app-wide body background.
    const prevBody = document.body.style.background;
    const prevHtml = document.documentElement.style.background;
    document.body.style.background = "transparent";
    document.documentElement.style.background = "transparent";
    return () => {
      document.body.style.background = prevBody;
      document.documentElement.style.background = prevHtml;
    };
  }, []);

  const authToken = urlToken ?? getRigToken() ?? getKioskToken() ?? null;
  const stream = useVenueStream({ channel: "all", sessionId, zone, token: authToken });

  const rows = useMemo(() => {
    const sorted = Object.values(stream.telemetryByRig).sort((a, b) =>
      b.lapNumber !== a.lapNumber
        ? b.lapNumber - a.lapNumber
        : b.normalizedSplinePos - a.normalizedSplinePos,
    );
    const fastest = sorted.reduce((min, f) => {
      const v = f.bestLapMs;
      return v !== null && v !== undefined && v > 0 ? Math.min(min, v) : min;
    }, Number.POSITIVE_INFINITY);
    return sorted.slice(0, maxRows).map((frame) => {
      const best = frame.bestLapMs;
      return {
        frame,
        name: stream.latestRigs[frame.rigId]?.name ?? frame.rigId.toUpperCase(),
        gapMs:
          Number.isFinite(fastest) && best !== null && best !== undefined && best > 0
            ? best - fastest
            : null,
      };
    });
  }, [stream.telemetryByRig, stream.latestRigs, maxRows]);

  const incident = stream.recentIncidents[0] ?? null;
  const incidentKey = incident
    ? (incident.id ?? `${incident.rigId}-${incident.type}-${incident.timestampMs}`)
    : null;
  useEffect(() => {
    if (!incidentKey) return;
    const t = window.setTimeout(() => setDismissed(incidentKey), 8_000);
    return () => window.clearTimeout(t);
  }, [incidentKey]);
  const showIncident = incident && incidentKey !== dismissed;

  return (
    <div
      data-testid="broadcast-overlay"
      data-empty={rows.length === 0 ? "true" : "false"}
      className="min-h-screen bg-transparent p-4 font-sans text-white"
      style={{ background: "transparent" }}
    >
      {rows.length > 0 && (
        <ol className="w-[420px] overflow-hidden rounded-md bg-black/70 backdrop-blur-sm">
          {rows.map(({ frame, name, gapMs }, idx) => (
            <li
              key={frame.rigId}
              data-testid={`overlay-row-${frame.rigId}`}
              className="flex items-center justify-between gap-3 border-b border-white/10 px-3 py-1.5 last:border-b-0"
            >
              <span className="flex items-center gap-2">
                <span className="w-5 text-right font-bold tabular-nums">{idx + 1}</span>
                <span className="font-semibold">{name}</span>
              </span>
              <span className="font-mono-num text-sm tabular-nums">
                {formatLapTime(frame.bestLapMs ?? frame.lastLapMs)}
                <span className="ml-2 text-xs text-slate-300">
                  {gapMs !== null && gapMs > 0 ? formatGap(gapMs) : "—"}
                </span>
              </span>
            </li>
          ))}
        </ol>
      )}
      {showIncident && (
        <div className="mt-3 inline-block rounded bg-red-600/90 px-3 py-1 text-sm font-bold uppercase tracking-wide">
          {incidentLabel(incident.type)} · {stream.latestRigs[incident.rigId]?.name ?? incident.rigId}
        </div>
      )}
    </div>
  );
}
