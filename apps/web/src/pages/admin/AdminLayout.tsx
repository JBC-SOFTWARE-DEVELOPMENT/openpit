/**
 * Copyright (c) 2026 JBC Software Development LLC & OpenPit Contributors
 * SPDX-License-Identifier: MIT
 */
import { Suspense, useEffect, useState } from "react";
import { NavLink, Outlet } from "react-router-dom";
import {
  Activity,
  Bot,
  Flag,
  LayoutDashboard,
  ListOrdered,
  LogOut,
  Menu,
  Radio,
  Settings,
  Tablet,
  Timer,
  Trophy,
  Tv,
  Users,
  X,
} from "lucide-react";
import { LoadingState } from "../../components/ui.js";
import { api } from "../../lib/api.js";
import { useVenue } from "../../lib/context.js";
import type { SafeAdminUser } from "../../lib/types.js";
import { safeAssetUrl } from "../../lib/validation.js";
import { useVenueStream } from "../../lib/ws.js";

const NAV_ITEMS = [
  { to: "/admin", end: true, label: "Control Room", icon: LayoutDashboard },
  { to: "/admin/open-track", label: "Open Track", icon: ListOrdered },
  { to: "/admin/groups", label: "Groups", icon: Radio },
  { to: "/admin/competitions", label: "Competitions", icon: Trophy },
  { to: "/admin/laps", label: "Lap Editor", icon: Timer },
  { to: "/admin/leaderboards", label: "Leaderboards", icon: Flag },
  { to: "/admin/drivers", label: "Drivers & QR", icon: Users },
  { to: "/admin/settings", label: "Settings", icon: Settings },
];

