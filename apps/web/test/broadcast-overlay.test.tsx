/**
 * Copyright (c) 2026 JBC Software Development LLC & OpenPit Contributors
 * SPDX-License-Identifier: MIT
 */
import { act, render, screen } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { BroadcastOverlayPage } from "../src/pages/overlay/BroadcastOverlayPage.js";

const sockets: MockWebSocket[] = [];

class MockWebSocket {
  static CONNECTING = 0;
  static OPEN = 1;
  static CLOSING = 2;
  static CLOSED = 3;
  readyState = MockWebSocket.OPEN;
  url: string;
  onopen: (() => void) | null = null;
  onclose: (() => void) | null = null;
  onerror: (() => void) | null = null;
  onmessage: ((ev: { data: string }) => void) | null = null;
  constructor(url: string) {
    this.url = url;
    sockets.push(this);
    queueMicrotask(() => this.onopen?.());
  }
  emit(payload: unknown) {
    this.onmessage?.({ data: JSON.stringify(payload) });
  }
  close() {
    this.readyState = MockWebSocket.CLOSED;
  }
  send() {}
}

function frame(rigId: string, lap: number, best: number, pos: number) {
  return {
    rigId,
    sim: "ac",
    timestampMs: Date.now(),
    trackSlug: "monza",
    carSlug: "ks_ferrari_488_gt3",
    speedKmh: 200,
    rpm: 7000,
    gear: 4,
    throttle: 1,
    brake: 0,
    steer: 0,
    lapNumber: lap,
    currentLapMs: 30_000,
    lastLapMs: best + 500,
    bestLapMs: best,
    sectorIndex: 1,
    normalizedSplinePos: pos,
    worldX: 0,
    worldZ: 0,
    isValidLap: true,
    inPit: false,
    flags: [],
  };
}

function renderOverlay(entry: string) {
  return render(
    <MemoryRouter initialEntries={[entry]}>
      <Routes>
        <Route path="/overlay/timing" element={<BroadcastOverlayPage />} />
      </Routes>
    </MemoryRouter>,
  );
}

beforeEach(() => {
  sockets.length = 0;
  window.localStorage.clear();
  vi.restoreAllMocks();
  vi.stubGlobal("WebSocket", MockWebSocket);
  vi.stubGlobal("fetch", vi.fn(async () => new Response("{}", { status: 404 })));
});

describe("BroadcastOverlayPage", () => {
  it("renders nothing visible when no cars are on track, with transparent root", async () => {
    renderOverlay("/overlay/timing?sessionId=s1");
    const root = await screen.findByTestId("broadcast-overlay");
    expect(root).toHaveAttribute("data-empty", "true");
    expect(root.className).toContain("bg-transparent");
    expect(sockets[0]?.url).toContain("sessionId=s1");
  });

  it("ranks cars by lap then spline and shows gaps and limits rows via ?rows=", async () => {
    renderOverlay("/overlay/timing?rows=2");
    await screen.findByTestId("broadcast-overlay");
    await act(async () => {
      sockets[0]!.emit({
        type: "telemetry.batch",
        sentAtMs: Date.now(),
        frames: [frame("rig-1", 3, 108_000, 0.2), frame("rig-2", 4, 107_000, 0.1), frame("rig-3", 2, 109_000, 0.9)],
      });
    });
    const rows = screen.getAllByTestId(/^overlay-row-/);
    expect(rows).toHaveLength(2);
    expect(rows[0]).toHaveAttribute("data-testid", "overlay-row-rig-2");
    expect(rows[1]).toHaveAttribute("data-testid", "overlay-row-rig-1");
    expect(screen.getByTestId("broadcast-overlay")).toHaveAttribute("data-empty", "false");
  });

  it("strips token from the URL and shows the latest incident banner", async () => {
    window.history.replaceState({}, "", "/overlay/timing?token=sekret");
    renderOverlay("/overlay/timing?token=sekret");
    await screen.findByTestId("broadcast-overlay");
    expect(window.location.search).not.toContain("sekret");
    await act(async () => {
      sockets[0]!.emit({
        type: "incident.recorded",
        incident: { id: "i1", sessionId: "s", rigId: "rig-1", type: "collision", timestampMs: Date.now() },
      });
    });
    expect(await screen.findByText(/COLLISION/)).toBeInTheDocument();
  });
});
