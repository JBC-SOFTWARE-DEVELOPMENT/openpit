/**
 * Copyright (c) 2026 JBC Software Development LLC & OpenPit Contributors
 * SPDX-License-Identifier: MIT
 */
import { fireEvent, render, screen, waitFor, act } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  formatCountdown,
  formatGap,
  formatLapTime,
  formatSpeed,
} from "../src/lib/format.js";
import { isHexColor, safeAssetUrl } from "../src/lib/validation.js";
import { KIOSK_TOKEN_STORAGE_KEY, setKioskToken } from "../src/lib/api.js";
import { ToastProvider, VenueProvider } from "../src/lib/context.js";
import { ControlRoomPage } from "../src/pages/admin/ControlRoomPage.js";
import { GroupsPage } from "../src/pages/admin/GroupsPage.js";
import { LoginPage } from "../src/pages/admin/LoginPage.js";
import { SetupPage } from "../src/pages/admin/SetupPage.js";
import { KioskPage } from "../src/pages/kiosk/KioskPage.js";

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

function renderWithProviders(ui: React.ReactElement, initialEntries = ["/"]) {
  return render(
    <MemoryRouter initialEntries={initialEntries}>
      <ToastProvider>
        <VenueProvider>{ui}</VenueProvider>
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
  onopen: (() => void) | null = null;
  onclose: (() => void) | null = null;
  onerror: (() => void) | null = null;
  onmessage: ((ev: { data: string }) => void) | null = null;
  constructor(_url: string) {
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
  vi.restoreAllMocks();
  vi.stubGlobal("WebSocket", MockWebSocket);
});

describe("format utilities", () => {
  it("formats lap times, gaps, countdowns, and speeds", () => {
    expect(formatLapTime(103_967)).toBe("1:43.967");
    expect(formatLapTime(58_042)).toBe("0:58.042");
    expect(formatLapTime(null)).toBe("--:--.---");
    expect(formatGap(0)).toBe("LEADER");
    expect(formatGap(1_234)).toBe("+1.234");
    expect(formatGap(65_500)).toBe("+1:05.500");
    expect(formatCountdown("2026-12-30T13:05:30.000Z", Date.parse("2026-12-30T13:00:00.000Z"))).toBe(
      "05:30",
    );
    expect(formatSpeed(243.7)).toBe("244 km/h");
  });
});

describe("SetupPage & LoginPage", () => {
  it("creates initial admin and saves venue branding from SetupPage", async () => {
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.endsWith("/api/v1/public/venue")) {
        return jsonResponse({
          venue: {
            name: "OpenPit Venue",
            slug: "openpit-venue",
            primaryColor: "#ff3b30",
            accentColor: "#00e5a0",
            theme: "carbon",
          },
        });
      }
      if (url.endsWith("/api/v1/auth/setup") && init?.method === "POST") {
        return jsonResponse(
          { user: { id: "u1", username: "director", role: "admin", createdAt: "2026-12-30T13:00:00Z" } },
          201,
        );
      }
      if (url.endsWith("/api/v1/venue/settings") && init?.method === "PATCH") {
        return jsonResponse({
          settings: {
            id: 1,
            name: "Apex Lounge Miami",
            slug: "apex-lounge-miami",
            primaryColor: "#ff3b30",
          },
        });
      }
      return jsonResponse({}, 404);
    });
    vi.stubGlobal("fetch", fetchMock);

    const onAuthenticated = vi.fn();
    renderWithProviders(<SetupPage onAuthenticated={onAuthenticated} />);

    fireEvent.change(screen.getByLabelText(/Venue Name/i), {
      target: { value: "Apex Lounge Miami" },
    });
    fireEvent.change(screen.getByLabelText(/Admin Username/i), {
      target: { value: "director" },
    });
    fireEvent.change(screen.getByLabelText(/Password/i), {
      target: { value: "supersecret123" },
    });
    fireEvent.click(screen.getByRole("button", { name: /Initialize Venue/i }));

    await waitFor(() => expect(onAuthenticated).toHaveBeenCalledTimes(1));

    const setupCall = fetchMock.mock.calls.find(([url]) => String(url).endsWith("/api/v1/auth/setup"));
    expect(setupCall).toBeTruthy();
    expect(JSON.parse(String(setupCall?.[1]?.body))).toEqual({
      username: "director",
      password: "supersecret123",
    });

    const settingsCall = fetchMock.mock.calls.find(([url]) =>
      String(url).endsWith("/api/v1/venue/settings"),
    );
    expect(settingsCall).toBeTruthy();
    expect(JSON.parse(String(settingsCall?.[1]?.body))).toMatchObject({
      name: "Apex Lounge Miami",
      slug: "apex-lounge-miami",
    });
  });

  it("logs in through LoginPage", async () => {
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.endsWith("/api/v1/public/venue")) {
        return jsonResponse({ venue: { name: "Apex Lounge", slug: "apex", primaryColor: "#ff3b30" } });
      }
      if (url.endsWith("/api/v1/auth/login") && init?.method === "POST") {
        return jsonResponse({
          user: { id: "u1", username: "director", role: "admin", createdAt: "2026-12-30T13:00:00Z" },
        });
      }
      return jsonResponse({}, 404);
    });
    vi.stubGlobal("fetch", fetchMock);

    const onAuthenticated = vi.fn();
    renderWithProviders(<LoginPage onAuthenticated={onAuthenticated} />);

    fireEvent.change(screen.getByLabelText(/Username/i), { target: { value: "director" } });
    fireEvent.change(screen.getByLabelText(/Password/i), { target: { value: "supersecret123" } });
    fireEvent.click(screen.getByRole("button", { name: /Sign In/i }));

    await waitFor(() => expect(onAuthenticated).toHaveBeenCalledTimes(1));
  });
});

