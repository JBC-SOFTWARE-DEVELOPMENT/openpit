/**
 * Copyright (c) 2026 JBC Software Development LLC & OpenPit Contributors
 * SPDX-License-Identifier: MIT
 */
import { useCallback, useEffect, useState, type FormEvent } from "react";
import { Building2, Download, ExternalLink, Plus, QrCode, Search, Trash2 } from "lucide-react";
import { api } from "../../lib/api.js";
import { useToast } from "../../lib/context.js";
import { slugifyLabel } from "../../lib/format.js";
import { QrCodeSvg } from "../../lib/qr.js";
import type { DriverRecord, OrganizationRecord, SignupFormRecord } from "../../lib/types.js";
import { ErrorBanner, LoadingState, Panel, WaiverBadge } from "../../components/ui.js";

export function DriversPage() {
  const { notify } = useToast();
  const [drivers, setDrivers] = useState<DriverRecord[]>([]);
  const [orgs, setOrgs] = useState<OrganizationRecord[]>([]);
  const [forms, setForms] = useState<SignupFormRecord[]>([]);
  const [search, setSearch] = useState("");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  // Add driver
  const [dName, setDName] = useState("");
  const [dEmail, setDEmail] = useState("");
  const [dOrgId, setDOrgId] = useState("");

  // Add org
  const [orgName, setOrgName] = useState("");
  const [orgColor, setOrgColor] = useState("#00e5a0");

  // Add form
  const [fTitle, setFTitle] = useState("");
  const [fSlug, setFSlug] = useState("");
  const [fSponsor, setFSponsor] = useState("");
  const [fWaiver, setFWaiver] = useState("I acknowledge the sim-racing venue safety rules and release of liability.");

  const loadAll = useCallback(async () => {
    try {
      setError(null);
      const [dRes, oRes, fRes] = await Promise.all([
        api.drivers.list({ search: search || undefined }),
        api.organizations.list(),
        api.forms.list(),
      ]);
      setDrivers(dRes.drivers);
      setOrgs(oRes.organizations);
      setForms(fRes.forms);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load drivers");
    } finally {
      setLoading(false);
    }
  }, [search]);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  const handleCreateDriver = async (e: FormEvent) => {
    e.preventDefault();
    try {
      await api.drivers.create({
        displayName: dName.trim(),
        email: dEmail.trim() || null,
        organizationId: dOrgId || null,
      });
      setDName("");
      setDEmail("");
      notify("Driver added", "success");
      await loadAll();
    } catch (err) {
      notify(err instanceof Error ? err.message : "Could not add driver", "error");
    }
  };

  const handleCreateOrg = async (e: FormEvent) => {
    e.preventDefault();
    try {
      await api.organizations.create({ name: orgName.trim(), color: orgColor });
      setOrgName("");
      notify("Organization created", "success");
      await loadAll();
    } catch (err) {
      notify(err instanceof Error ? err.message : "Could not create organization", "error");
    }
  };

  const handleCreateForm = async (e: FormEvent) => {
    e.preventDefault();
    try {
      const slug = slugifyLabel(fSlug || fTitle, "waiver");
      await api.forms.create({
        slug,
        title: fTitle.trim(),
        waiverText: fWaiver.trim(),
        waiverVersion: "1.0",
        sponsorName: fSponsor.trim() || null,
        active: true,
      });
      setFTitle("");
      setFSlug("");
      setFSponsor("");
      notify(`Created sign-up form /register/${slug}`, "success");
      await loadAll();
    } catch (err) {
      notify(err instanceof Error ? err.message : "Could not create sign-up form", "error");
    }
  };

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

  if (loading) return <LoadingState label="Loading Driver CRM..." />;

  const origin = typeof window !== "undefined" ? window.location.origin : "http://localhost:5173";

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="font-display text-3xl font-bold uppercase tracking-wide text-white">
            Drivers, Organizations &amp; QR Waivers
          </h1>
          <p className="text-xs text-slate-400">
            Driver CRM, team organizations, QR sign-up waiver forms, and sponsor opt-in exports
          </p>
        </div>
        <button
          type="button"
          onClick={() => void runAction(() => api.forms.exportSponsorsCsv())}
          className="op-btn-secondary inline-flex items-center gap-1.5 rounded-lg px-3.5 py-2 text-xs uppercase tracking-wider"
        >
          <Download className="h-3.5 w-3.5" /> Sponsor Opt-In CSV
        </button>
      </div>

      <ErrorBanner message={error} />

      <div className="grid gap-5 xl:grid-cols-3">
        <Panel
          title="Driver CRM"
          className="xl:col-span-2"
          actions={
            <div className="relative">
              <Search className="pointer-events-none absolute left-2.5 top-2 h-3.5 w-3.5 text-slate-500" />
              <input
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search drivers..."
                className="rounded-lg border border-[#273041] bg-[#0e1218] py-1.5 pl-8 pr-3 text-xs text-white"
              />
            </div>
          }
        >
          <form onSubmit={handleCreateDriver} className="mb-4 grid gap-2 sm:grid-cols-4">
            <input required value={dName} onChange={(e) => setDName(e.target.value)} placeholder="Display name" className="op-input" />
            <input value={dEmail} onChange={(e) => setDEmail(e.target.value)} placeholder="Email (optional)" className="op-input" />
            <select value={dOrgId} onChange={(e) => setDOrgId(e.target.value)} className="op-input">
              <option value="">No organization</option>
              {orgs.map((o) => (
                <option key={o.id} value={o.id}>{o.name}</option>
              ))}
            </select>
            <button type="submit" className="op-btn-primary inline-flex items-center justify-center gap-1 rounded-lg px-3 text-xs uppercase">
              <Plus className="h-3.5 w-3.5" /> Add Driver
            </button>
          </form>

          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead>
                <tr className="border-b border-[#273041] text-[11px] uppercase tracking-wider text-slate-400">
                  <th className="py-2 pr-3">Driver</th>
                  <th className="py-2 pr-3">Organization</th>
                  <th className="py-2 pr-3">Waiver</th>
                  <th className="py-2 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#1e2532]">
                {drivers.map((d) => (
                  <tr key={d.id}>
                    <td className="py-2.5 pr-3">
                      <div className="font-medium text-white">{d.displayName}</div>
                      <div className="font-mono-num text-[11px] text-slate-500">@{d.handle}</div>
                    </td>
                    <td className="py-2.5 pr-3 text-xs text-slate-300">{d.organizationName ?? "—"}</td>
                    <td className="py-2.5 pr-3"><WaiverBadge signedAt={d.waiverSignedAt} /></td>
                    <td className="py-2.5 text-right">
                      <button
                        type="button"
                        onClick={() =>
                          void runAction(async () => {
                            await api.drivers.delete(d.id);
                            await loadAll();
                          }, "Driver deleted")
                        }
                        aria-label={`Delete ${d.displayName}`}
                        className="rounded p-1 text-slate-500 hover:text-red-400"
                      >
                        <Trash2 className="h-4 w-4" />
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Panel>

        <Panel title="Organizations">
          <form onSubmit={handleCreateOrg} className="mb-4 space-y-2">
            <div className="flex gap-2">
              <input required value={orgName} onChange={(e) => setOrgName(e.target.value)} placeholder="Team / Company name" className="op-input" />
              <input type="color" value={orgColor} onChange={(e) => setOrgColor(e.target.value)} className="h-9 w-11 rounded border border-[#273041] bg-[#0e1218] p-0.5" />
            </div>
            <button type="submit" className="op-btn-secondary inline-flex w-full items-center justify-center gap-1.5 rounded-lg py-2 text-xs uppercase">
              <Building2 className="h-3.5 w-3.5" /> Add Organization
            </button>
          </form>
          <div className="space-y-1.5">
            {orgs.map((o) => (
              <div key={o.id} className="flex items-center justify-between rounded-lg border border-[#273041] bg-[#0e1218] px-3 py-2 text-sm">
                <div className="flex items-center gap-2">
                  <span className="h-2.5 w-2.5 rounded-full" style={{ backgroundColor: o.color ?? "#64748b" }} />
                  <span className="text-white">{o.name}</span>
                </div>
                <span className="font-mono-num text-[11px] text-slate-500">{o.slug}</span>
              </div>
            ))}
          </div>
        </Panel>
      </div>

      {/* Sign-Up Forms & QR Preview */}
      <Panel title="QR Sign-Up & Waiver Forms">
        <form onSubmit={handleCreateForm} className="mb-5 grid gap-3 md:grid-cols-4">
          <input required value={fTitle} onChange={(e) => setFTitle(e.target.value)} placeholder="Form title" className="op-input" />
          <input value={fSlug} onChange={(e) => setFSlug(e.target.value)} placeholder="Slug (e.g. walkin-waiver)" className="op-input font-mono-num" />
          <input value={fSponsor} onChange={(e) => setFSponsor(e.target.value)} placeholder="Sponsor name (optional)" className="op-input" />
          <button type="submit" className="op-btn-primary inline-flex items-center justify-center gap-1.5 rounded-lg px-4 text-xs uppercase">
            <QrCode className="h-3.5 w-3.5" /> Create QR Form
          </button>
          <textarea
            rows={2}
            value={fWaiver}
            onChange={(e) => setFWaiver(e.target.value)}
            className="op-input md:col-span-4"
            placeholder="Waiver consent text"
          />
        </form>

        <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
          {forms.map((form) => {
            const encodedSlug = encodeURIComponent(form.slug);
            const url = `${origin}/register/${encodedSlug}`;
            return (
              <div key={form.id} className="flex gap-4 rounded-xl border border-[#273041] bg-[#0e1218] p-4">
                <div className="shrink-0">
                  <QrCodeSvg value={url} size={112} />
                </div>
                <div className="min-w-0 flex-1 space-y-2">
                  <div>
                    <h3 className="truncate font-display text-lg font-bold uppercase text-white">{form.title}</h3>
                    <div className="truncate font-mono-num text-[11px] text-sky-300">/register/{form.slug}</div>
                    {form.sponsorName && <div className="text-[11px] text-slate-400">Sponsor: {form.sponsorName}</div>}
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    <a
                      href={`/register/${encodedSlug}`}
                      target="_blank"
                      rel="noreferrer"
                      className="op-btn-secondary inline-flex items-center gap-1 rounded px-2 py-1 text-[11px]"
                    >
                      <ExternalLink className="h-3 w-3" /> Open
                    </a>
                    <button
                      type="button"
                      onClick={() => void runAction(() => api.forms.exportSponsorsCsv(form.id))}
                      className="op-btn-secondary inline-flex items-center gap-1 rounded px-2 py-1 text-[11px]"
                    >
                      <Download className="h-3 w-3" /> CSV
                    </button>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      </Panel>
    </div>
  );
}
