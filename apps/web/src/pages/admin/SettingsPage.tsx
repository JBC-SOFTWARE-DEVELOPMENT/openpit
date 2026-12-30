/**
 * Copyright (c) 2026 JBC Software Development LLC & OpenPit Contributors
 * SPDX-License-Identifier: MIT
 */
import { useCallback, useEffect, useState, type FormEvent } from "react";
import type { RigLauncherPolicy } from "@openpit/protocol";
import {
  Bot,
  Database,
  Globe,
  KeyRound,
  RefreshCw,
  Send,
  Tablet,
  Trash2,
  Webhook,
} from "lucide-react";
import { api } from "../../lib/api.js";
import { useToast, useVenue } from "../../lib/context.js";
import { formatDateTime } from "../../lib/format.js";
import { isHexColor, safeAssetUrl } from "../../lib/validation.js";
import type {
  AiAuditLogItem,
  ApiKeyItem,
  DevicePairing,
  DiscordItem,
  FederationPeer,
  VenueSettings,
  WebhookItem,
} from "../../lib/types.js";
import { ErrorBanner, LoadingState, Panel } from "../../components/ui.js";

export function SettingsPage() {
  const { notify } = useToast();
  const { refreshVenue } = useVenue();

  const [settings, setSettings] = useState<VenueSettings | null>(null);
  const [pairings, setPairings] = useState<DevicePairing[]>([]);
  const [apiKeys, setApiKeys] = useState<ApiKeyItem[]>([]);
  const [webhooks, setWebhooks] = useState<WebhookItem[]>([]);
  const [discord, setDiscord] = useState<DiscordItem[]>([]);
  const [peers, setPeers] = useState<FederationPeer[]>([]);
  const [auditLogs, setAuditLogs] = useState<AiAuditLogItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  // Pairing generator
  const [pairLabel, setPairLabel] = useState("Front Desk Kiosk");
  const [pairKind, setPairKind] = useState<"kiosk" | "tv">("kiosk");
  const [generatedCode, setGeneratedCode] = useState<string | null>(null);

  // API key form
  const [keyLabel, setKeyLabel] = useState("");
  const [keyScope, setKeyScope] = useState<"read" | "write" | "mcp">("read");
  const [createdKey, setCreatedKey] = useState<string | null>(null);

  // Webhook & Discord
  const [whLabel, setWhLabel] = useState("");
  const [whUrl, setWhUrl] = useState("");
  const [dcLabel, setDcLabel] = useState("");
  const [dcUrl, setDcUrl] = useState("");

  // Federation peer
  const [peerName, setPeerName] = useState("");
  const [peerUrl, setPeerUrl] = useState("");
  const [peerSlug, setPeerSlug] = useState("");
  const [peerSecret, setPeerSecret] = useState("");

  const runAction = useCallback(
    async (fn: () => Promise<unknown>, successMsg?: string) => {
      try {
        await fn();
        if (successMsg) notify(successMsg, "success");
      } catch (err) {
        notify(err instanceof Error ? err.message : "Action failed", "error");
      }
    },
    [notify],
  );

  const loadAll = useCallback(async () => {
    try {
      setError(null);
      const [sRes, pRes, kRes, wRes, dRes, fRes, aRes] = await Promise.all([
        api.settings.get(),
        api.pairings.list(),
        api.apiKeys.list(),
        api.webhooks.list(),
        api.discord.list(),
        api.federation.peers(),
        api.ai.auditLogs(50),
      ]);
      setSettings(sRes.settings);
      setPairings(pRes.pairings);
      setApiKeys(kRes.apiKeys);
      setWebhooks(wRes.webhooks);
      setDiscord(dRes.integrations);
      setPeers(fRes.peers);
      setAuditLogs(aRes.logs);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load settings");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  const handleSaveSettings = async (e: FormEvent) => {
    e.preventDefault();
    if (!settings) return;
    if (settings.primaryColor && !isHexColor(settings.primaryColor)) {
      notify("Primary color must be a valid hex value (e.g. #ff3b30).", "error");
      return;
    }
    if (settings.accentColor && !isHexColor(settings.accentColor)) {
      notify("Accent color must be a valid hex value (e.g. #00e5a0).", "error");
      return;
    }
    const checkedLogo = settings.logoUrl ? safeAssetUrl(settings.logoUrl) : null;
    if (settings.logoUrl && !checkedLogo) {
      notify("Logo URL must be http://, https://, or a relative /path.", "error");
      return;
    }
    const checkedVideo = settings.idleVideoUrl ? safeAssetUrl(settings.idleVideoUrl) : null;
    if (settings.idleVideoUrl && !checkedVideo) {
      notify("Idle video URL must be http://, https://, or a relative /path.", "error");
      return;
    }

    try {
      await api.settings.update({
        name: settings.name,
        slug: settings.slug,
        logoUrl: checkedLogo,
        primaryColor: settings.primaryColor?.trim() || null,
        accentColor: settings.accentColor?.trim() || null,
        idleHeadline: settings.idleHeadline,
        idlePrompt: settings.idlePrompt,
        idleVideoUrl: checkedVideo,
        rigLauncherPolicy: settings.rigLauncherPolicy,
        mcpApprovalMode: settings.mcpApprovalMode,
      });
      await refreshVenue();
      notify("Venue settings saved", "success");
    } catch (err) {
      notify(err instanceof Error ? err.message : "Failed to save settings", "error");
    }
  };

  if (loading || !settings) return <LoadingState label="Loading settings..." />;

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="font-display text-3xl font-bold uppercase tracking-wide text-white">
            Venue Settings &amp; Integrations
          </h1>
          <p className="text-xs text-slate-400">
            Branding, launcher policy, kiosk pairing, API keys, webhooks, OpenLaps Hub federation, backup, and AI audit log
          </p>
        </div>
        <button
          type="button"
          onClick={() => void runAction(() => api.settings.downloadBackup())}
          className="op-btn-secondary inline-flex items-center gap-1.5 rounded-lg px-4 py-2 text-xs uppercase tracking-wider"
        >
          <Database className="h-3.5 w-3.5 text-[var(--op-accent)]" /> Download SQLite Backup
        </button>
      </div>

      <ErrorBanner message={error} />

      {/* Branding & Policies */}
      <Panel title="Branding, Idle Screen &amp; Policies">
        <form onSubmit={handleSaveSettings} className="grid gap-4 md:grid-cols-3">
          <div>
            <label className="mb-1 block text-xs font-semibold uppercase text-slate-300">Venue Name</label>
            <input
              value={settings.name}
              onChange={(e) => setSettings({ ...settings, name: e.target.value })}
              className="op-input"
            />
          </div>
          <div>
            <label className="mb-1 block text-xs font-semibold uppercase text-slate-300">Slug</label>
            <input
              value={settings.slug}
              onChange={(e) => setSettings({ ...settings, slug: e.target.value })}
              className="op-input font-mono-num"
            />
          </div>
          <div>
            <label className="mb-1 block text-xs font-semibold uppercase text-slate-300">Logo URL</label>
            <input
              value={settings.logoUrl ?? ""}
              onChange={(e) => setSettings({ ...settings, logoUrl: e.target.value || null })}
              placeholder="https://..."
              className="op-input"
            />
          </div>
          <div>
            <label className="mb-1 block text-xs font-semibold uppercase text-slate-300">Primary Accent</label>
            <div className="flex gap-2">
              <input
                type="color"
                value={settings.primaryColor ?? "#ff3b30"}
                onChange={(e) => setSettings({ ...settings, primaryColor: e.target.value })}
                className="h-9 w-12 rounded border border-[#273041] bg-[#0e1219] p-0.5"
              />
              <input
                value={settings.primaryColor ?? "#ff3b30"}
                onChange={(e) => setSettings({ ...settings, primaryColor: e.target.value })}
                className="op-input font-mono-num"
              />
            </div>
          </div>
          <div>
            <label className="mb-1 block text-xs font-semibold uppercase text-slate-300">Rig Launcher Policy</label>
            <select
              value={settings.rigLauncherPolicy}
              onChange={(e) =>
                setSettings({ ...settings, rigLauncherPolicy: e.target.value as RigLauncherPolicy })
              }
              className="op-input"
            >
              <option value="locked_to_staff">Locked to Staff</option>
              <option value="walkup_presets">Walk-up Presets</option>
              <option value="full_self_service">Full Self-Service</option>
            </select>
          </div>
          <div>
            <label className="mb-1 block text-xs font-semibold uppercase text-slate-300">MCP Approval Mode</label>
            <select
              value={settings.mcpApprovalMode}
              onChange={(e) =>
                setSettings({
                  ...settings,
                  mcpApprovalMode: e.target.value as "out_of_band" | "in_band",
                })
              }
              className="op-input"
            >
              <option value="out_of_band">Out-of-Band (Staff Click)</option>
              <option value="in_band">In-Band Token Confirmation</option>
            </select>
          </div>
          <div>
            <label className="mb-1 block text-xs font-semibold uppercase text-slate-300">Idle Headline</label>
            <input
              value={settings.idleHeadline ?? ""}
              onChange={(e) => setSettings({ ...settings, idleHeadline: e.target.value || null })}
              placeholder="READY TO RACE?"
              className="op-input"
            />
          </div>
          <div>
            <label className="mb-1 block text-xs font-semibold uppercase text-slate-300">Idle Prompt</label>
            <input
              value={settings.idlePrompt ?? ""}
              onChange={(e) => setSettings({ ...settings, idlePrompt: e.target.value || null })}
              placeholder="Check in at front desk or scan QR"
              className="op-input"
            />
          </div>
          <div>
            <label className="mb-1 block text-xs font-semibold uppercase text-slate-300">Idle Video URL</label>
            <input
              value={settings.idleVideoUrl ?? ""}
              onChange={(e) => setSettings({ ...settings, idleVideoUrl: e.target.value || null })}
              placeholder="Optional looping MP4 URL"
              className="op-input"
            />
          </div>
          <div className="md:col-span-3 flex justify-end">
            <button type="submit" className="op-btn-primary rounded-lg px-5 py-2 text-xs uppercase tracking-wider">
              Save Venue Settings
            </button>
          </div>
        </form>
      </Panel>

      <div className="grid gap-5 xl:grid-cols-2">
        {/* Kiosk / TV Pairing */}
        <Panel title="Kiosk &amp; TV 6-Digit Pairing">
          <div className="mb-3 flex flex-wrap gap-2">
            <input value={pairLabel} onChange={(e) => setPairLabel(e.target.value)} className="op-input flex-1" placeholder="Device label" />
            <select value={pairKind} onChange={(e) => setPairKind(e.target.value as "kiosk" | "tv")} className="op-input w-28">
              <option value="kiosk">Kiosk</option>
              <option value="tv">TV</option>
            </select>
            <button
              type="button"
              onClick={() =>
                void runAction(async () => {
                  const res = await api.pairings.create({
                    kind: pairKind,
                    label: pairLabel.trim() || "Device",
                  });
                  setGeneratedCode(res.pairingCode);
                  notify(`Generated pairing code ${res.pairingCode}`, "success");
                  await loadAll();
                })
              }
              className="op-btn-primary inline-flex items-center gap-1.5 rounded-lg px-3.5 text-xs uppercase"
            >
              <Tablet className="h-3.5 w-3.5" /> Generate Code
            </button>
          </div>

          {generatedCode && (
            <div className="mb-3 rounded-lg border border-emerald-500/40 bg-emerald-500/10 p-3 text-center">
              <div className="text-[11px] uppercase tracking-widest text-emerald-300">Active 6-Digit Code</div>
              <div className="mt-1 font-mono-num text-3xl font-bold tracking-[0.25em] text-white">
                {generatedCode}
              </div>
            </div>
          )}

          <div className="space-y-1.5">
            {pairings.map((p) => (
              <div key={p.id} className="flex items-center justify-between rounded-lg border border-[#273041] bg-[#0e1218] px-3 py-2 text-xs">
                <div>
                  <span className="font-semibold text-white">{p.label}</span>
                  <span className="ml-2 uppercase text-slate-500">{p.kind}</span>
                  <span className="ml-2 text-slate-400">
                    {p.revoked ? "Revoked" : p.paired ? "Paired" : "Pending"}
                  </span>
                </div>
                {!p.revoked && (
                  <button
                    type="button"
                    onClick={() =>
                      void runAction(async () => {
                        await api.pairings.revoke(p.id);
                        await loadAll();
                      }, "Pairing revoked")
                    }
                    className="text-red-400 hover:text-red-300"
                  >
                    Revoke
                  </button>
                )}
              </div>
            ))}
          </div>
        </Panel>

        {/* API Keys */}
        <Panel title="API Keys">
          <div className="mb-3 flex flex-wrap gap-2">
            <input value={keyLabel} onChange={(e) => setKeyLabel(e.target.value)} placeholder="Key label (e.g. Claude MCP)" className="op-input flex-1" />
            <select value={keyScope} onChange={(e) => setKeyScope(e.target.value as "read" | "write" | "mcp")} className="op-input w-28">
              <option value="read">read</option>
              <option value="write">write</option>
              <option value="mcp">mcp</option>
            </select>
            <button
              type="button"
              disabled={!keyLabel.trim()}
              onClick={() =>
                void runAction(async () => {
                  const res = await api.apiKeys.create({ label: keyLabel.trim(), scope: keyScope });
                  setCreatedKey(res.key);
                  setKeyLabel("");
                  await loadAll();
                }, "API key created")
              }
              className="op-btn-primary inline-flex items-center gap-1.5 rounded-lg px-3.5 text-xs uppercase"
            >
              <KeyRound className="h-3.5 w-3.5" /> Create
            </button>
          </div>

          {createdKey && (
            <div className="mb-3 rounded-lg border border-amber-500/40 bg-amber-500/10 p-3">
              <div className="text-[11px] uppercase tracking-wider text-amber-300">Copy key now (shown once)</div>
              <code className="mt-1 block break-all font-mono-num text-xs text-white">{createdKey}</code>
            </div>
          )}

          <div className="space-y-1.5">
            {apiKeys.map((k) => (
              <div key={k.id} className="flex items-center justify-between rounded-lg border border-[#273041] bg-[#0e1218] px-3 py-2 text-xs">
                <div>
                  <span className="font-semibold text-white">{k.label}</span>
                  <span className="ml-2 font-mono-num text-slate-400">{k.keyPrefix}…</span>
                  <span className="ml-2 rounded bg-[#1b212c] px-1.5 py-0.5 uppercase text-slate-300">{k.scope}</span>
                </div>
                {!k.revoked ? (
                  <button
                    type="button"
                    onClick={() =>
                      void runAction(async () => {
                        await api.apiKeys.revoke(k.id);
                        await loadAll();
                      }, "API key revoked")
                    }
                    className="text-red-400 hover:text-red-300"
                  >
                    Revoke
                  </button>
                ) : (
                  <span className="text-slate-500">Revoked</span>
                )}
              </div>
            ))}
          </div>
        </Panel>
      </div>

      {/* Webhooks & Discord */}
      <div className="grid gap-5 xl:grid-cols-2">
        <Panel title="Outbound Webhooks">
          <div className="mb-3 grid gap-2 sm:grid-cols-3">
            <input value={whLabel} onChange={(e) => setWhLabel(e.target.value)} placeholder="Label" className="op-input" />
            <input value={whUrl} onChange={(e) => setWhUrl(e.target.value)} placeholder="https://example.com/hook" className="op-input" />
            <button
              type="button"
              disabled={!whLabel.trim() || !whUrl.trim()}
              onClick={() =>
                void runAction(async () => {
                  await api.webhooks.create({ label: whLabel.trim(), url: whUrl.trim() });
                  setWhLabel("");
                  setWhUrl("");
                  await loadAll();
                }, "Webhook added")
              }
              className="op-btn-secondary inline-flex items-center justify-center gap-1 rounded-lg text-xs uppercase"
            >
              <Webhook className="h-3.5 w-3.5" /> Add Webhook
            </button>
          </div>
          <div className="space-y-1.5">
            {webhooks.map((w) => (
              <div key={w.id} className="flex items-center justify-between gap-2 rounded-lg border border-[#273041] bg-[#0e1218] px-3 py-2 text-xs">
                <div className="min-w-0">
                  <div className="font-semibold text-white">{w.label}</div>
                  <div className="truncate font-mono-num text-slate-400">{w.url}</div>
                </div>
                <div className="flex shrink-0 gap-2">
                  <button
                    type="button"
                    onClick={() => void runAction(() => api.webhooks.test(w.id), "Test webhook sent")}
                    className="text-sky-300 hover:underline inline-flex items-center gap-1"
                  >
                    <Send className="h-3 w-3" /> Test
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      void runAction(async () => {
                        await api.webhooks.delete(w.id);
                        await loadAll();
                      }, "Webhook deleted")
                    }
                    className="text-red-400"
                    aria-label={`Delete ${w.label}`}
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </div>
              </div>
            ))}
          </div>
        </Panel>

        <Panel title="Discord Notifications">
          <div className="mb-3 grid gap-2 sm:grid-cols-3">
            <input value={dcLabel} onChange={(e) => setDcLabel(e.target.value)} placeholder="Channel label" className="op-input" />
            <input value={dcUrl} onChange={(e) => setDcUrl(e.target.value)} placeholder="https://discord.com/api/webhooks/..." className="op-input" />
            <button
              type="button"
              disabled={!dcLabel.trim() || !dcUrl.trim()}
              onClick={() =>
                void runAction(async () => {
                  await api.discord.create({ label: dcLabel.trim(), webhookUrl: dcUrl.trim() });
                  setDcLabel("");
                  setDcUrl("");
                  await loadAll();
                }, "Discord integration added")
              }
              className="op-btn-secondary inline-flex items-center justify-center gap-1 rounded-lg text-xs uppercase"
            >
              Add Discord
            </button>
          </div>
          <div className="space-y-1.5">
            {discord.map((d) => (
              <div key={d.id} className="flex items-center justify-between gap-2 rounded-lg border border-[#273041] bg-[#0e1218] px-3 py-2 text-xs">
                <div className="min-w-0">
                  <div className="font-semibold text-white">{d.label}</div>
                  <div className="truncate font-mono-num text-slate-400">{d.webhookUrlMasked}</div>
                </div>
                <div className="flex shrink-0 gap-2">
                  <button
                    type="button"
                    onClick={() => void runAction(() => api.discord.test(d.id), "Test Discord ping sent")}
                    className="text-sky-300 hover:underline inline-flex items-center gap-1"
                  >
                    <Send className="h-3 w-3" /> Test
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      void runAction(async () => {
                        await api.discord.delete(d.id);
                        await loadAll();
                      }, "Discord integration deleted")
                    }
                    className="text-red-400"
                    aria-label={`Delete ${d.label}`}
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </div>
              </div>
            ))}
          </div>
        </Panel>
      </div>

      {/* Federation Peers */}
      <Panel
        title="OpenLaps Hub Federation"
        subtitle="Sync verified venue laps out and pull global benchmarks back in (zero PII)"
        actions={
          <button
            type="button"
            onClick={() =>
              void runAction(async () => {
                const res = await api.federation.sync();
                notify(`Synced: ${res.delivered} delivered, ${res.failed} failed`, "info");
                await loadAll();
              })
            }
            className="op-btn-secondary inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs"
          >
            <RefreshCw className="h-3.5 w-3.5" /> Sync All
          </button>
        }
      >
        <div className="mb-4 grid gap-2 md:grid-cols-5">
          <input value={peerName} onChange={(e) => setPeerName(e.target.value)} placeholder="Hub name" className="op-input" />
          <input value={peerUrl} onChange={(e) => setPeerUrl(e.target.value)} placeholder="https://hub.example.com" className="op-input" />
          <input value={peerSlug} onChange={(e) => setPeerSlug(e.target.value)} placeholder="venue-slug" className="op-input font-mono-num" />
          <input value={peerSecret} onChange={(e) => setPeerSecret(e.target.value)} placeholder="Shared secret" type="password" className="op-input" />
          <button
            type="button"
            disabled={!peerName.trim() || !peerUrl.trim() || !peerSlug.trim() || !peerSecret.trim()}
            onClick={() =>
              void runAction(async () => {
                await api.federation.createPeer({
                  hubName: peerName.trim(),
                  hubUrl: peerUrl.trim(),
                  venueSlug: peerSlug.trim(),
                  sharedSecret: peerSecret,
                });
                setPeerName("");
                setPeerUrl("");
                setPeerSlug("");
                setPeerSecret("");
                await loadAll();
              }, "Federation peer added")
            }
            className="op-btn-primary inline-flex items-center justify-center gap-1 rounded-lg text-xs uppercase"
          >
            <Globe className="h-3.5 w-3.5" /> Add Peer
          </button>
        </div>

        <div className="space-y-2">
          {peers.map((peer) => (
            <div key={peer.id} className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-[#273041] bg-[#0e1218] px-3 py-2.5 text-xs">
              <div>
                <div className="font-semibold text-white">{peer.hubName} ({peer.venueSlug})</div>
                <div className="font-mono-num text-slate-400">{peer.hubUrl}</div>
              </div>
              <div className="flex gap-2">
                <button
                  type="button"
                  onClick={() =>
                    void runAction(async () => {
                      const res = await api.federation.sync(peer.id);
                      notify(`Sync: ${res.delivered}/${res.attempted} delivered`, "success");
                      await loadAll();
                    })
                  }
                  className="op-btn-secondary rounded px-2.5 py-1"
                >
                  Sync
                </button>
                <button
                  type="button"
                  onClick={() =>
                    void runAction(
                      () => api.federation.pull(peer.id),
                      `Pulled global times from ${peer.hubName}`,
                    )
                  }
                  className="op-btn-secondary rounded px-2.5 py-1"
                >
                  Pull
                </button>
                <button
                  type="button"
                  onClick={() =>
                    void runAction(async () => {
                      await api.federation.deletePeer(peer.id);
                      await loadAll();
                    }, "Federation peer deleted")
                  }
                  className="text-red-400 p-1"
                  aria-label={`Delete peer ${peer.hubName}`}
                >
                  <Trash2 className="h-3.5 w-3.5" />
                </button>
              </div>
            </div>
          ))}
        </div>
      </Panel>

      {/* AI Audit Log */}
      <Panel title="AI / MCP Audit Log" actions={<Bot className="h-4 w-4 text-slate-400" />}>
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead>
              <tr className="border-b border-[#273041] text-[10px] uppercase tracking-wider text-slate-400">
                <th className="py-2 pr-3">Time</th>
                <th className="py-2 pr-3">Actor</th>
                <th className="py-2 pr-3">Tool</th>
                <th className="py-2 pr-3">Outcome</th>
                <th className="py-2">Args (Redacted)</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#1e2532]">
              {auditLogs.length === 0 ? (
                <tr><td colSpan={5} className="py-6 text-center text-slate-500">No AI tool invocations recorded yet.</td></tr>
              ) : (
                auditLogs.map((log) => (
                  <tr key={log.id}>
                    <td className="py-2 pr-3 text-slate-400">{formatDateTime(log.createdAt)}</td>
                    <td className="py-2 pr-3 font-mono-num text-slate-200">{log.actor}</td>
                    <td className="py-2 pr-3 font-mono-num text-sky-300">{log.toolName}</td>
                    <td className="py-2 pr-3 uppercase text-slate-300">{log.outcome}</td>
                    <td className="py-2 font-mono-num text-[11px] text-slate-500 max-w-xs truncate">
                      {JSON.stringify(log.argsRedacted)}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </Panel>
    </div>
  );
}