describe("ControlRoomPage", () => {
  it("renders rig cards, approves AI actions, and starts demo race", async () => {
    let simActive = false;
    let approvalResolved = false;

    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.endsWith("/api/v1/public/venue")) {
        return jsonResponse({ venue: { name: "Apex Lounge", slug: "apex", primaryColor: "#ff3b30" } });
      }
      if (url.endsWith("/api/v1/rigs")) {
        return jsonResponse({
          rigs: [
            {
              id: "rig-1",
              name: "Bay 01",
              zone: "main",
              number: 1,
              status: "running",
              launcherPolicy: "locked_to_staff",
              activeSim: "ac",
              activeSessionId: "sess-1",
              activeDriverId: "drv-1",
              activeDriverPublicId: "pub-1",
              clockEndsAt: new Date(Date.now() + 300_000).toISOString(),
              lastCheckStatus: "ready",
              createdAt: "2026-12-30T12:00:00Z",
              updatedAt: "2026-12-30T12:00:00Z",
            },
          ],
        });
      }
      if (url.endsWith("/api/v1/sessions")) {
        return jsonResponse({
          sessions: [
            {
              id: "sess-1",
              type: "solo",
              mode: "hotlap",
              status: "running",
              title: "Hotlap Session",
              zone: "main",
              sim: "ac",
              trackSlug: "monza",
              carSlug: "ks_ferrari_488_gt3",
              durationMinutes: 15,
              createdAt: "2026-12-30T12:00:00Z",
            },
          ],
        });
      }
      if (url.endsWith("/api/v1/presets")) {
        return jsonResponse({ presets: [] });
      }
      if (url.endsWith("/api/v1/drivers")) {
        return jsonResponse({
          drivers: [
            {
              id: "drv-1",
              publicId: "pub-1",
              displayName: "Elena Vance",
              handle: "evance",
              waiverSignedAt: "2026-12-30T11:00:00Z",
              tags: [],
              isEventGuest: false,
            },
          ],
          total: 1,
        });
      }
      if (url.endsWith("/api/v1/simulator")) {
        return jsonResponse({ active: simActive, sessionId: simActive ? "demo-1" : null, rigIds: [], state: null });
      }
      if (url.endsWith("/api/v1/simulator/start") && init?.method === "POST") {
        simActive = true;
        return jsonResponse({ active: true, sessionId: "demo-1", rigIds: ["rig-1"], state: null });
      }
      if (url.includes("/api/v1/ai/approvals?status=pending")) {
        return jsonResponse({
          approvals: approvalResolved
            ? []
            : [
                {
                  id: "apr-1",
                  toolName: "end_session",
                  impactSummary: "End active session on Bay 01",
                  args: { rigId: "rig-1" },
                  status: "pending",
                  requestedAt: "2026-12-30T13:00:00Z",
                },
              ],
        });
      }
      if (url.endsWith("/api/v1/ai/approvals/apr-1/approve") && init?.method === "POST") {
        approvalResolved = true;
        return jsonResponse({ approval: { id: "apr-1", status: "executed" } });
      }
      return jsonResponse({}, 404);
    });
    vi.stubGlobal("fetch", fetchMock);

    renderWithProviders(<ControlRoomPage />);

    expect(await screen.findByText("Bay 01")).toBeInTheDocument();
    expect(screen.getByText("Elena Vance")).toBeInTheDocument();
    expect(screen.getByText(/End active session on Bay 01/i)).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: /^Approve$/i }));
    await waitFor(() =>
      expect(
        fetchMock.mock.calls.some(([url]) =>
          String(url).endsWith("/api/v1/ai/approvals/apr-1/approve"),
        ),
      ).toBe(true),
    );

    fireEvent.click(screen.getByRole("button", { name: /Start Demo Race/i }));
    await waitFor(() =>
      expect(
        fetchMock.mock.calls.some(([url]) => String(url).endsWith("/api/v1/simulator/start")),
      ).toBe(true),
    );
    expect(await screen.findByRole("button", { name: /Stop Demo/i })).toBeInTheDocument();
  });
});

