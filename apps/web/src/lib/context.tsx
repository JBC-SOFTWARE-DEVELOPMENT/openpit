/**
 * Copyright (c) 2026 JBC Software Development LLC & OpenPit Contributors
 * SPDX-License-Identifier: MIT
 */
import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from "react";
import { CheckCircle2, AlertTriangle, X } from "lucide-react";
import { api } from "./api.js";
import type { PublicVenueInfo } from "./types.js";
import { isHexColor } from "./validation.js";

const DEFAULT_VENUE: PublicVenueInfo = {
  name: "OpenPit Venue",
  slug: "openpit-venue",
  logoUrl: null,
  primaryColor: "#ff3b30",
  accentColor: "#00e5a0",
  theme: "carbon",
  idleHeadline: null,
  idlePrompt: null,
  idleVideoUrl: null,
  timezone: "UTC",
};

interface VenueContextValue {
  venue: PublicVenueInfo;
  refreshVenue: () => Promise<void>;
}

const VenueContext = createContext<VenueContextValue>({
  venue: DEFAULT_VENUE,
  refreshVenue: async () => {},
});

function applyVenueTheme(venue: PublicVenueInfo) {
  if (typeof document === "undefined") return;
  const root = document.documentElement;
  if (isHexColor(venue.primaryColor)) {
    root.style.setProperty("--op-primary", venue.primaryColor.trim());
  }
  if (isHexColor(venue.accentColor)) {
    root.style.setProperty("--op-accent", venue.accentColor.trim());
  }
}

export function VenueProvider({ children }: { children: ReactNode }) {
  const [venue, setVenue] = useState<PublicVenueInfo>(DEFAULT_VENUE);

  const refreshVenue = useCallback(async () => {
    try {
      const data = await api.public.venue();
      const merged = { ...DEFAULT_VENUE, ...data.venue };
      setVenue(merged);
      applyVenueTheme(merged);
    } catch {
      applyVenueTheme(DEFAULT_VENUE);
    }
  }, []);

  useEffect(() => {
    void refreshVenue();
  }, [refreshVenue]);

  return <VenueContext.Provider value={{ venue, refreshVenue }}>{children}</VenueContext.Provider>;
}

export function useVenue() {
  return useContext(VenueContext);
}

interface ToastItem {
  id: string;
  message: string;
  tone: "success" | "error" | "info";
}

interface ToastContextValue {
  notify: (message: string, tone?: "success" | "error" | "info") => void;
}

const ToastContext = createContext<ToastContextValue>({ notify: () => {} });

export function ToastProvider({ children }: { children: ReactNode }) {
  const [toasts, setToasts] = useState<ToastItem[]>([]);

  const dismiss = useCallback((id: string) => {
    setToasts((prev) => prev.filter((t) => t.id !== id));
  }, []);

  const notify = useCallback((message: string, tone: "success" | "error" | "info" = "info") => {
    const id = `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
    setToasts((prev) => [...prev.slice(-3), { id, message, tone }]);
    window.setTimeout(() => {
      setToasts((prev) => prev.filter((t) => t.id !== id));
    }, 4200);
  }, []);

  return (
    <ToastContext.Provider value={{ notify }}>
      {children}
      <div
        aria-live="polite"
        className="pointer-events-none fixed right-4 bottom-4 z-50 flex flex-col gap-2"
      >
        {toasts.map((toast) => (
          <div
            key={toast.id}
            className={`pointer-events-auto flex items-center gap-2.5 rounded-lg border px-3.5 py-2.5 text-sm shadow-2xl ${
              toast.tone === "error"
                ? "border-red-500/40 bg-[#1e1214] text-red-200"
                : toast.tone === "success"
                  ? "border-emerald-500/40 bg-[#0e1c17] text-emerald-200"
                  : "border-[#273041] bg-[#1b212c] text-[#f3f5f8]"
            }`}
          >
            {toast.tone === "error" ? (
              <AlertTriangle className="h-4 w-4 shrink-0 text-red-400" />
            ) : (
              <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-400" />
            )}
            <span>{toast.message}</span>
            <button
              type="button"
              onClick={() => dismiss(toast.id)}
              className="ml-1 rounded p-0.5 text-slate-400 hover:text-white"
              aria-label="Dismiss notification"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        ))}
      </div>
    </ToastContext.Provider>
  );
}

export function useToast() {
  return useContext(ToastContext);
}
