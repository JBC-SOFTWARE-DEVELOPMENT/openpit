/**
 * Copyright (c) 2026 JBC Software Development LLC & OpenPit Contributors
 * SPDX-License-Identifier: MIT
 */
import { lazy, Suspense, useCallback, useEffect, useState } from "react";
import { BrowserRouter, Link, Route, Routes } from "react-router-dom";
import {
  Flag,
  Gamepad2,
  LayoutDashboard,
  Tablet,
  Trophy,
  Tv,
} from "lucide-react";
import { api } from "./lib/api.js";
import { ToastProvider, useVenue, VenueProvider } from "./lib/context.js";
import type { AuthStatusResponse } from "./lib/types.js";
import { isHexColor, safeAssetUrl } from "./lib/validation.js";
import { LoadingState } from "./components/ui.js";

const AdminLayout = lazy(() =>
  import("./pages/admin/AdminLayout.js").then((m) => ({ default: m.AdminLayout })),
);
const CompetitionsPage = lazy(() =>
  import("./pages/admin/CompetitionsPage.js").then((m) => ({ default: m.CompetitionsPage })),
);
const ControlRoomPage = lazy(() =>
  import("./pages/admin/ControlRoomPage.js").then((m) => ({ default: m.ControlRoomPage })),
);
const DriversPage = lazy(() =>
  import("./pages/admin/DriversPage.js").then((m) => ({ default: m.DriversPage })),
);
const GroupsPage = lazy(() =>
  import("./pages/admin/GroupsPage.js").then((m) => ({ default: m.GroupsPage })),
);
const LapEditorPage = lazy(() =>
  import("./pages/admin/LapEditorPage.js").then((m) => ({ default: m.LapEditorPage })),
);
const LeaderboardsPage = lazy(() =>
  import("./pages/admin/LeaderboardsPage.js").then((m) => ({ default: m.LeaderboardsPage })),
);
const LoginPage = lazy(() =>
  import("./pages/admin/LoginPage.js").then((m) => ({ default: m.LoginPage })),
);
const OpenTrackPage = lazy(() =>
  import("./pages/admin/OpenTrackPage.js").then((m) => ({ default: m.OpenTrackPage })),
);
const SettingsPage = lazy(() =>
  import("./pages/admin/SettingsPage.js").then((m) => ({ default: m.SettingsPage })),
);
const SetupPage = lazy(() =>
  import("./pages/admin/SetupPage.js").then((m) => ({ default: m.SetupPage })),
);
const KioskPage = lazy(() =>
  import("./pages/kiosk/KioskPage.js").then((m) => ({ default: m.KioskPage })),
);
const DriverProfilePage = lazy(() =>
  import("./pages/public/DriverProfilePage.js").then((m) => ({ default: m.DriverProfilePage })),
);
const PublicLeaderboardsPage = lazy(() =>
  import("./pages/public/PublicLeaderboardsPage.js").then((m) => ({
    default: m.PublicLeaderboardsPage,
  })),
);
const RegisterPage = lazy(() =>
  import("./pages/public/RegisterPage.js").then((m) => ({ default: m.RegisterPage })),
);
const RigLauncherPage = lazy(() =>
  import("./pages/rig/RigLauncherPage.js").then((m) => ({ default: m.RigLauncherPage })),
);
const LeaderboardTvPage = lazy(() =>
  import("./pages/tv/LeaderboardTvPage.js").then((m) => ({ default: m.LeaderboardTvPage })),
);
const LiveTrackTvPage = lazy(() =>
  import("./pages/tv/LiveTrackTvPage.js").then((m) => ({ default: m.LiveTrackTvPage })),
);

const BroadcastOverlayPage = lazy(() =>
  import("./pages/overlay/BroadcastOverlayPage.js").then((m) => ({ default: m.BroadcastOverlayPage })),
);

function RouteLoadingFallback() {
  return (
    <div className="flex min-h-screen items-center justify-center bg-[#0a0c10]">
      <LoadingState label="Loading OpenPit..." />
    </div>
  );
}

function AdminGate() {
  const [status, setStatus] = useState<AuthStatusResponse | null>(null);
  const [loading, setLoading] = useState(true);

  const checkAuth = useCallback(async () => {
    try {
      const res = await api.auth.status();
      setStatus(res);
    } catch {
      setStatus({ needsSetup: false, authenticated: false, authKind: "anonymous", user: null });
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void checkAuth();
  }, [checkAuth]);

  const handleLogout = async () => {
    try {
      await api.auth.logout();
    } finally {
      await checkAuth();
    }
  };

  if (loading || !status) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-[#0a0c10]">
        <LoadingState label="Checking venue status..." />
      </div>
    );
  }

  if (status.needsSetup) {
    return <SetupPage onAuthenticated={() => void checkAuth()} />;
  }

  if (!status.authenticated || status.authKind !== "admin") {
    return <LoginPage onAuthenticated={() => void checkAuth()} />;
  }

  return <AdminLayout user={status.user} onLogout={handleLogout} />;
}