describe("KioskPage", () => {
  it("pairs with 6-digit code and loads touch staff console with waiver badges", async () => {
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.endsWith("/api/v1/public/venue")) {
        return jsonResponse({ venue: { name: "Apex Lounge", slug: "apex", primaryColor: "#ff3b30" } });
      }
      if (url.endsWith("/api/v1/pairings/claim") && init?.method === "POST") {
        return jsonResponse({
          pairing: { id: "pair-1", kind: "kiosk", label: "Front Desk iPad", paired: true, revoked: false },
          token: "op_kiosk_secret_token",
        });
      }
      if (url.endsWith("/api/v1/auth/status")) {
        const auth = new Headers(init?.headers).get("Authorization");
        if (auth === "Bearer op_kiosk_secret_token") {
          return jsonResponse({ needsSetup: false, authenticated: true, authKind: "kiosk", user: null });
        }
        return jsonResponse({ needsSetup: false, authenticated: false, authKind: "anonymous", user: null });
      }
      if (url.endsWith("/api/v1/rigs")) {
        return jsonResponse({
          rigs: [
            {
              id: "rig-1",
              name: "Bay 01",
              zone: "main",
              number: 1,
              status: "idle",
              launcherPolicy: "walkup_presets",
              activeDriverId: "drv-1",
              lastCheckStatus: "ready",
              createdAt: "2026-12-30T12:00:00Z",
              updatedAt: "2026-12-30T12:00:00Z",
            },
          ],
        });
      }
      if (url.endsWith("/api/v1/drivers")) {
        return jsonResponse({
          drivers: [
            {
              id: "drv-1",
              publicId: "pub-1",
              displayName: "Marcus Chen",
              handle: "mchen",
              waiverSignedAt: "2026-12-30T10:00:00Z",
              tags: [],
              isEventGuest: false,
            },
          ],
          total: 1,
        });
      }
      if (url.endsWith("/api/v1/presets")) return jsonResponse({ presets: [] });
      if (url.endsWith("/api/v1/laps?limit=25")) {
        return jsonResponse({
          laps: [
            {
              id: "lap-1",
              sessionId: "sess-1",
              rigId: "rig-1",
              driverId: "drv-1",
              sim: "ac",
              trackSlug: "monza",
              carSlug: "ks_ferrari_488_gt3",
              carClass: null,
              lapNumber: 3,
              lapTimeMs: 103_967,
              sectorTimesMs: [],
              isValid: true,
              invalidReason: null,
              verifiedContent: true,
              fixedSetup: false,
              assistsUsed: [],
              isEventGuest: false,
              version: 1,
              recordedAt: "2026-12-30T12:10:00Z",
              updatedAt: "2026-12-30T12:10:00Z",
            },
          ],
          total: 1,
        });
      }
      if (url.endsWith("/api/v1/laps/lap-1") && init?.method === "PATCH") {
        return jsonResponse({ lap: { id: "lap-1", isValid: false } });
      }
      if (url.includes("/api/v1/ai/approvals?status=pending")) return jsonResponse({ approvals: [] });
      return jsonResponse({}, 404);
    });
    vi.stubGlobal("fetch", fetchMock);

    renderWithProviders(<KioskPage />);

    const codeInput = await screen.findByLabelText(/Pairing Code/i);
    fireEvent.change(codeInput, { target: { value: "482910" } });
    fireEvent.click(screen.getByRole("button", { name: /Pair Kiosk/i }));

    await waitFor(() => {
      expect(window.localStorage.getItem(KIOSK_TOKEN_STORAGE_KEY)).toBe("op_kiosk_secret_token");
    });

    expect(await screen.findByRole("button", { name: /^Rigs$/i })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Open Track/i })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /^Groups$/i })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Challenges/i })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /^League$/i })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /AI Approvals/i })).toBeInTheDocument();
    expect(await screen.findByText("Marcus Chen")).toBeInTheDocument();
    expect(screen.getByText(/Waiver Signed/i)).toBeInTheDocument();

    fireEvent.click(await screen.findByRole("button", { name: /Strike/i }));
    await waitFor(() => {
      const patchCall = fetchMock.mock.calls.find(
        ([url, init]) => String(url).endsWith("/api/v1/laps/lap-1") && init?.method === "PATCH",
      );
      expect(patchCall).toBeTruthy();
      expect(JSON.parse(String(patchCall?.[1]?.body))).toEqual({
        isValid: false,
        invalidReason: "staff_strike",
      });
    });
  });

  it("rejects non-kiosk pairing codes without storing token", async () => {
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.endsWith("/api/v1/public/venue")) {
        return jsonResponse({ venue: { name: "Apex Lounge", slug: "apex" } });
      }
      if (url.endsWith("/api/v1/pairings/claim") && init?.method === "POST") {
        return jsonResponse({
          pairing: { id: "pair-tv", kind: "tv", label: "Lobby TV", paired: true, revoked: false },
          token: "op_tv_should_not_store",
        });
      }
      return jsonResponse({}, 404);
    });
    vi.stubGlobal("fetch", fetchMock);

    renderWithProviders(<KioskPage />);
    fireEvent.change(await screen.findByLabelText(/Pairing Code/i), { target: { value: "123456" } });
    fireEvent.click(screen.getByRole("button", { name: /Pair Kiosk/i }));

    expect(await screen.findByRole("alert")).toHaveTextContent(/kiosk/i);
    expect(window.localStorage.getItem(KIOSK_TOKEN_STORAGE_KEY)).toBeNull();
  });

  it("retains kiosk token on transient 503/network error during verify, clears on 401", async () => {
    setKioskToken("op_kiosk_keep_me");
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.endsWith("/api/v1/public/venue")) {
        return jsonResponse({ venue: { name: "Apex Lounge", slug: "apex" } });
      }
      if (url.endsWith("/api/v1/auth/status")) {
        return jsonResponse({ error: "Server restarting" }, 503);
      }
      if (url.endsWith("/api/v1/rigs")) return jsonResponse({ rigs: [] });
      if (url.endsWith("/api/v1/drivers")) return jsonResponse({ drivers: [], total: 0 });
      if (url.endsWith("/api/v1/presets")) return jsonResponse({ presets: [] });
      if (url.endsWith("/api/v1/laps?limit=25")) return jsonResponse({ laps: [], total: 0 });
      if (url.includes("/api/v1/ai/approvals?status=pending")) return jsonResponse({ approvals: [] });
      return jsonResponse({}, 404);
    });
    vi.stubGlobal("fetch", fetchMock);

    const { unmount } = renderWithProviders(<KioskPage />);
    expect(await screen.findByRole("button", { name: /^Rigs$/i })).toBeInTheDocument();
    expect(window.localStorage.getItem(KIOSK_TOKEN_STORAGE_KEY)).toBe("op_kiosk_keep_me");
    unmount();

    // Now simulate 401 -> token should be cleared and pairing screen shown
    fetchMock.mockImplementation(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.endsWith("/api/v1/public/venue")) {
        return jsonResponse({ venue: { name: "Apex Lounge", slug: "apex" } });
      }
      if (url.endsWith("/api/v1/auth/status")) {
        return jsonResponse({ error: "Unauthorized" }, 401);
      }
      return jsonResponse({}, 404);
    });

    renderWithProviders(<KioskPage />);
    expect(await screen.findByLabelText(/Pairing Code/i)).toBeInTheDocument();
    expect(window.localStorage.getItem(KIOSK_TOKEN_STORAGE_KEY)).toBeNull();
  });
});

