/**
 * Copyright (c) 2026 JBC Software Development LLC & OpenPit Contributors
 * SPDX-License-Identifier: MIT
 */
import type { ReactNode } from "react";
import { AlertTriangle, CheckCircle2, ShieldAlert, X } from "lucide-react";
import type { RigStatus, SimId } from "@openpit/protocol";

const STATUS_STYLES: Record<
  RigStatus,
  { label: string; badge: string; dot: string; pulse?: boolean }
> = {
  running: {
    label: "RUNNING",
    badge: "border-emerald-500/40 bg-emerald-500/15 text-emerald-300",
    dot: "bg-emerald-400",
    pulse: true,
  },
  waiting_start: {
    label: "WAITING START",
    badge: "border-amber-500/40 bg-amber-500/15 text-amber-300",
    dot: "bg-amber-400",
    pulse: true,
  },
  demo: {
    label: "DEMO",
    badge: "border-sky-500/40 bg-sky-500/15 text-sky-300",
    dot: "bg-sky-400",
    pulse: true,
  },
  paused: {
    label: "PAUSED",
    badge: "border-orange-500/40 bg-orange-500/15 text-orange-300",
    dot: "bg-orange-400",
  },
  ending: {
    label: "ENDING",
    badge: "border-rose-500/40 bg-rose-500/15 text-rose-300",
    dot: "bg-rose-400",
  },
  idle: {
    label: "IDLE",
    badge: "border-slate-500/40 bg-slate-500/15 text-slate-300",
    dot: "bg-slate-400",
  },
  offline: {
    label: "OFFLINE",
    badge: "border-zinc-700 bg-zinc-800/70 text-zinc-400",
    dot: "bg-zinc-500",
  },
};

