/**
 * Copyright (c) 2026 JBC Software Development LLC & OpenPit Contributors
 * SPDX-License-Identifier: MIT
 */
import { act, fireEvent, render, renderHook, screen, waitFor } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { ToastProvider, VenueProvider } from "../src/lib/context.js";
import { extractPressedGamepadActions, useGamepadNavigation } from "../src/lib/gamepad.js";
import { samplePointOnSpline } from "../src/lib/track-map.js";
import { safeAssetUrl } from "../src/lib/validation.js";
import { mergeRigUpdate } from "../src/lib/ws.js";
import { DriverProfilePage } from "../src/pages/public/DriverProfilePage.js";
import { PublicLeaderboardsPage } from "../src/pages/public/PublicLeaderboardsPage.js";
import { RegisterPage } from "../src/pages/public/RegisterPage.js";
import { RigLauncherPage } from "../src/pages/rig/RigLauncherPage.js";
import { LeaderboardTvPage } from "../src/pages/tv/LeaderboardTvPage.js";
import { LiveTrackTvPage } from "../src/pages/tv/LiveTrackTvPage.js";

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

function renderRoutes(element: React.ReactElement, path: string, initialEntry: string) {
  return render(
    <MemoryRouter initialEntries={[initialEntry]}>
      <ToastProvider>
        <VenueProvider>
          <Routes>
            <Route path={path} element={element} />
          </Routes>
        </VenueProvider>
      </ToastProvider>
    </MemoryRouter>,
  );
}

const mockSockets: MockWebSocket[] = [];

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
    mockSockets.push(this);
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

beforeEach(() => {
  mockSockets.length = 0;
  window.localStorage.clear();
  vi.restoreAllMocks();
  vi.stubGlobal("WebSocket", MockWebSocket);
});

describe("validation & ws helpers", () => {
  it("rejects backslash protocol-relative URLs and clears stale rig fields on session change", () => {
    expect(safeAssetUrl("/\\evil.example.com/logo.png")).toBeNull();
    expect(safeAssetUrl("//evil.example.com/logo.png")).toBeNull();
    expect(safeAssetUrl("/assets/good.png")).toBe("/assets/good.png");

    const updated = mergeRigUpdate(
      {
        id: "rig-1",
        name: "Bay 1",
        zone: "main",
        number: 1,
        status: "paused",
        launcherPolicy: "walkup_presets",
        activeSim: "ac",
        activeSessionId: "sess-old",
        activeDriverId: "drv-old",
        activePresetId: "preset-old",
        activeDriverPublicId: "pub-old",
        clockStartedAt: "2026-12-30T12:00:00Z",
        clockEndsAt: "2026-12-30T12:15:00Z",
        clockWaitingSince: null,
        pausedAt: "2026-12-30T12:05:00Z",
        remainingMsOnPause: 600_000,
        enabled: true,
        createdAt: "2026-12-30T11:00:00Z",
        updatedAt: "2026-12-30T12:05:00Z",
      },
      {
        id: "rig-1",
        name: "Bay 1",
        zone: "main",
        number: 1,
        status: "waiting_start",
        launcherPolicy: "walkup_presets",
        activeSim: "acc",
        activeSessionId: "sess-new",
        activeDriverPublicId: "pub-new",
        enabled: true,
        createdAt: "2026-12-30T11:00:00Z",
        updatedAt: "2026-12-30T12:20:00Z",
      },
    );

    expect(updated.activeSessionId).toBe("sess-new");
    expect(updated.activeDriverId).toBeNull();
    expect(updated.activePresetId).toBeNull();
    expect(updated.clockEndsAt).toBeNull();
    expect(updated.pausedAt).toBeNull();
    expect(updated.remainingMsOnPause).toBeNull();
    expect(updated.activeDriverPublicId).toBe("pub-new");
  });

  it("samples valid points inside 1000x600 viewBox for known and unknown tracks", () => {
    const p0 = samplePointOnSpline("monza", 0);
    const p5 = samplePointOnSpline("monza", 0.5);
    expect(p0.x).toBeGreaterThan(0);
    expect(p0.x).toBeLessThan(1000);
    expect(p0.y).toBeGreaterThan(0);
    expect(p0.y).toBeLessThan(600);
    expect(Math.hypot(p5.x - p0.x, p5.y - p0.y)).toBeGreaterThan(50);

    const fallback = samplePointOnSpline("custom-unknown-circuit", 0.25);
    expect(fallback.x).toBeGreaterThan(0);
    expect(fallback.x).toBeLessThan(1000);
    expect(fallback.y).toBeGreaterThan(0);
    expect(fallback.y).toBeLessThan(600);
  });
});

