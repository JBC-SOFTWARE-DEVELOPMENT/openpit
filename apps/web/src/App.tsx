/**
 * Copyright (c) 2026 JBC Software Development LLC & OpenPit Contributors
 * SPDX-License-Identifier: MIT
 */
import { useCallback, useEffect, useState } from "react";
import { BrowserRouter, Link, Navigate, Route, Routes } from "react-router-dom";
import { api } from "./lib/api.js";
import { ToastProvider, VenueProvider } from "./lib/context.js";
import type { AuthStatusResponse } from "./lib/types.js";
import { LoadingState } from "./components/ui.js";
import { AdminLayout } from "./pages/admin/AdminLayout.js";
import { CompetitionsPage } from "./pages/admin/CompetitionsPage.js";
import { ControlRoomPage } from "./pages/admin/ControlRoomPage.js";
import { DriversPage } from "./pages/admin/DriversPage.js";
import { GroupsPage } from "./pages/admin/GroupsPage.js";
import { LapEditorPage } from "./pages/admin/LapEditorPage.js";
import { LeaderboardsPage } from "./pages/admin/LeaderboardsPage.js";
import { LoginPage } from "./pages/admin/LoginPage.js";
import { OpenTrackPage } from "./pages/admin/OpenTrackPage.js";
import { SettingsPage } from "./pages/admin/SettingsPage.js";
import { SetupPage } from "./pages/admin/SetupPage.js";
import { KioskPage } from "./pages/kiosk/KioskPage.js";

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

function PlaceholderRoute({ title, subtitle }: { title: string; subtitle: string }) {
  return (
    <div className="op-grid-bg flex min-h-screen items-center justify-center p-6">
      <div className="op-panel max-w-md p-6 text-center space-y-3">
        <h1 className="font-display text-3xl font-bold uppercase tracking-wide text-white">
          {title}
        </h1>
        <p className="text-sm text-slate-400">{subtitle}</p>
        <Link
          to="/admin"
          className="op-btn-secondary inline-flex rounded-lg px-4 py-2 text-xs uppercase tracking-wider"
        >
          Back to Control Room
        </Link>
      </div>
    </div>
  );
}

export function App() {
  return (
    <BrowserRouter>
      <ToastProvider>
        <VenueProvider>
          <Routes>
            <Route path="/" element={<Navigate to="/admin" replace />} />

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

            {/* Task 10 display & public routes */}
            <Route
              path="/tv/board/:slug"
              element={
                <PlaceholderRoute
                  title="TV Leaderboard Display"
                  subtitle="Dedicated full-screen TV board view coming in Task 10."
                />
              }
            />
            <Route
              path="/tv/live"
              element={
                <PlaceholderRoute
                  title="Live Pit Wall TV"
                  subtitle="Full-screen live track map and timing tower coming in Task 10."
                />
              }
            />
            <Route
              path="/rig/:rigId"
              element={
                <PlaceholderRoute
                  title="Rig Cockpit Display"
                  subtitle="Idle attract screen and in-rig status display coming in Task 10."
                />
              }
            />
            <Route
              path="/register/:slug"
              element={
                <PlaceholderRoute
                  title="Driver QR Registration"
                  subtitle="Public mobile check-in and waiver form coming in Task 10."
                />
              }
            />
            <Route
              path="/drivers/:id"
              element={
                <PlaceholderRoute
                  title="Public Driver Profile"
                  subtitle="Zero-PII driver stats and passport card coming in Task 10."
                />
              }
            />
            <Route
              path="/leaderboards"
              element={
                <PlaceholderRoute
                  title="Public Leaderboards"
                  subtitle="Public web leaderboard directory coming in Task 10."
                />
              }
            />
          </Routes>
        </VenueProvider>
      </ToastProvider>
    </BrowserRouter>
  );
}

export default App;
