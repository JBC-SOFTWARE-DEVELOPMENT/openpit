/**
 * Copyright (c) 2026 JBC Software Development LLC & OpenPit Contributors
 * SPDX-License-Identifier: MIT
 */
import { useState, type FormEvent } from "react";
import { Lock, Gauge } from "lucide-react";
import { api } from "../../lib/api.js";
import { useVenue } from "../../lib/context.js";
import { safeAssetUrl } from "../../lib/validation.js";
import { ErrorBanner } from "../../components/ui.js";

export function LoginPage({ onAuthenticated }: { onAuthenticated: () => void }) {
  const { venue } = useVenue();
  const safeLogoUrl = safeAssetUrl(venue.logoUrl);
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    setSubmitting(true);
    try {
      await api.auth.login({ username: username.trim(), password });
      onAuthenticated();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Invalid credentials");
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="op-grid-bg flex min-h-screen items-center justify-center p-6">
      <div className="op-panel w-full max-w-sm overflow-hidden shadow-2xl">
        <div className="border-b border-[#273041] bg-[#0e1218] px-6 py-5">
          <div className="flex items-center gap-3">
            {safeLogoUrl ? (
              <img src={safeLogoUrl} alt={venue.name} className="h-10 w-10 rounded-lg object-cover" />
            ) : (
              <div className="flex h-10 w-10 items-center justify-center rounded-lg bg-[var(--op-primary)] text-white">
                <Gauge className="h-5 w-5" />
              </div>
            )}
            <div>
              <h1 className="font-display text-2xl font-bold uppercase tracking-wide text-white">
                {venue.name}
              </h1>
              <p className="text-xs text-slate-400">OpenPit Control Room Sign In</p>
            </div>
          </div>
        </div>

        <form onSubmit={handleSubmit} className="space-y-4 p-6">
          <ErrorBanner message={error} />

          <div>
            <label htmlFor="login-username" className="mb-1.5 block text-xs font-semibold uppercase tracking-wider text-slate-300">
              Username
            </label>
            <input
              id="login-username"
              type="text"
              required
              autoComplete="username"
              value={username}
              onChange={(e) => setUsername(e.target.value)}
              className="op-input"
              placeholder="admin"
            />
          </div>

          <div>
            <label htmlFor="login-password" className="mb-1.5 block text-xs font-semibold uppercase tracking-wider text-slate-300">
              Password
            </label>
            <input
              id="login-password"
              type="password"
              required
              autoComplete="current-password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              className="op-input"
              placeholder="••••••••"
            />
          </div>

          <button
            type="submit"
            disabled={submitting}
            className="op-btn-primary flex w-full items-center justify-center gap-2 rounded-lg px-4 py-2.5 text-sm uppercase tracking-wider"
          >
            <Lock className="h-4 w-4" />
            {submitting ? "Signing In..." : "Sign In"}
          </button>
        </form>
      </div>
    </div>
  );
}