describe("LeaderboardTvPage", () => {
  it("renders landscape board with global OpenLaps badge, safe sponsor logos, and zero PII", async () => {
    let fetchCount = 0;
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.endsWith("/api/v1/public/venue")) {
        return jsonResponse({
          venue: {
            name: "Apex Miami",
            slug: "apex-miami",
            logoUrl: "/assets/apex-logo.png",
            primaryColor: "#ff3b30",
            accentColor: "#00e5a0",
            theme: "carbon",
          },
        });
      }
      if (url.includes("/api/v1/public/leaderboards/gt3-monza")) {
        fetchCount++;
        return jsonResponse({
          leaderboard: {
            id: "lb-1",
            slug: "gt3-monza",
            title: "Monza GT3 Hotlap",
            mode: "laps",
            orientation: "landscape",
            theme: { primaryColor: "#e11d48", accentColor: "#22d3ee" },
            filters: { sim: "acc", trackSlug: "monza" },
            includeGlobalTimes: true,
            maxRows: 15,
            sponsorLogos: [
              "https://cdn.example.com/good-sponsor.png",
              "javascript:alert(1)",
              "/\\evil.example.com/bad.png",
            ],
            createdAt: "2026-12-30T10:00:00Z",
            updatedAt: "2026-12-30T12:00:00Z",
          },
          entries: [
            {
              rank: 1,
              driverPublicId: "pub-local",
              displayName: "Elena Vance",
              driverHandle: "evance",
              passportId: "ol_123",
              organizationName: "Miami Drift",
              isGlobal: false,
              venueSlug: null,
              venueName: null,
              sim: "acc",
              trackSlug: "monza",
              carSlug: "ferrari_296_gt3",
              carClass: "GT3",
              lapTimeMs: 106_412,
              gapMs: 0,
              sectorTimesMs: [34_100, 36_200, 36_112],
              score: null,
              maxCombo: null,
              topSpeedKmh: null,
              verifiedContent: true,
              fixedSetup: false,
              recordedAt: "2026-12-30T12:00:00Z",
              email: "secret@example.com",
            },
            {
              rank: 2,
              driverPublicId: "pub-global",
              displayName: "Koji Sato",
              driverHandle: "ksato",
              passportId: "ol_999",
              organizationName: null,
              isGlobal: true,
              venueSlug: "tokyo-speed-lab",
              venueName: "Tokyo Speed Lab",
              sim: "acc",
              trackSlug: "monza",
              carSlug: "porsche_992_gt3_r",
              carClass: "GT3",
              lapTimeMs: 106_999,
              gapMs: 587,
              sectorTimesMs: [34_400, 36_300, 36_299],
              score: null,
              maxCombo: null,
              topSpeedKmh: null,
              verifiedContent: true,
              fixedSetup: true,
              recordedAt: "2026-12-30T11:50:00Z",
            },
          ],
          totalEntries: 2,
          generatedAt: "2026-12-30T12:01:00Z",
        });
      }
      return jsonResponse({}, 404);
    });
    vi.stubGlobal("fetch", fetchMock);

    renderRoutes(<LeaderboardTvPage />, "/tv/board/:slug", "/tv/board/gt3-monza");

    expect(await screen.findByText("Monza GT3 Hotlap")).toBeInTheDocument();
    expect(screen.getByTestId("tv-board-root")).toHaveAttribute("data-orientation", "landscape");
    expect(screen.getByText("Elena Vance")).toBeInTheDocument();
    expect(screen.getByText("1:46.412")).toBeInTheDocument();
    expect(screen.getByText("LEADER")).toBeInTheDocument();
    expect(screen.getByText("Koji Sato")).toBeInTheDocument();
    expect(screen.getByText("tokyo-speed-lab")).toBeInTheDocument();
    expect(screen.getByText(/^LIVE$/)).toBeInTheDocument();

    // Only safe sponsor logo renders
    const imgs = screen.getAllByRole("img");
    expect(imgs.some((img) => img.getAttribute("src") === "https://cdn.example.com/good-sponsor.png")).toBe(true);
    expect(imgs.some((img) => (img.getAttribute("src") ?? "").includes("javascript"))).toBe(false);
    expect(imgs.some((img) => (img.getAttribute("src") ?? "").includes("evil"))).toBe(false);

    // Zero PII
    expect(screen.queryByText("secret@example.com")).not.toBeInTheDocument();

    // Re-fetches on WS leaderboard invalidation
    const prevCount = fetchCount;
    await act(async () => {
      mockSockets[0]?.emit({ type: "leaderboard.invalidated", leaderboardIds: ["lb-1"] });
    });
    await waitFor(() => expect(fetchCount).toBeGreaterThan(prevCount));
  });

  it("overrides board orientation from ?orientation=portrait query param", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url.endsWith("/api/v1/public/venue")) {
          return jsonResponse({ venue: { name: "Apex", slug: "apex" } });
        }
        if (url.includes("/api/v1/public/leaderboards/vertical-wall")) {
          return jsonResponse({
            leaderboard: {
              id: "lb-2",
              slug: "vertical-wall",
              title: "Vertical Tower",
              mode: "laps",
              orientation: "landscape",
              theme: {},
              filters: {},
              includeGlobalTimes: false,
              maxRows: 10,
              sponsorLogos: [],
              createdAt: "2026-12-30T10:00:00Z",
              updatedAt: "2026-12-30T10:00:00Z",
            },
            entries: [],
            totalEntries: 0,
            generatedAt: "2026-12-30T12:00:00Z",
          });
        }
        return jsonResponse({}, 404);
      }),
    );

    renderRoutes(
      <LeaderboardTvPage />,
      "/tv/board/:slug",
      "/tv/board/vertical-wall?orientation=portrait",
    );

    expect(await screen.findByText("Vertical Tower")).toBeInTheDocument();
    expect(screen.getByTestId("tv-board-root")).toHaveAttribute("data-orientation", "portrait");
  });
});

