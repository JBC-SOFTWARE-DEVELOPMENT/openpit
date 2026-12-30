/**
 * Copyright (c) 2026 JBC Software Development LLC & OpenPit Contributors
 * SPDX-License-Identifier: MIT
 */
import { useCallback, useEffect, useState, type FormEvent } from "react";
import { SIM_IDS, type SimId } from "@openpit/protocol";
import { Copy, Globe, Radio, Server, Terminal } from "lucide-react";
import { api } from "../../lib/api.js";
import { useToast } from "../../lib/context.js";
import type { AdminRig, ExternalBundleResult, SessionRecord } from "../../lib/types.js";
import { EmptyState, ErrorBanner, LoadingState, Modal, Panel, SimBadge } from "../../components/ui.js";

export function GroupsPage() {
  const { notify } = useToast();
  const [groups, setGroups] = useState<SessionRecord[]>([]);
  const [rigs, setRigs] = useState<AdminRig[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  // Create form
  const [title, setTitle] = useState("");
  const [mode, setMode] = useState<"race_group" | "traffic">("race_group");
  const [sim, setSim] = useState<SimId>("ac");
  const [trackSlug, setTrackSlug] = useState("spa");
  const [carSlug, setCarSlug] = useState("ks_porsche_911_gt3_r_2016");
  const [durationMinutes, setDurationMinutes] = useState(30);
  const [serverMode, setServerMode] = useState<"external" | "local">("external");
  const [serverHost, setServerHost] = useState("127.0.0.1");
  const [selectedRigs, setSelectedRigs] = useState<string[]>([]);

  // Bundle viewer
  const [bundle, setBundle] = useState<ExternalBundleResult | null>(null);
  const [bundleTitle, setBundleTitle] = useState("");

  const loadData = useCallback(async () => {
    try {
      setError(null);
      const [gRes, rRes] = await Promise.all([api.groups.list(), api.rigs.list()]);
      setGroups(gRes.groups);
      setRigs(rRes.rigs);
      if (rRes.rigs.length > 0) {
        setSelectedRigs((prev) => (prev.length > 0 ? prev : rRes.rigs.slice(0, 2).map((r) => r.id)));
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load group lobbies");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  const handleCreate = async (e: FormEvent) => {
    e.preventDefault();
    if (selectedRigs.length === 0) {
      notify("Select at least one rig", "error");
      return;
    }
    try {
      const res = await api.groups.create({
        title: title.trim() || null,
        mode,
        sim,
        trackSlug: trackSlug.trim(),
        carSlug: carSlug.trim(),
        durationMinutes,
        rigIds: selectedRigs,
        serverMode,
        serverHost: serverHost.trim() || undefined,
      });
      notify("Group lobby created", "success");
      setTitle("");
      if (res.serverBundle) {
        setBundleTitle(res.session.title ?? res.session.trackSlug);
        setBundle(res.serverBundle);
      }
      await loadData();
    } catch (err) {
      notify(err instanceof Error ? err.message : "Failed to create group lobby", "error");
    }
  };

  const handleToggleRemote = async (group: SessionRecord) => {
    try {
      const nextEnabled = !group.isPublicRemoteJoin;
      await api.groups.remoteJoin(group.id, {
        enabled: nextEnabled,
        remoteSeats: nextEnabled ? 6 : 0,
      });
      notify(nextEnabled ? "Remote Join enabled" : "Remote Join disabled", "success");
      await loadData();
    } catch (err) {
      notify(err instanceof Error ? err.message : "Failed to update Remote Join", "error");
    }
  };

  const handleCopyUri = async (uri: string) => {
    try {
      await navigator.clipboard.writeText(uri);
      notify("Join URI copied to clipboard", "success");
    } catch {
      notify("Clipboard unavailable — copy manually", "error");
    }
  };

  const handleViewBundle = async (group: SessionRecord) => {
    try {
      const res = await api.groups.bundle(group.id);
      setBundleTitle(group.title ?? group.trackSlug);
      setBundle(res);
    } catch (err) {
      notify(err instanceof Error ? err.message : "Could not generate server bundle", "error");
    }
  };

  if (loading) return <LoadingState label="Loading group lobbies..." />;

  return (
    <div className="space-y-5">
      <div>
        <h1 className="font-display text-3xl font-bold uppercase tracking-wide text-white">
          Group Races &amp; Traffic Lobbies
        </h1>
        <p className="text-xs text-slate-400">
          Host synchronized multi-rig races, toggle Remote Join, and generate dedicated server config bundles
        </p>
      </div>

      <ErrorBanner message={error} />

      <div className="grid gap-5 xl:grid-cols-3">
        <Panel title="Create Group Lobby" className="xl:col-span-1">
          <form onSubmit={handleCreate} className="space-y-3">
            <div>
              <label className="mb-1 block text-xs font-semibold uppercase tracking-wider text-slate-300">
                Title
              </label>
              <input
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder="Friday Night GT3"
                className="op-input"
              />
            </div>
            <div className="grid grid-cols-2 gap-2">
              <div>
                <label className="mb-1 block text-xs font-semibold uppercase tracking-wider text-slate-300">
                  Mode
                </label>
                <select
                  value={mode}
                  onChange={(e) => setMode(e.target.value as "race_group" | "traffic")}
                  className="op-input"
                >
                  <option value="race_group">Group Race</option>
                  <option value="traffic">Traffic Lobby</option>
                </select>
              </div>
              <div>
                <label className="mb-1 block text-xs font-semibold uppercase tracking-wider text-slate-300">
                  Sim
                </label>
                <select value={sim} onChange={(e) => setSim(e.target.value as SimId)} className="op-input">
                  {SIM_IDS.map((id) => (
                    <option key={id} value={id}>
                      {id.toUpperCase()}
                    </option>
                  ))}
                </select>
              </div>
            </div>
            <div className="grid grid-cols-2 gap-2">
              <div>
                <label className="mb-1 block text-xs font-semibold uppercase tracking-wider text-slate-300">
                  Track
                </label>
                <input value={trackSlug} onChange={(e) => setTrackSlug(e.target.value)} className="op-input" />
              </div>
              <div>
                <label className="mb-1 block text-xs font-semibold uppercase tracking-wider text-slate-300">
                  Car
                </label>
                <input value={carSlug} onChange={(e) => setCarSlug(e.target.value)} className="op-input" />
              </div>
            </div>
            <div className="grid grid-cols-2 gap-2">
              <div>
                <label className="mb-1 block text-xs font-semibold uppercase tracking-wider text-slate-300">
                  Duration (min)
                </label>
                <input
                  type="number"
                  min={5}
                  max={240}
                  value={durationMinutes}
                  onChange={(e) => setDurationMinutes(Number(e.target.value))}
                  className="op-input font-mono-num"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-semibold uppercase tracking-wider text-slate-300">
                  Server Mode
                </label>
                <select
                  value={serverMode}
                  onChange={(e) => setServerMode(e.target.value as "external" | "local")}
                  className="op-input"
                >
                  <option value="external">External Bundle</option>
                  <option value="local">Local Server</option>
                </select>
              </div>
            </div>
            <div>
              <label className="mb-1 block text-xs font-semibold uppercase tracking-wider text-slate-300">
                Server Host / IP
              </label>
              <input value={serverHost} onChange={(e) => setServerHost(e.target.value)} className="op-input font-mono-num" />
            </div>
            <div>
              <div className="mb-1.5 text-xs font-semibold uppercase tracking-wider text-slate-300">
                Assign Rigs
              </div>
              <div className="flex flex-wrap gap-1.5">
                {rigs.map((rig) => {
                  const active = selectedRigs.includes(rig.id);
                  return (
                    <button
                      key={rig.id}
                      type="button"
                      onClick={() =>
                        setSelectedRigs((prev) =>
                          prev.includes(rig.id) ? prev.filter((id) => id !== rig.id) : [...prev, rig.id],
                        )
                      }
                      className={`rounded-md border px-2.5 py-1 text-xs ${
                        active
                          ? "border-[var(--op-primary)] bg-[var(--op-primary)]/15 text-white"
                          : "border-[#273041] bg-[#0e1219] text-slate-400"
                      }`}
                    >
                      {rig.name}
                    </button>
                  );
                })}
              </div>
            </div>
            <button
              type="submit"
              className="op-btn-primary inline-flex w-full items-center justify-center gap-1.5 rounded-lg px-4 py-2.5 text-xs uppercase tracking-wider"
            >
              <Radio className="h-3.5 w-3.5" /> Host Group Lobby
            </button>
          </form>
        </Panel>

        <div className="space-y-3 xl:col-span-2">
          {groups.length === 0 ? (
            <EmptyState
              title="No group lobbies yet"
              description="Host a multiplayer race or traffic session on the left to generate join URIs and dedicated server configs."
            />
          ) : (
            groups.map((group) => (
              <div key={group.id} className="op-panel p-4 space-y-3">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div>
                    <div className="flex items-center gap-2">
                      <h3 className="font-display text-xl font-bold uppercase text-white">
                        {group.title ?? `${group.mode.toUpperCase()} — ${group.trackSlug}`}
                      </h3>
                      <SimBadge sim={group.sim} />
                    </div>
                    <p className="mt-0.5 font-mono-num text-xs text-slate-400">
                      {group.trackSlug} · {group.carSlug} · {group.durationMinutes}m · {group.status}
                    </p>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      onClick={() => void handleToggleRemote(group)}
                      className={`inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-semibold ${
                        group.isPublicRemoteJoin
                          ? "border-emerald-500/40 bg-emerald-500/15 text-emerald-300"
                          : "border-[#273041] bg-[#1b212c] text-slate-300"
                      }`}
                    >
                      <Globe className="h-3.5 w-3.5" />
                      Remote Join: {group.isPublicRemoteJoin ? "ON" : "OFF"}
                    </button>
                    <button
                      type="button"
                      onClick={() => void handleViewBundle(group)}
                      className="op-btn-secondary inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs"
                    >
                      <Server className="h-3.5 w-3.5" /> Config Bundle
                    </button>
                  </div>
                </div>

                {group.joinUri && (
                  <div className="flex items-center justify-between gap-2 rounded-lg border border-[#273041] bg-[#0c0f15] px-3 py-2">
                    <code className="truncate font-mono-num text-xs text-sky-300">{group.joinUri}</code>
                    <button
                      type="button"
                      onClick={() => void handleCopyUri(group.joinUri!)}
                      className="op-btn-secondary inline-flex shrink-0 items-center gap-1 rounded px-2.5 py-1 text-[11px]"
                    >
                      <Copy className="h-3 w-3" /> Copy CM URI
                    </button>
                  </div>
                )}
              </div>
            ))
          )}
        </div>
      </div>

      <Modal
        open={bundle !== null}
        title={`Server Config Bundle — ${bundleTitle}`}
        onClose={() => setBundle(null)}
      >
        {bundle && (
          <div className="space-y-3">
            {bundle.joinUri && (
              <div className="flex items-center gap-2 rounded-lg border border-[#273041] bg-[#0c0f15] p-3 text-xs">
                <Terminal className="h-4 w-4 text-sky-400" />
                <code className="flex-1 truncate font-mono-num text-sky-300">{bundle.joinUri}</code>
                <button
                  type="button"
                  onClick={() => void handleCopyUri(bundle.joinUri!)}
                  className="op-btn-secondary rounded px-2 py-1 text-[11px]"
                >
                  Copy
                </button>
              </div>
            )}
            <div className="rounded-lg border border-[#273041] bg-[#0c0f15] px-3 py-2 font-mono-num text-[11px] text-slate-400">
              {bundle.sim.toUpperCase()} · {bundle.serverHost} · UDP {bundle.udpPort} / TCP {bundle.tcpPort} / HTTP {bundle.httpPort}
            </div>
            {bundle.files.length > 0 ? (
              <div className="space-y-2.5">
                {bundle.files.map((file) => (
                  <div key={file.path} className="overflow-hidden rounded-lg border border-[#273041] bg-[#0a0c10]">
                    <div className="flex items-center justify-between border-b border-[#273041] bg-[#0e1218] px-3 py-1.5 font-mono-num text-[11px] text-slate-200">
                      <span>{file.path}</span>
                      <span className="text-slate-500">{file.contentType}</span>
                    </div>
                    <pre className="max-h-48 overflow-auto p-3 font-mono-num text-[11px] text-slate-300">
                      {file.content}
                    </pre>
                  </div>
                ))}
              </div>
            ) : (
              <pre className="max-h-96 overflow-auto rounded-lg border border-[#273041] bg-[#0a0c10] p-3 font-mono-num text-[11px] text-slate-300">
                {JSON.stringify(bundle, null, 2)}
              </pre>
            )}
          </div>
        )}
      </Modal>
    </div>
  );
}