export function StatusBadge({ status }: { status: RigStatus }) {
  const cfg = STATUS_STYLES[status] ?? STATUS_STYLES.offline;
  return (
    <span
      className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 font-mono-num text-[11px] font-semibold tracking-wider ${cfg.badge}`}
    >
      <span className={`h-1.5 w-1.5 rounded-full ${cfg.dot} ${cfg.pulse ? "animate-op-pulse" : ""}`} />
      {cfg.label}
    </span>
  );
}

export function CheckBadge({ status }: { status?: "ready" | "ready_with_warnings" | "not_ready" | null }) {
  if (!status) {
    return (
      <span className="inline-flex items-center gap-1 rounded border border-[#273041] bg-[#1b212c] px-2 py-0.5 text-[11px] text-slate-400">
        Unchecked
      </span>
    );
  }
  if (status === "ready") {
    return (
      <span className="inline-flex items-center gap-1 rounded border border-emerald-500/30 bg-emerald-500/10 px-2 py-0.5 text-[11px] font-medium text-emerald-300">
        <CheckCircle2 className="h-3 w-3" /> Check OK
      </span>
    );
  }
  if (status === "ready_with_warnings") {
    return (
      <span className="inline-flex items-center gap-1 rounded border border-amber-500/30 bg-amber-500/10 px-2 py-0.5 text-[11px] font-medium text-amber-300">
        <AlertTriangle className="h-3 w-3" /> Warnings
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-1 rounded border border-red-500/30 bg-red-500/10 px-2 py-0.5 text-[11px] font-medium text-red-300">
      <ShieldAlert className="h-3 w-3" /> Not Ready
    </span>
  );
}

export function WaiverBadge({ signedAt }: { signedAt?: string | null }) {
  if (signedAt) {
    return (
      <span className="inline-flex items-center gap-1 rounded-full border border-emerald-500/35 bg-emerald-500/15 px-2 py-0.5 text-[11px] font-medium text-emerald-300">
        <CheckCircle2 className="h-3 w-3" /> Waiver Signed
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-1 rounded-full border border-amber-500/35 bg-amber-500/15 px-2 py-0.5 text-[11px] font-medium text-amber-300">
      <AlertTriangle className="h-3 w-3" /> No Waiver
    </span>
  );
}

const SIM_LABELS: Record<SimId, string> = {
  ac: "AC",
  acc: "ACC",
  iracing: "iRacing",
  ams2: "AMS2",
  rf2: "rF2",
  lmu: "LMU",
  "ac-evo": "AC EVO",
};

export function SimBadge({ sim }: { sim: SimId | null | undefined }) {
  if (!sim) return null;
  return (
    <span className="inline-flex items-center rounded border border-[#2f3b52] bg-[#161c27] px-2 py-0.5 font-mono-num text-[11px] font-semibold uppercase tracking-wide text-slate-200">
      {SIM_LABELS[sim] ?? sim}
    </span>
  );
}

export function Panel({
  title,
  subtitle,
  actions,
  children,
  className = "",
}: {
  title?: string;
  subtitle?: string;
  actions?: ReactNode;
  children: ReactNode;
  className?: string;
}) {
  return (
    <section className={`op-panel ${className}`}>
      {(title || actions) && (
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#273041] px-4 py-3">
          <div>
            {title && (
              <h2 className="font-display text-lg font-semibold uppercase tracking-wide text-white">
                {title}
              </h2>
            )}
            {subtitle && <p className="text-xs text-slate-400">{subtitle}</p>}
          </div>
          {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
        </div>
      )}
      <div className="p-4">{children}</div>
    </section>
  );
}

export function MetricTile({
  label,
  value,
  sub,
  accent,
}: {
  label: string;
  value: string | number;
  sub?: string;
  accent?: "primary" | "emerald" | "amber" | "sky";
}) {
  const color =
    accent === "primary"
      ? "text-[var(--op-primary)]"
      : accent === "emerald"
        ? "text-emerald-400"
        : accent === "amber"
          ? "text-amber-300"
          : accent === "sky"
            ? "text-sky-400"
            : "text-white";
  return (
    <div className="op-panel px-4 py-3">
      <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
        {label}
      </div>
      <div className={`mt-1 font-display text-3xl font-bold leading-none tabular-nums ${color}`}>
        {value}
      </div>
      {sub && <div className="mt-1 text-xs text-slate-500">{sub}</div>}
    </div>
  );
}

export function Modal({
  open,
  title,
  onClose,
  children,
}: {
  open: boolean;
  title: string;
  onClose: () => void;
  children: ReactNode;
}) {
  if (!open) return null;
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-xs">
      <div className="op-panel w-full max-w-lg shadow-2xl">
        <div className="flex items-center justify-between border-b border-[#273041] px-4 py-3">
          <h3 className="font-display text-xl font-semibold uppercase tracking-wide text-white">
            {title}
          </h3>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close modal"
            className="rounded-lg p-1.5 text-slate-400 hover:bg-[#1b212c] hover:text-white"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
        <div className="max-h-[80vh] overflow-y-auto p-4">{children}</div>
      </div>
    </div>
  );
}

export function ErrorBanner({ message }: { message: string | null }) {
  if (!message) return null;
  return (
    <div
      role="alert"
      className="flex items-center gap-2 rounded-lg border border-red-500/40 bg-red-500/10 px-3.5 py-2.5 text-sm text-red-200"
    >
      <AlertTriangle className="h-4 w-4 shrink-0 text-red-400" />
      <span>{message}</span>
    </div>
  );
}

export function EmptyState({
  title,
  description,
  action,
}: {
  title: string;
  description?: string;
  action?: ReactNode;
}) {
  return (
    <div className="flex flex-col items-center justify-center rounded-xl border border-dashed border-[#273041] bg-[#0e1218] px-6 py-10 text-center">
      <p className="font-display text-lg font-semibold uppercase tracking-wide text-slate-200">
        {title}
      </p>
      {description && <p className="mt-1 max-w-md text-sm text-slate-400">{description}</p>}
      {action && <div className="mt-4">{action}</div>}
    </div>
  );
}

export function LoadingState({ label = "Loading live data..." }: { label?: string }) {
  return (
    <div className="flex items-center justify-center gap-2.5 py-12 text-sm text-slate-400">
      <span className="h-2 w-2 rounded-full bg-[var(--op-primary)] animate-op-pulse" />
      <span>{label}</span>
    </div>
  );
}