describe("LiveTrackTvPage", () => {
  it("renders idle podium screen, then live SVG car markers moving on spline, timing tower, traffic hearts, and incident banner", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url.endsWith("/api/v1/public/venue")) {
          return jsonResponse({ venue: { name: "Apex Pit Wall", slug: "apex" } });
        }
        if (url.endsWith("/api/v1/public/leaderboards")) {
          return jsonResponse({ leaderboards: [] });
        }
        return jsonResponse({}, 404);
      }),
    );

    renderRoutes(<LiveTrackTvPage />, "/tv/live", "/tv/live?sessionId=sess-9&zone=vip");

    // Initially idle screen
    expect(await screen.findByText(/Track Clear/i)).toBeInTheDocument();
    expect(mockSockets[0]?.url).toContain("sessionId=sess-9");
    expect(mockSockets[0]?.url).toContain("zone=vip");

    const ws = mockSockets[0]!;
    await act(async () => {
      ws.emit({
        type: "telemetry.batch",
        sentAtMs: Date.now(),
        frames: [
          {
            rigId: "rig-1",
            sim: "ac",
            timestampMs: Date.now(),
            trackSlug: "monza",
            carSlug: "ks_ferrari_488_gt3",
            speedKmh: 264,
            rpm: 7800,
            gear: 5,
            throttle: 1,
            brake: 0,
            steer: 0,
            lapNumber: 3,
            currentLapMs: 42_100,
            lastLapMs: 108_222,
            bestLapMs: 107_500,
            sectorIndex: 1,
            normalizedSplinePos: 0.1,
            worldX: 0,
            worldZ: 0,
            isValidLap: true,
            inPit: false,
            flags: [],
          },
        ],
      });
      ws.emit({
        type: "traffic.updated",
        event: {
          sessionId: "sess-9",
          rigId: "rig-1",
          type: "near_miss",
          pointsDelta: 500,
          totalScore: 14_500,
          combo: 6,
          livesRemaining: 2,
          speedKmh: 264,
          timestampMs: Date.now(),
        },
      });
      ws.emit({
        type: "incident.recorded",
        incident: {
          id: "inc-1",
          sessionId: "sess-9",
          rigId: "rig-1",
          sim: "ac",
          type: "cut",
          severity: "minor",
          speedKmh: 192,
          message: "Turn 1 chicane cut",
          timestampMs: Date.now(),
        },
      });
    });

    const marker1 = await screen.findByTestId("car-marker-rig-1");
    const transformBefore = marker1.getAttribute("transform");
    expect(transformBefore).toMatch(/translate\(/);
    expect(screen.getByText("264 km/h")).toBeInTheDocument();
    expect(screen.getByTestId("traffic-lives-rig-1")).toHaveAttribute("data-lives", "2");
    expect(screen.getByText(/^CUT$/)).toBeInTheDocument();
    expect(screen.getByText(/Turn 1 chicane cut/i)).toBeInTheDocument();

    // Move car further down the spline -> SVG transform changes
    await act(async () => {
      ws.emit({
        type: "telemetry.batch",
        sentAtMs: Date.now(),
        frames: [
          {
            rigId: "rig-1",
            sim: "ac",
            timestampMs: Date.now(),
            trackSlug: "monza",
            carSlug: "ks_ferrari_488_gt3",
            speedKmh: 289,
            rpm: 8100,
            gear: 6,
            throttle: 1,
            brake: 0,
            steer: 0,
            lapNumber: 3,
            currentLapMs: 55_000,
            lastLapMs: 108_222,
            bestLapMs: 107_500,
            sectorIndex: 2,
            normalizedSplinePos: 0.55,
            worldX: 100,
            worldZ: 200,
            isValidLap: true,
            inPit: false,
            flags: [],
          },
        ],
      });
    });

    await waitFor(() => {
      expect(screen.getByTestId("car-marker-rig-1").getAttribute("transform")).not.toBe(
        transformBefore,
      );
    });
  });
});

