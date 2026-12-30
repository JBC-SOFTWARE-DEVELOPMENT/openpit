/**
 * Copyright (c) 2026 JBC Software Development LLC & OpenPit Contributors
 * SPDX-License-Identifier: MIT
 */
import { useState, type FormEvent } from "react";
import { Flag, ShieldCheck } from "lucide-react";
import { api } from "../../lib/api.js";
import { useVenue } from "../../lib/context.js";
import { slugifyLabel } from "../../lib/format.js";
import { isHexColor } from "../../lib/validation.js";
import { ErrorBanner } from "../../components/ui.js";

export function SetupPage({ onAuthenticated }: { onAuthenticated: () => void }) {
  const { refreshVenue } = useVenue();
  const [venueName, setVenueName] = useState("");
  const [primaryColor, setPrimaryColor] = useState("#ff3b30");
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    if (!isHexColor(primaryColor)) {
      setError("Primary color must be a valid hex color (e.g. #ff3b30).");
      return;
    }
    setSubmitting(true);
    try {
      await api.auth.setup({ username: username.trim(), password });
      const trimmedVenue = venueName.trim();
      if (trimmedVenue) {
        await api.settings.update({
          name: trimmedVenue,
          slug: slugifyLabel(trimmedVenue, "openpit-venue"),
          primaryColor: primaryColor.trim(),
        });
        await refreshVenue();
      }
      onAuthenticated();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Setup failed");
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="op-grid-bg flex min-h-screen items-center justify-center p-6">
      <div className="op-panel w-full max-w-md overflow-hidden shadow-2xl">
        <div className="border-b border-[#273041] bg-[#0e1218] px-6 py-5">
          <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 items-center justify-center rounded-lg bg-[var(--op-primary)] text-white">
              <Flag className="h-5 w-5" />
            </div>
            <div>
              <h1 className="font-display text-2xl font-bold uppercase tracking-wide text-white">
                OpenPit Setup
              </h1>
              <p className="text-xs text-slate-400">
                First-run venue configuration &amp; admin account
              </p>
            </div>
          </div>
        </div>

        <form onSubmit={handleSubmit} className="space-y-4 p-6">
          <ErrorBanner message={error} />

          <div>
            <label htmlFor="setup-venue-name" className="mb-1.5 block text-xs font-semibold uppercase tracking-wider text-slate-300">
              Venue Name
            </label>
            <input
              id="setup-venue-name"
              type="text"
              value={venueName}
              onChange={(e) => setVenueName(e.target.value)}
              placeholder="Apex Sim Racing Lounge"
              className="op-input"
            />
          </div>

          <div>
            <label htmlFor="setup-accent" className="mb-1.5 block text-xs font-semibold uppercase tracking-wider text-slate-300">
              Primary Brand Accent
            </label>
            <div className="flex items-center gap-2">
              <input
                id="setup-accent"
                type="color"
                value={primaryColor}
                onChange={(e) => setPrimaryColor(e.target.value)}
                className="h-9 w-12 cursor-pointer rounded border border-[#273041] bg-[#0e1219] p-0.5"
              />
              <input
                type="text"
                value={primaryColor}
                onChange={(e) => setPrimaryColor(e.target.value)}
                className="op-input font-mono-num"
              />
            </div>
          </div>

          <div>
            <label htmlFor="setup-username" className="mb-1.5 block text-xs font-semibold uppercase tracking-wider text-slate-300">
              Admin Username
            </label>
            <input
              id="setup-username"
              type="text"
              required
              minLength={2}
              value={username}
              onChange={(e) => setUsername(e.target.value)}
              placeholder="director"
              className="op-input"
            />
          </div>

          <div>
            <label htmlFor="setup-password" className="mb-1.5 block text-xs font-semibold uppercase tracking-wider text-slate-300">
              Password
            </label>
            <input
              id="setup-password"
              type="password"
              required
              minLength={8}
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="Minimum 8 characters"
              className="op-input"
            />
          </div>

          <button
            type="submit"
            disabled={submitting}
            className="op-btn-primary flex w-full items-center justify-center gap-2 rounded-lg px-4 py-2.5 text-sm uppercase tracking-wider"
          >
            <ShieldCheck className="h-4 w-4" />
            {submitting ? "Initializing..." : "Initialize Venue"}
          </button>
        </form>
      </div>
    </div>
  );
}