describe("validation helpers", () => {
  it("validates safeAssetUrl and isHexColor", () => {
    expect(safeAssetUrl("https://cdn.example.com/logo.png")).toBe("https://cdn.example.com/logo.png");
    expect(safeAssetUrl("http://127.0.0.1:4100/logo.png")).toBe("http://127.0.0.1:4100/logo.png");
    expect(safeAssetUrl("/assets/logo.png")).toBe("/assets/logo.png");
    expect(safeAssetUrl("javascript:alert(1)")).toBeNull();
    expect(safeAssetUrl("data:image/svg+xml,<svg/>")).toBeNull();
    expect(safeAssetUrl("//evil.example.com/x.png")).toBeNull();
    expect(safeAssetUrl("   ")).toBeNull();

    expect(isHexColor("#ff3b30")).toBe(true);
    expect(isHexColor("#0f8")).toBe(true);
    expect(isHexColor("red; background:url(x)")).toBe(false);
    expect(isHexColor("123456")).toBe(false);
  });
});

describe("ControlRoomPage WS sync & stale field cleanup", () => {
  it("re-fetches approvals on ai.approval_resolved and clears stale rig fields on session end", async () => {
    let pendingApprovals = [
      {
        id: "apr-live",
        toolName: "pause_rig",
        impactSummary: "Pause Bay 02",
        args: { rigId: "rig-2" },
        status: "pending",
        requestedAt: "2026-12-30T13:00:00Z",
      },
    ];

    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.endsWith("/api/v1/public/venue")) {
        return jsonResponse({ venue: { name: "Apex", slug: "apex", primaryColor: "#ff3b30" } });
      }
      if (url.endsWith("/api/v1/rigs")) {
        return jsonResponse({
          rigs: [
            {
              id: "rig-2",
              name: "Bay 02",
              zone: "main",
              number: 2,
              status: "paused",
              launcherPolicy: "locked_to_staff",
              activeSim: "ac",
              activeSessionId: "sess-2",
              activeDriverId: "drv-2",
              clockEndsAt: "2026-12-30T14:00:00Z",
              pausedAt: "2026-12-30T13:30:00Z",
              remainingMsOnPause: 245_000,
              createdAt: "2026-12-30T12:00:00Z",
              updatedAt: "2026-12-30T12:00:00Z",
            },
          ],
        });
      }
      if (url.endsWith("/api/v1/sessions")) return jsonResponse({ sessions: [] });
      if (url.endsWith("/api/v1/presets")) return jsonResponse({ presets: [] });
      if (url.endsWith("/api/v1/drivers")) {
        return jsonResponse({
          drivers: [
            {
              id: "drv-2",
              publicId: "pub-2",
              displayName: "Sora Takahashi",
              handle: "sora",
              tags: [],
              isEventGuest: false,
            },
          ],
          total: 1,
        });
      }
      if (url.endsWith("/api/v1/simulator")) {
        return jsonResponse({ active: false, sessionId: null, rigIds: [], state: null });
      }
      if (url.includes("/api/v1/ai/approvals?status=pending")) {
        return jsonResponse({ approvals: pendingApprovals });
      }
      return jsonResponse({}, 404);
    });
    vi.stubGlobal("fetch", fetchMock);

    renderWithProviders(<ControlRoomPage />);

    expect(await screen.findByText("Bay 02")).toBeInTheDocument();
    expect(screen.getByText("Sora Takahashi")).toBeInTheDocument();
    expect(screen.getByText("04:05")).toBeInTheDocument(); // paused remainingMsOnPause
    expect(screen.getByText(/Pause Bay 02/i)).toBeInTheDocument();

    // Resolve approval via WS -> ControlRoomPage re-fetches and removes banner
    pendingApprovals = [];
    const ws = mockSockets[0]!;
    await act(async () => {
      ws.emit({
        type: "ai.approval_resolved",
        approval: {
          id: "apr-live",
          toolName: "pause_rig",
          summary: "Pause Bay 02",
          args: {},
          status: "approved",
          requestedBy: "mcp",
          createdAt: "2026-12-30T13:00:00Z",
          expiresAt: "2026-12-30T13:15:00Z",
        },
      });
      ws.emit({
        type: "rig.updated",
        rig: {
          id: "rig-2",
          name: "Bay 02",
          zone: "main",
          number: 2,
          status: "idle",
          launcherPolicy: "locked_to_staff",
          activeSim: null,
          activeSessionId: null,
          activeDriverPublicId: null,
          enabled: true,
          createdAt: "2026-12-30T12:00:00Z",
          updatedAt: "2026-12-30T13:35:00Z",
        },
      });
    });

    await waitFor(() => {
      expect(screen.queryByText(/Pause Bay 02/i)).not.toBeInTheDocument();
      expect(screen.queryByText("Sora Takahashi")).not.toBeInTheDocument();
      expect(screen.getByText("Unassigned")).toBeInTheDocument();
      expect(screen.getByText("--:--")).toBeInTheDocument();
    });
  });
});