describe("RigLauncherPage", () => {
  it("wakes from idle, navigates via keyboard and WS rig.input_nav, launches preset, and shows Score Card on end", async () => {
    window.localStorage.setItem("openpit_kiosk_token", "op_kiosk_test");
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.endsWith("/api/v1/public/venue")) {
        return jsonResponse({
          venue: {
            name: "Apex Miami",
            slug: "apex",
            idleHeadline: "WELCOME TO APEX",
            idlePrompt: "Strap in and race",
          },
        });
      }
      if (url.endsWith("/api/v1/rigs/rig-1")) {
        return jsonResponse({
          rig: {
            id: "rig-1",
            name: "Cockpit 01",
            zone: "main",
            number: 1,
            status: "idle",
            launcherPolicy: "full_self_service",
            createdAt: "2026-12-30T10:00:00Z",
            updatedAt: "2026-12-30T10:00:00Z",
          },
        });
      }
      if (url.endsWith("/api/v1/rigs/rig-1/policy")) {
        return jsonResponse({
          rigId: "rig-1",
          launcherPolicy: "full_self_service",
          override: null,
          venueDefault: "full_self_service",
        });
      }
      if (url.endsWith("/api/v1/presets")) {
        return jsonResponse({
          presets: [
            {
              id: "preset-1",
              name: "Monza GT3 Sprint",
              sim: "ac",
              mode: "hotlap",
              trackSlug: "monza",
              carSlug: "ks_ferrari_488_gt3",
              durationMinutes: 15,
              aiCount: 0,
              aiStrength: null,
              weather: null,
              timeOfDay: null,
              assists: {},
              trafficConfig: null,
              startClockWhenReady: true,
              sortOrder: 0,
              createdAt: "2026-12-30T10:00:00Z",
            },
            {
              id: "preset-2",
              name: "Shutoko No-Hesi",
              sim: "ac",
              mode: "traffic",
              trackSlug: "shutoko",
              carSlug: "ks_nissan_gtr",
              durationMinutes: 20,
              aiCount: 20,
              aiStrength: null,
              weather: null,
              timeOfDay: null,
              assists: {},
              trafficConfig: { lives: 3 },
              startClockWhenReady: true,
              sortOrder: 1,
              createdAt: "2026-12-30T10:00:00Z",
            },
          ],
        });
      }
      if (url.endsWith("/api/v1/public/groups")) {
        return jsonResponse({ groups: [] });
      }
      if (url.endsWith("/api/v1/rigs/rig-1/walkup-launch") && init?.method === "POST") {
        return jsonResponse(
          {
            session: { id: "sess-walkup" },
            rig: {
              id: "rig-1",
              name: "Cockpit 01",
              zone: "main",
              number: 1,
              status: "waiting_start",
              launcherPolicy: "full_self_service",
              activeSessionId: "sess-walkup",
              clockWaitingSince: new Date().toISOString(),
              createdAt: "2026-12-30T10:00:00Z",
              updatedAt: new Date().toISOString(),
            },
          },
          201,
        );
      }
      return jsonResponse({}, 404);
    });
    vi.stubGlobal("fetch", fetchMock);

    renderRoutes(<RigLauncherPage />, "/rig/:rigId", "/rig/rig-1");

    // Idle attract screen
    expect(await screen.findByText("WELCOME TO APEX")).toBeInTheDocument();
    expect(screen.getByText(/Press any wheel button, paddle, or key to start/i)).toBeInTheDocument();

    // Wake with Enter key
    fireEvent.keyDown(window, { key: "Enter" });
    expect(await screen.findByText("Monza GT3 Sprint")).toBeInTheDocument();

    // Move down via WS rig.input_nav and confirm with keyboard Enter
    await act(async () => {
      mockSockets[0]?.emit({
        type: "rig.input_nav",
        rigId: "rig-1",
        action: "down",
        source: "wheel",
        timestampMs: Date.now(),
      });
    });

    fireEvent.keyDown(window, { key: "Enter" });

    await waitFor(() => {
      const launchCall = fetchMock.mock.calls.find(([url]) =>
        String(url).endsWith("/api/v1/rigs/rig-1/walkup-launch"),
      );
      expect(launchCall).toBeTruthy();
      expect(JSON.parse(String(launchCall?.[1]?.body))).toMatchObject({ presetId: "preset-2" });
    });

    // Waiting start screen
    expect(await screen.findByText(/Ready — Waiting for Clock/i)).toBeInTheDocument();

    // Staff preempts to running -> HUD -> idle -> Score Card
    const ws = mockSockets[0]!;
    await act(async () => {
      ws.emit({
        type: "rig.updated",
        rig: {
          id: "rig-1",
          name: "Cockpit 01",
          zone: "main",
          number: 1,
          status: "running",
          launcherPolicy: "full_self_service",
          activeSim: "ac",
          activeSessionId: "sess-walkup",
          enabled: true,
          createdAt: "2026-12-30T10:00:00Z",
          updatedAt: new Date().toISOString(),
        },
      });
      ws.emit({
        type: "telemetry.batch",
        sentAtMs: Date.now(),
        frames: [
          {
            rigId: "rig-1",
            sim: "ac",
            timestampMs: Date.now(),
            trackSlug: "shutoko",
            carSlug: "ks_nissan_gtr",
            speedKmh: 215,
            rpm: 6500,
            gear: 4,
            throttle: 0.9,
            brake: 0,
            steer: 0,
            lapNumber: 2,
            currentLapMs: 32_000,
            lastLapMs: 112_345,
            bestLapMs: 109_876,
            sectorIndex: 1,
            normalizedSplinePos: 0.3,
            worldX: 0,
            worldZ: 0,
            isValidLap: true,
            inPit: false,
            flags: [],
          },
        ],
      });
    });

    expect(await screen.findByText("215 km/h")).toBeInTheDocument();

    await act(async () => {
      ws.emit({
        type: "rig.updated",
        rig: {
          id: "rig-1",
          name: "Cockpit 01",
          zone: "main",
          number: 1,
          status: "idle",
          launcherPolicy: "full_self_service",
          activeSim: null,
          activeSessionId: null,
          enabled: true,
          createdAt: "2026-12-30T10:00:00Z",
          updatedAt: new Date().toISOString(),
        },
      });
    });

    expect(await screen.findByText(/Session Score Card/i)).toBeInTheDocument();
    expect(screen.getByText("1:49.876")).toBeInTheDocument();
  });

  it("shows staff lock message when launcherPolicy is locked_to_staff", async () => {
    window.localStorage.setItem("openpit_kiosk_token", "op_kiosk_test");
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url.endsWith("/api/v1/public/venue")) {
          return jsonResponse({ venue: { name: "Apex Miami", slug: "apex" } });
        }
        if (url.endsWith("/api/v1/rigs/rig-2")) {
          return jsonResponse({
            rig: {
              id: "rig-2",
              name: "Cockpit 02",
              zone: "main",
              number: 2,
              status: "idle",
              launcherPolicy: "locked_to_staff",
              createdAt: "2026-12-30T10:00:00Z",
              updatedAt: "2026-12-30T10:00:00Z",
            },
          });
        }
        if (url.endsWith("/api/v1/rigs/rig-2/policy")) {
          return jsonResponse({
            rigId: "rig-2",
            launcherPolicy: "locked_to_staff",
            override: null,
            venueDefault: "locked_to_staff",
          });
        }
        if (url.endsWith("/api/v1/presets")) return jsonResponse({ presets: [] });
        if (url.endsWith("/api/v1/public/groups")) return jsonResponse({ groups: [] });
        return jsonResponse({}, 404);
      }),
    );

    renderRoutes(<RigLauncherPage />, "/rig/:rigId", "/rig/rig-2");

    expect(await screen.findByText(/Press any wheel button, paddle, or key to start/i)).toBeInTheDocument();
    fireEvent.keyDown(window, { key: "Enter" });
    expect(await screen.findByText(/Ask staff at front desk to begin/i)).toBeInTheDocument();
  });
});