const PORTAL_CARDS = [
  {
    to: "/admin",
    title: "Admin Control Room",
    description: "Manage rigs, sessions, Open Track queues, leagues, Lap Editor, and settings.",
    icon: LayoutDashboard,
  },
  {
    to: "/kiosk",
    title: "Staff Kiosk",
    description: "Pair front-desk tablets for touch session control, check-ins, and AI approvals.",
    icon: Tablet,
  },
  {
    to: "/tv/live",
    title: "Live Pit Wall TV",
    description: "Real-time SVG track map, timing tower, traffic lives, and incident banners.",
    icon: Tv,
  },
  {
    to: "/leaderboards",
    title: "Public Leaderboards",
    description: "Browse hotlap and traffic boards with fullscreen 16:9 and 9:16 TV modes.",
    icon: Trophy,
  },
  {
    to: "/rig/rig-1",
    title: "Rig Launcher Demo",
    description: "Keyboard-free cockpit launcher with Gamepad, wheel, and WS navigation.",
    icon: Gamepad2,
  },
] as const;

function LandingHubPage() {
  const { venue } = useVenue();
  const primaryColor = isHexColor(venue.primaryColor) ? venue.primaryColor.trim() : "#ff3b30";
  const accentColor = isHexColor(venue.accentColor) ? venue.accentColor.trim() : "#00e5a0";
  const safeLogo = safeAssetUrl(venue.logoUrl);

  return (
    <div
      className="op-grid-bg flex min-h-screen flex-col items-center justify-center bg-[#0a0c10] px-6 py-12"
      style={{
        backgroundImage: `radial-gradient(circle at 20% 10%, ${primaryColor}22 0%, transparent 45%), radial-gradient(circle at 80% 90%, ${accentColor}16 0%, transparent 40%)`,
      }}
    >
      <div className="w-full max-w-5xl space-y-8">
        <header className="flex flex-col items-center gap-3 text-center">
          {safeLogo ? (
            <img
              src={safeLogo}
              alt={venue.name}
              className="h-16 w-16 rounded-2xl border border-[#273041] bg-[#12161e] object-contain p-2 shadow-xl"
            />
          ) : (
            <div
              className="flex h-16 w-16 items-center justify-center rounded-2xl text-white shadow-xl"
              style={{ backgroundColor: primaryColor }}
            >
              <Flag className="h-8 w-8" />
            </div>
          )}
          <div className="font-mono-num text-xs uppercase tracking-[0.22em] text-slate-400">
            OpenPit Sim-Racing Platform
          </div>
          <h1 className="font-display text-5xl font-bold uppercase tracking-wide text-white sm:text-6xl">
            {venue.name}
          </h1>
          <p className="max-w-xl text-sm text-slate-400">
            Select a venue surface below — all screens run directly from this single local origin.
          </p>
        </header>

        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {PORTAL_CARDS.map((card) => {
            const Icon = card.icon;
            return (
              <Link
                key={card.to}
                to={card.to}
                className="op-panel group flex flex-col justify-between gap-4 p-5 transition hover:border-slate-500 hover:bg-[#171d29]"
              >
                <div className="space-y-3">
                  <div
                    className="inline-flex h-10 w-10 items-center justify-center rounded-lg border border-[#273041] bg-[#0e1218] text-slate-200 transition group-hover:scale-105"
                    style={{ color: accentColor }}
                  >
                    <Icon className="h-5 w-5" />
                  </div>
                  <h2 className="font-display text-2xl font-bold uppercase tracking-wide text-white">
                    {card.title}
                  </h2>
                  <p className="text-xs leading-relaxed text-slate-400">{card.description}</p>
                </div>
                <span className="font-mono-num text-[11px] uppercase tracking-wider text-slate-400 group-hover:text-white">
                  Open {card.to} →
                </span>
              </Link>
            );
          })}
        </div>
      </div>
    </div>
  );
}

export function App() {
  return (
    <BrowserRouter>
      <ToastProvider>
        <VenueProvider>
          <Suspense fallback={<RouteLoadingFallback />}>
            <Routes>
              <Route path="/" element={<LandingHubPage />} />

              <Route path="/admin" element={<AdminGate />}>
                <Route index element={<ControlRoomPage />} />
                <Route path="open-track" element={<OpenTrackPage />} />
                <Route path="groups" element={<GroupsPage />} />
                <Route path="competitions" element={<CompetitionsPage />} />
                <Route path="laps" element={<LapEditorPage />} />
                <Route path="leaderboards" element={<LeaderboardsPage />} />
                <Route path="drivers" element={<DriversPage />} />
                <Route path="settings" element={<SettingsPage />} />
              </Route>

              <Route path="/kiosk" element={<KioskPage />} />

              <Route path="/tv/board/:slug" element={<LeaderboardTvPage />} />
              <Route path="/tv/live" element={<LiveTrackTvPage />} />
              <Route path="/overlay/timing" element={<BroadcastOverlayPage />} />
              <Route path="/rig/:rigId" element={<RigLauncherPage />} />
              <Route path="/register/:slug" element={<RegisterPage />} />
              <Route path="/drivers/:id" element={<DriverProfilePage />} />
              <Route path="/leaderboards" element={<PublicLeaderboardsPage />} />
            </Routes>
          </Suspense>
        </VenueProvider>
      </ToastProvider>
    </BrowserRouter>
  );
}

export default App;