export function AdminLayout({
  user,
  onLogout,
}: {
  user: SafeAdminUser | null;
  onLogout: () => Promise<void>;
}) {
  const { venue } = useVenue();
  const safeLogoUrl = safeAssetUrl(venue.logoUrl);
  const stream = useVenueStream({ channel: "all" });
  const [pendingCount, setPendingCount] = useState(0);
  const [sidebarOpen, setSidebarOpen] = useState(false);

  useEffect(() => {
    let active = true;
    const loadApprovals = async () => {
      try {
        const res = await api.ai.approvals("pending");
        if (active) setPendingCount(res.approvals.length);
      } catch {
        // ignore background poll errors
      }
    };
    void loadApprovals();
    return () => {
      active = false;
    };
  }, [stream.approvalRevision]);

  const effectivePending = pendingCount;

  return (
    <div className="flex min-h-screen bg-[#0a0c10] text-[#f3f5f8]">
      {/* Mobile overlay */}
      {sidebarOpen && (
        <div
          className="fixed inset-0 z-30 bg-black/60 lg:hidden"
          onClick={() => setSidebarOpen(false)}
        />
      )}

      {/* Sidebar */}
      <aside
        className={`fixed inset-y-0 left-0 z-40 flex w-60 flex-col border-r border-[#273041] bg-[#0e1218] transition-transform lg:static lg:translate-x-0 ${
          sidebarOpen ? "translate-x-0" : "-translate-x-full"
        }`}
      >
        <div className="flex h-16 items-center justify-between border-b border-[#273041] px-4">
          <div className="flex items-center gap-2.5 min-w-0">
            {safeLogoUrl ? (
              <img src={safeLogoUrl} alt={venue.name} className="h-8 w-8 rounded-md object-cover" />
            ) : (
              <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-md bg-[var(--op-primary)] text-white font-display font-bold text-lg">
                OP
              </div>
            )}
            <div className="min-w-0">
              <div className="truncate font-display text-lg font-bold uppercase tracking-wider text-white leading-tight">
                {venue.name}
              </div>
              <div className="text-[10px] font-mono-num uppercase tracking-widest text-slate-400">
                OpenPit Control
              </div>
            </div>
          </div>
          <button
            type="button"
            onClick={() => setSidebarOpen(false)}
            aria-label="Close navigation"
            className="rounded p-1 text-slate-400 hover:text-white lg:hidden"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <nav className="flex-1 space-y-1 overflow-y-auto p-3">
          {NAV_ITEMS.map(({ to, end, label, icon: Icon }) => (
            <NavLink
              key={to}
              to={to}
              end={end}
              onClick={() => setSidebarOpen(false)}
              className={({ isActive }) =>
                `flex items-center gap-2.5 rounded-lg px-3 py-2 text-sm font-medium transition-colors ${
                  isActive
                    ? "bg-[var(--op-primary)]/15 text-white border border-[var(--op-primary)]/35"
                    : "text-slate-400 border border-transparent hover:bg-[#1b212c] hover:text-slate-100"
                }`
              }
            >
              <Icon className="h-4 w-4 shrink-0" />
              <span className="truncate">{label}</span>
              {to === "/admin" && effectivePending > 0 && (
                <span className="ml-auto rounded-full bg-amber-500/20 px-1.5 py-0.5 font-mono-num text-[10px] font-bold text-amber-300 border border-amber-500/40">
                  {effectivePending}
                </span>
              )}
            </NavLink>
          ))}

          <div className="my-3 border-t border-[#273041]" />
          <div className="px-3 pb-1 text-[10px] font-semibold uppercase tracking-widest text-slate-500">
            Displays &amp; Consoles
          </div>
          <NavLink
            to="/kiosk"
            className="flex items-center gap-2.5 rounded-lg px-3 py-2 text-sm text-slate-400 hover:bg-[#1b212c] hover:text-white"
          >
            <Tablet className="h-4 w-4" />
            <span>Staff Kiosk</span>
          </NavLink>
          <NavLink
            to="/tv/live"
            className="flex items-center gap-2.5 rounded-lg px-3 py-2 text-sm text-slate-400 hover:bg-[#1b212c] hover:text-white"
          >
            <Tv className="h-4 w-4" />
            <span>Live Pit Wall TV</span>
          </NavLink>
        </nav>

        <div className="border-t border-[#273041] p-3">
          <div className="flex items-center justify-between gap-2 rounded-lg bg-[#12161e] px-3 py-2">
            <div className="min-w-0">
              <div className="truncate text-xs font-semibold text-white">
                {user?.username ?? "Admin"}
              </div>
              <div className="text-[10px] uppercase tracking-wider text-slate-500">
                {user?.role ?? "staff"}
              </div>
            </div>
            <button
              type="button"
              onClick={() => void onLogout()}
              className="rounded-md p-1.5 text-slate-400 hover:bg-[#1b212c] hover:text-red-400"
              aria-label="Log out"
              title="Log out"
            >
              <LogOut className="h-4 w-4" />
            </button>
          </div>
        </div>
      </aside>

      {/* Main area */}
      <div className="flex min-w-0 flex-1 flex-col">
        <header className="sticky top-0 z-20 flex h-16 items-center justify-between gap-3 border-b border-[#273041] bg-[#0a0c10]/90 px-4 backdrop-blur-sm lg:px-6">
          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={() => setSidebarOpen(true)}
              aria-label="Open navigation"
              className="rounded-lg border border-[#273041] bg-[#12161e] p-2 text-slate-300 lg:hidden"
            >
              <Menu className="h-4 w-4" />
            </button>
            <div className="flex items-center gap-2 font-mono-num text-xs text-slate-400">
              <Activity className="h-3.5 w-3.5 text-[var(--op-accent)]" />
              <span className="hidden sm:inline">TELEMETRY BUS:</span>
              <span
                className={`inline-flex items-center gap-1.5 rounded-full border px-2 py-0.5 text-[11px] font-semibold ${
                  stream.connected
                    ? "border-emerald-500/35 bg-emerald-500/10 text-emerald-300"
                    : "border-zinc-700 bg-zinc-800/60 text-zinc-400"
                }`}
              >
                <span
                  className={`h-1.5 w-1.5 rounded-full ${
                    stream.connected ? "bg-emerald-400 animate-op-pulse" : "bg-zinc-500"
                  }`}
                />
                {stream.connected ? "LIVE WS" : "RECONNECTING"}
              </span>
            </div>
          </div>

          <div className="flex items-center gap-3">
            {effectivePending > 0 && (
              <NavLink
                to="/admin"
                className="inline-flex items-center gap-1.5 rounded-full border border-amber-500/40 bg-amber-500/15 px-3 py-1 text-xs font-semibold text-amber-300 hover:bg-amber-500/25"
              >
                <Bot className="h-3.5 w-3.5" />
                <span>{effectivePending} AI Approval{effectivePending > 1 ? "s" : ""}</span>
              </NavLink>
            )}
          </div>
        </header>

        <main className="flex-1 p-4 lg:p-6">
          <Suspense fallback={<LoadingState label="Loading view..." />}>
            <Outlet context={{ stream }} />
          </Suspense>
        </main>
      </div>
    </div>
  );
}