describe("Public pages", () => {
  it("validates waiver checkbox and submits RegisterPage with zero PII on confirmation", async () => {
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.endsWith("/api/v1/public/venue")) {
        return jsonResponse({ venue: { name: "Apex Miami", slug: "apex" } });
      }
      if (url.endsWith("/api/v1/public/forms/friday-open")) {
        return jsonResponse({
          form: {
            id: "form-1",
            slug: "friday-open",
            title: "Friday Open Check-In",
            intro: "Complete your waiver to race.",
            imageUrl: null,
            waiverText: "I release Apex Miami from liability.",
            waiverVersion: "2.1",
            fields: [
              { name: "tshirtSize", label: "Shirt Size", type: "select", options: ["S", "M", "L"] },
            ],
            sponsorName: "TurboFuel",
            active: true,
          },
        });
      }
      if (url.endsWith("/api/v1/public/forms/friday-open/submit") && init?.method === "POST") {
        return jsonResponse(
          {
            submissionId: "sub-1",
            waiverVersion: "2.1",
            sponsorOptIn: true,
            submittedAt: "2026-12-30T13:00:00Z",
            driver: {
              publicId: "pub-maya",
              displayName: "Maya Lin",
              handle: "mayalin",
              passportId: "ol_maya",
              organizationName: null,
            },
          },
          201,
        );
      }
      return jsonResponse({}, 404);
    });
    vi.stubGlobal("fetch", fetchMock);

    renderRoutes(<RegisterPage />, "/register/:slug", "/register/friday-open");

    expect(await screen.findByText("Friday Open Check-In")).toBeInTheDocument();
    expect(screen.getByText(/I release Apex Miami from liability/i)).toBeInTheDocument();

    fireEvent.change(screen.getByLabelText(/Display Name/i), { target: { value: "Maya Lin" } });
    fireEvent.change(screen.getByLabelText(/Email/i), { target: { value: "maya@example.com" } });
    fireEvent.change(screen.getByLabelText(/Driver Passport ID/i), { target: { value: "ol_maya" } });
    fireEvent.change(screen.getByLabelText(/Shirt Size/i), { target: { value: "M" } });

    // Submit without accepting waiver -> blocked
    fireEvent.click(screen.getByRole("button", { name: /Complete Check-In/i }));
    expect(await screen.findByRole("alert")).toHaveTextContent(/waiver/i);
    expect(
      fetchMock.mock.calls.some(([url]) => String(url).endsWith("/submit")),
    ).toBe(false);

    // Accept waiver + sponsor opt-in -> submits
    fireEvent.click(screen.getByLabelText(/I have read and accept waiver version 2\.1/i));
    fireEvent.click(screen.getByLabelText(/TurboFuel/i));
    fireEvent.click(screen.getByRole("button", { name: /Complete Check-In/i }));

    expect(await screen.findByText(/You're Checked In/i)).toBeInTheDocument();
    expect(screen.getByRole("link", { name: /View Driver Card/i })).toHaveAttribute(
      "href",
      "/drivers/pub-maya",
    );
    expect(screen.queryByText("maya@example.com")).not.toBeInTheDocument();

    const submitCall = fetchMock.mock.calls.find(([url]) => String(url).endsWith("/submit"));
    expect(JSON.parse(String(submitCall?.[1]?.body))).toMatchObject({
      displayName: "Maya Lin",
      passportId: "ol_maya",
      waiverAccepted: true,
      waiverVersion: "2.1",
      sponsorOptIn: true,
      answers: { tshirtSize: "M" },
    });
  });

  it("renders zero-PII DriverProfilePage and PublicLeaderboardsPage", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url.endsWith("/api/v1/public/venue")) {
          return jsonResponse({ venue: { name: "Apex Miami", slug: "apex" } });
        }
        if (url.endsWith("/api/v1/public/drivers/pub-maya")) {
          return jsonResponse({
            driver: {
              publicId: "pub-maya",
              displayName: "Maya Lin",
              handle: "mayalin",
              passportId: "ol_maya",
              organizationName: "Miami Drift",
              email: "must-not-render@example.com",
            },
          });
        }
        if (url.endsWith("/api/v1/public/leaderboards")) {
          return jsonResponse({
            leaderboards: [
              {
                id: "lb-1",
                slug: "gt3-monza",
                title: "Monza GT3",
                mode: "laps",
                orientation: "landscape",
                theme: {},
                filters: { sim: "acc", trackSlug: "monza" },
                includeGlobalTimes: true,
                maxRows: 15,
                sponsorLogos: [],
                createdAt: "2026-12-30T10:00:00Z",
                updatedAt: "2026-12-30T10:00:00Z",
              },
            ],
          });
        }
        if (url.includes("/api/v1/public/leaderboards/gt3-monza")) {
          return jsonResponse({
            leaderboard: { id: "lb-1", slug: "gt3-monza", title: "Monza GT3", mode: "laps" },
            entries: [
              {
                rank: 1,
                driverPublicId: "pub-maya",
                displayName: "Maya Lin",
                driverHandle: "mayalin",
                passportId: "ol_maya",
                organizationName: "Miami Drift",
                isGlobal: false,
                venueSlug: null,
                venueName: null,
                sim: "acc",
                trackSlug: "monza",
                carSlug: "ferrari_296_gt3",
                carClass: "GT3",
                lapTimeMs: 105_123,
                gapMs: 0,
                sectorTimesMs: [],
                score: null,
                maxCombo: null,
                topSpeedKmh: null,
                verifiedContent: true,
                fixedSetup: false,
                recordedAt: "2026-12-30T12:00:00Z",
              },
            ],
            totalEntries: 1,
            generatedAt: "2026-12-30T12:00:00Z",
          });
        }
        return jsonResponse({}, 404);
      }),
    );

    const { unmount } = renderRoutes(
      <DriverProfilePage />,
      "/drivers/:id",
      "/drivers/pub-maya",
    );

    expect(await screen.findByText("Maya Lin")).toBeInTheDocument();
    expect(screen.getByText(/@mayalin/i)).toBeInTheDocument();
    expect(screen.getByText(/ol_maya/i)).toBeInTheDocument();
    expect(screen.getByText("1:45.123")).toBeInTheDocument();
    expect(screen.queryByText("must-not-render@example.com")).not.toBeInTheDocument();
    unmount();

    renderRoutes(<PublicLeaderboardsPage />, "/leaderboards", "/leaderboards");
    expect(await screen.findByText("Monza GT3")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: /Open TV View/i })).toHaveAttribute(
      "href",
      "/tv/board/gt3-monza",
    );
  });
});