describe("GroupsPage ExternalBundleResult contract", () => {
  it("hides joinUri bar when joinUri is null and displays generated bundle files", async () => {
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.endsWith("/api/v1/public/venue")) {
        return jsonResponse({ venue: { name: "Apex", slug: "apex" } });
      }
      if (url.endsWith("/api/v1/groups") && !init?.method) {
        return jsonResponse({
          groups: [
            {
              id: "grp-1",
              type: "group",
              mode: "race_group",
              status: "running",
              title: "Friday ACC GT3",
              zone: "main",
              sim: "acc",
              trackSlug: "spa",
              carSlug: "ferrari_296_gt3",
              durationMinutes: 30,
              joinUri: null,
              isPublicRemoteJoin: false,
              createdAt: "2026-12-30T12:00:00Z",
            },
          ],
        });
      }
      if (url.endsWith("/api/v1/rigs")) return jsonResponse({ rigs: [] });
      if (url.endsWith("/api/v1/groups/grp-1/bundle") && init?.method === "POST") {
        return jsonResponse({
          mode: "external",
          sim: "acc",
          serverHost: "192.168.1.10",
          udpPort: 9600,
          tcpPort: 9600,
          httpPort: 8081,
          pluginLocalPort: 11000,
          pluginAddress: "127.0.0.1:12000",
          joinUri: null,
          files: [
            {
              path: "cfg/configuration.json",
              content: '{"udpPort":9600}',
              contentType: "application/json",
            },
          ],
        });
      }
      return jsonResponse({}, 404);
    });
    vi.stubGlobal("fetch", fetchMock);

    renderWithProviders(<GroupsPage />);
    fireEvent.click(await screen.findByRole("button", { name: /Config Bundle/i }));

    expect(await screen.findByText("cfg/configuration.json")).toBeInTheDocument();
    expect(screen.getByText('{"udpPort":9600}')).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /^Copy$/i })).not.toBeInTheDocument();
  });
});