describe("Task 10 review regressions", () => {
  it("preserves Out of Lives score card and topSpeedKmh across subsequent rig.updated idle and scrubs ?token=", async () => {
    window.history.replaceState({}, "", "/rig/rig-7?token=secret-rig-tok");
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.endsWith("/api/v1/public/venue")) {
        return jsonResponse({ venue: { name: "Apex", slug: "apex" } });
      }
      if (url.endsWith("/api/v1/rigs/rig-7")) {
        expect(new Headers(init?.headers).get("Authorization")).toBe("Bearer secret-rig-tok");
        return jsonResponse({
          rig: {
            id: "rig-7",
            name: "Bay 7",
            zone: "main",
            number: 7,
            status: "running",
            launcherPolicy: "full_self_service",
            activeSim: "ac",
            activeSessionId: "sess-traffic-1",
            enabled: true,
            createdAt: "2026-12-30T10:00:00Z",
            updatedAt: "2026-12-30T12:00:00Z",
          },
        });
      }
      if (url.endsWith("/api/v1/rigs/rig-7/policy")) {
        return jsonResponse({
          rigId: "rig-7",
          launcherPolicy: "full_self_service",
          override: null,
          venueDefault: "full_self_service",
        });
      }
      if (url.endsWith("/api/v1/presets")) return jsonResponse({ presets: [] });
      if (url.endsWith("/api/v1/public/groups")) return jsonResponse({ groups: [] });
      return jsonResponse({}, 404);
    });
    vi.stubGlobal("fetch", fetchMock);

    renderRoutes(<RigLauncherPage />, "/rig/:rigId", "/rig/rig-7?token=secret-rig-tok");

    await waitFor(() => {
      expect(window.location.search).not.toContain("token=");
      expect(screen.getByText("Bay 7")).toBeInTheDocument();
    });

    const ws = mockSockets[0]!;
    await act(async () => {
      ws.emit({
        type: "telemetry.batch",
        sentAtMs: Date.now(),
        frames: [
          {
            rigId: "rig-7",
            sim: "ac",
            timestampMs: Date.now(),
            trackSlug: "shutoko",
            carSlug: "ks_nissan_gtr",
            speedKmh: 312,
            rpm: 8200,
            gear: 6,
            throttle: 1,
            brake: 0,
            steer: 0,
            lapNumber: 1,
            currentLapMs: 60_000,
            lastLapMs: null,
            bestLapMs: null,
            sectorIndex: 1,
            normalizedSplinePos: 0.4,
            worldX: 0,
            worldZ: 0,
            isValidLap: true,
            inPit: false,
            flags: [],
          },
        ],
      });
    });

    // lives_exhausted shows Score Card immediately EVEN BEFORE rig.updated flips to idle
    await act(async () => {
      ws.emit({
        type: "traffic.updated",
        event: {
          sessionId: "sess-traffic-1",
          rigId: "rig-7",
          type: "lives_exhausted",
          pointsDelta: 0,
          totalScore: 42_000,
          combo: 9,
          livesRemaining: 0,
          speedKmh: 312,
          timestampMs: Date.now(),
        },
      });
    });

    expect(await screen.findByText(/Out of Lives/i)).toBeInTheDocument();
    expect(screen.getByText("312 km/h")).toBeInTheDocument();
    expect(screen.getByText("42,000")).toBeInTheDocument();

    // Subsequent rig.updated idle must NOT overwrite "Out of Lives" or zero topSpeedKmh
    await act(async () => {
      ws.emit({
        type: "rig.updated",
        rig: {
          id: "rig-7",
          name: "Bay 7",
          zone: "main",
          number: 7,
          status: "idle",
          launcherPolicy: "full_self_service",
          activeSim: null,
          activeSessionId: null,
          enabled: true,
          createdAt: "2026-12-30T10:00:00Z",
          updatedAt: "2026-12-30T12:10:00Z",
        },
      });
    });

    expect(screen.getByText(/Out of Lives/i)).toBeInTheDocument();
    expect(screen.queryByText(/Session Complete/i)).not.toBeInTheDocument();
    expect(screen.getByText("312 km/h")).toBeInTheDocument();
    window.history.replaceState({}, "", "/");
  });

  it("preserves Final Traffic Score and Peak Combo when a traffic session ends normally via rig.updated idle", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url.endsWith("/api/v1/public/venue")) {
          return jsonResponse({ venue: { name: "Apex", slug: "apex" } });
        }
        if (url.endsWith("/api/v1/rigs/rig-8")) {
          return jsonResponse({
            rig: {
              id: "rig-8",
              name: "Bay 8",
              zone: "main",
              number: 8,
              status: "running",
              launcherPolicy: "full_self_service",
              activeSim: "ac",
              activeSessionId: "sess-traffic-norm",
              enabled: true,
              createdAt: "2026-12-30T10:00:00Z",
              updatedAt: "2026-12-30T12:00:00Z",
            },
          });
        }
        if (url.endsWith("/api/v1/rigs/rig-8/policy")) {
          return jsonResponse({ launcherPolicy: "full_self_service" });
        }
        if (url.endsWith("/api/v1/presets")) {
          return jsonResponse({ presets: [] });
        }
        if (url.endsWith("/api/v1/public/groups")) {
          return jsonResponse({ groups: [] });
        }
        return jsonResponse({}, 404);
      }),
    );

    renderRoutes(<RigLauncherPage />, "/rig/:rigId", "/rig/rig-8");
    expect(await screen.findByText(/Bay 8/i)).toBeInTheDocument();

    const ws = mockSockets[0]!;
    await act(async () => {
      ws.emit({
        type: "traffic.updated",
        event: {
          sessionId: "sess-traffic-norm",
          rigId: "rig-8",
          type: "near_miss",
          pointsDelta: 5000,
          totalScore: 18_500,
          combo: 6,
          livesRemaining: 2,
          speedKmh: 265,
          timestampMs: Date.now(),
        },
      });
      // Later combo drops to 2, peak combo should remain 6
      ws.emit({
        type: "traffic.updated",
        event: {
          sessionId: "sess-traffic-norm",
          rigId: "rig-8",
          type: "collision",
          pointsDelta: 0,
          totalScore: 18_500,
          combo: 2,
          livesRemaining: 1,
          speedKmh: 180,
          timestampMs: Date.now(),
        },
      });
    });

    // Session ends normally (timer expired / staff stop -> rig.updated idle)
    await act(async () => {
      ws.emit({
        type: "rig.updated",
        rig: {
          id: "rig-8",
          name: "Bay 8",
          zone: "main",
          number: 8,
          status: "idle",
          launcherPolicy: "full_self_service",
          activeSim: null,
          activeSessionId: null,
          enabled: true,
          createdAt: "2026-12-30T10:00:00Z",
          updatedAt: "2026-12-30T12:15:00Z",
        },
      });
    });

    expect(await screen.findByText(/Session Complete/i)).toBeInTheDocument();
    expect(screen.getByText("18,500")).toBeInTheDocument();
    expect(screen.getByText(/6x/)).toBeInTheDocument();
  });

  it("clears stale telemetry and traffic in LiveTrackTvPage on rig idle and computes bestLapGap across all rows", async () => {
    window.history.replaceState({}, "", "/tv/live?token=tv-secret&zone=main");
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url.endsWith("/api/v1/public/venue")) {
          return jsonResponse({ venue: { name: "Apex", slug: "apex" } });
        }
        if (url.endsWith("/api/v1/public/leaderboards")) {
          return jsonResponse({ leaderboards: [] });
        }
        if (url.includes("/api/v1/rigs")) {
          return jsonResponse({
            rigs: [
              { id: "rig-1", name: "Bay Alpha", zone: "main", number: 1, status: "running", launcherPolicy: "locked_to_staff", enabled: true, createdAt: "", updatedAt: "" },
            ],
          });
        }
        return jsonResponse({}, 404);
      }),
    );

    renderRoutes(<LiveTrackTvPage />, "/tv/live", "/tv/live?token=tv-secret&zone=main");

    await waitFor(() => {
      expect(window.location.search).not.toContain("token=");
      expect(window.location.search).toContain("zone=main");
    });

    const ws = mockSockets[0]!;
    await act(async () => {
      ws.emit({
        type: "telemetry.batch",
        sentAtMs: Date.now(),
        frames: [
          {
            rigId: "rig-1", sim: "ac", timestampMs: Date.now(), trackSlug: "monza", carSlug: "gt3",
            speedKmh: 200, rpm: 7000, gear: 4, throttle: 1, brake: 0, steer: 0,
            lapNumber: 3, currentLapMs: 10_000, lastLapMs: 105_000, bestLapMs: 105_000,
            sectorIndex: 0, normalizedSplinePos: 0.2, worldX: 0, worldZ: 0, isValidLap: true, inPit: false, flags: [],
          },
          {
            rigId: "rig-2", sim: "ac", timestampMs: Date.now(), trackSlug: "monza", carSlug: "gt3",
            speedKmh: 240, rpm: 7500, gear: 5, throttle: 1, brake: 0, steer: 0,
            lapNumber: 2, currentLapMs: 20_000, lastLapMs: 102_000, bestLapMs: 102_000,
            sectorIndex: 1, normalizedSplinePos: 0.5, worldX: 0, worldZ: 0, isValidLap: true, inPit: false, flags: [],
          },
        ],
      });
      ws.emit({
        type: "incident.recorded",
        incident: {
          id: "inc-alpha", sessionId: "s1", rigId: "rig-1", sim: "ac",
          type: "off_track", severity: "minor", timestampMs: Date.now(),
        },
      });
    });

    // Fastest bestLapMs is rig-2 (102_000), so rig-1 shows +3.000 gap
    expect(await screen.findByText("+3.000")).toBeInTheDocument();
    // Incident banner uses initialRigs fallback name "Bay Alpha"
    expect(screen.getAllByText("Bay Alpha").length).toBeGreaterThanOrEqual(2);

    // Flip both rigs idle -> LiveTrackTvPage clears stale telemetry and returns to Track Clear
    await act(async () => {
      ws.emit({
        type: "rig.updated",
        rig: { id: "rig-1", name: "Bay Alpha", zone: "main", number: 1, status: "idle", launcherPolicy: "locked_to_staff", activeSessionId: null, enabled: true, createdAt: "", updatedAt: "" },
      });
      ws.emit({
        type: "rig.updated",
        rig: { id: "rig-2", name: "Bay Beta", zone: "main", number: 2, status: "idle", launcherPolicy: "locked_to_staff", activeSessionId: null, enabled: true, createdAt: "", updatedAt: "" },
      });
    });

    expect(await screen.findByText(/Track Clear/i)).toBeInTheDocument();
    expect(screen.queryByTestId("car-marker-rig-1")).not.toBeInTheDocument();
    window.history.replaceState({}, "", "/");
  });

  it("validates required custom fields (textarea and checkbox) under noValidate in RegisterPage", async () => {
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.endsWith("/api/v1/public/venue")) {
        return jsonResponse({ venue: { name: "Apex", slug: "apex" } });
      }
      if (url.endsWith("/api/v1/public/forms/custom-req")) {
        return jsonResponse({
          form: {
            id: "f-2",
            slug: "custom-req",
            title: "Custom Check-In",
            intro: null,
            imageUrl: null,
            waiverText: "Release.",
            waiverVersion: "1.0",
            fields: [
              { name: "emergencyNote", label: "Emergency Contact", type: "textarea", required: true },
              { name: "rulesAck", label: "Accept Track Rules", type: "checkbox", required: true },
            ],
            sponsorName: null,
            active: true,
          },
        });
      }
      return jsonResponse({}, 404);
    });
    vi.stubGlobal("fetch", fetchMock);

    renderRoutes(<RegisterPage />, "/register/:slug", "/register/custom-req");

    expect(await screen.findByText("Custom Check-In")).toBeInTheDocument();
    expect(screen.getByText(/Emergency Contact \*/)).toBeInTheDocument();
    expect(screen.getByText(/Accept Track Rules \*/)).toBeInTheDocument();

    fireEvent.change(screen.getByLabelText(/Display Name/i), { target: { value: "Alex" } });
    fireEvent.click(screen.getByLabelText(/I have read and accept waiver version 1\.0/i));

    // Missing required textarea -> blocked
    fireEvent.click(screen.getByRole("button", { name: /Complete Check-In/i }));
    expect(await screen.findByRole("alert")).toHaveTextContent(/Emergency Contact/i);
    expect(fetchMock.mock.calls.some(([url]) => String(url).endsWith("/submit"))).toBe(false);

    // Fill textarea, leave required checkbox unchecked -> blocked
    fireEvent.change(screen.getByLabelText(/Emergency Contact/i), { target: { value: "Mom 555-0100" } });
    fireEvent.click(screen.getByRole("button", { name: /Complete Check-In/i }));
    expect(await screen.findByRole("alert")).toHaveTextContent(/Accept Track Rules/i);
    expect(fetchMock.mock.calls.some(([url]) => String(url).endsWith("/submit"))).toBe(false);
  });

  it("extracts gamepad actions and enforces repeat cooldown via useGamepadNavigation", () => {
    const pad = {
      connected: true,
      buttons: Array.from({ length: 16 }, (_, idx) => ({
        pressed: idx === 12 || idx === 0 || idx === 9,
        value: idx === 12 || idx === 0 || idx === 9 ? 1 : 0,
      })),
      axes: [0.8, 0],
    } as unknown as Gamepad;

    const actions = extractPressedGamepadActions(pad);
    expect(actions.has("up")).toBe(true);
    expect(actions.has("right")).toBe(true);
    expect(actions.has("confirm")).toBe(true);
    expect(actions.has("menu")).toBe(true);
    expect(actions.has("back")).toBe(false);

    const rafCallbacks: FrameRequestCallback[] = [];
    vi.stubGlobal("requestAnimationFrame", (cb: FrameRequestCallback) => {
      rafCallbacks.push(cb);
      return rafCallbacks.length;
    });
    vi.stubGlobal("cancelAnimationFrame", vi.fn());
    let now = 0;
    vi.spyOn(performance, "now").mockImplementation(() => now);
    Object.defineProperty(navigator, "getGamepads", {
      configurable: true,
      value: () => [pad],
    });

    const onAction = vi.fn();
    renderHook(() =>
      useGamepadNavigation({
        onAction,
        enabled: true,
        repeatDelayMs: 400,
        repeatIntervalMs: 150,
      }),
    );

    const flush = () => {
      const next = rafCallbacks.shift();
      next?.(now);
    };

    // Initial edge fires all 4
    flush();
    expect(onAction).toHaveBeenCalledTimes(4);

    // Before repeat delay (t=200ms): no repeats
    now = 200;
    flush();
    expect(onAction).toHaveBeenCalledTimes(4);

    // After repeat delay (t=450ms): ONLY directional actions (up, right) repeat, NOT confirm/menu
    now = 450;
    flush();
    const repeated = onAction.mock.calls.slice(4).map(([action]) => action);
    expect(repeated.sort()).toEqual(["right", "up"]);
  });
});

