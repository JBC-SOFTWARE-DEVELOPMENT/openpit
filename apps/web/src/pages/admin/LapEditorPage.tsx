/**
 * Copyright (c) 2026 JBC Software Development LLC & OpenPit Contributors
 * SPDX-License-Identifier: MIT
 */
import { useCallback, useEffect, useState } from "react";
import { SIM_IDS } from "@openpit/protocol";
import { Ban, CheckCircle2, Download, Pencil, RefreshCw } from "lucide-react";
import { api } from "../../lib/api.js";
import { useToast } from "../../lib/context.js";
import { formatDateTime, formatLapTime } from "../../lib/format.js";
import type { DriverRecord, LapRecord } from "../../lib/types.js";
import { ErrorBanner, LoadingState, Modal, Panel, SimBadge } from "../../components/ui.js";

export function LapEditorPage() {
  const { notify } = useToast();
  const [laps, setLaps] = useState<LapRecord[]>([]);
  const [drivers, setDrivers] = useState<DriverRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  // Filters
  const [simFilter, setSimFilter] = useState("");
  const [trackFilter, setTrackFilter] = useState("");
  const [carFilter, setCarFilter] = useState("");
  const [validFilter, setValidFilter] = useState("");

  // Selection for bulk
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [bulkReason, setBulkReason] = useState("track_limits");

  // Edit modal
  const [editing, setEditing] = useState<LapRecord | null>(null);
  const [editDriverId, setEditDriverId] = useState("");
  const [editTrack, setEditTrack] = useState("");
  const [editCar, setEditCar] = useState("");
  const [editReason, setEditReason] = useState("");

  const loadData = useCallback(async () => {
    try {
      setError(null);
      const [lapRes, drvRes] = await Promise.all([
        api.laps.list({
          sim: simFilter || undefined,
          trackSlug: trackFilter || undefined,
          carSlug: carFilter || undefined,
          isValid: validFilter || undefined,
          limit: 100,
        }),
        api.drivers.list(),
      ]);
      setLaps(lapRes.laps);
      setDrivers(drvRes.drivers);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load laps");
    } finally {
      setLoading(false);
    }
  }, [simFilter, trackFilter, carFilter, validFilter]);

  useEffect(() => {
    setSelectedIds([]);
    void loadData();
  }, [loadData]);

  const toggleSelect = (id: string) => {
    setSelectedIds((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));
  };

  const handleBulk = async (action: "invalidate" | "restore") => {
    if (selectedIds.length === 0) return;
    try {
      await api.laps.bulk({
        ids: selectedIds,
        action,
        invalidReason: action === "invalidate" ? bulkReason || "bulk_invalidated" : null,
      });
      notify(`${selectedIds.length} lap(s) ${action === "invalidate" ? "invalidated" : "restored"}`, "success");
      setSelectedIds([]);
      await loadData();
    } catch (err) {
      notify(err instanceof Error ? err.message : "Bulk update failed", "error");
    }
  };

  const handleSaveEdit = async () => {
    if (!editing) return;
    try {
      await api.laps.update(editing.id, {
        driverId: editDriverId || null,
        trackSlug: editTrack.trim(),
        carSlug: editCar.trim(),
        invalidReason: editReason.trim() || null,
      });
      setEditing(null);
      notify("Lap updated", "success");
      await loadData();
    } catch (err) {
      notify(err instanceof Error ? err.message : "Failed to update lap", "error");
    }
  };

  const handleExportCsv = async () => {
    try {
      await api.laps.exportCsv({
        sim: simFilter || undefined,
        trackSlug: trackFilter || undefined,
        carSlug: carFilter || undefined,
        isValid: validFilter || undefined,
      });
    } catch (err) {
      notify(err instanceof Error ? err.message : "CSV export failed", "error");
    }
  };

  const driverName = (id?: string | null) =>
    id ? drivers.find((d) => d.id === id)?.displayName ?? id.slice(0, 8) : "Unassigned";

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="font-display text-3xl font-bold uppercase tracking-wide text-white">
            Lap Editor
          </h1>
          <p className="text-xs text-slate-400">
            Audit, invalidate/restore, reassign drivers, fix car/track metadata, and export CSV
          </p>
        </div>
        <div className="flex gap-2">
          <button
            type="button"
            onClick={() => void handleExportCsv()}
            className="op-btn-secondary inline-flex items-center gap-1.5 rounded-lg px-3.5 py-2 text-xs uppercase tracking-wider"
          >
            <Download className="h-3.5 w-3.5" /> Export CSV
          </button>
          <button
            type="button"
            onClick={() => void loadData()}
            className="op-btn-secondary rounded-lg p-2"
            aria-label="Refresh laps"
          >
            <RefreshCw className="h-4 w-4" />
          </button>
        </div>
      </div>

      <ErrorBanner message={error} />

      <Panel title="Filters">
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <select value={simFilter} onChange={(e) => setSimFilter(e.target.value)} className="op-input">
            <option value="">All Sims</option>
            {SIM_IDS.map((id) => (
              <option key={id} value={id}>{id.toUpperCase()}</option>
            ))}
          </select>
          <input value={trackFilter} onChange={(e) => setTrackFilter(e.target.value)} placeholder="Filter track slug..." className="op-input" />
          <input value={carFilter} onChange={(e) => setCarFilter(e.target.value)} placeholder="Filter car slug..." className="op-input" />
          <select value={validFilter} onChange={(e) => setValidFilter(e.target.value)} className="op-input">
            <option value="">All Validity</option>
            <option value="true">Valid Only</option>
            <option value="false">Invalid Only</option>
          </select>
        </div>
      </Panel>

      {selectedIds.length > 0 && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[var(--op-primary)]/40 bg-[var(--op-primary)]/10 px-4 py-2.5">
          <span className="text-xs font-semibold text-white">{selectedIds.length} lap(s) selected</span>
          <div className="flex flex-wrap items-center gap-2">
            <input
              value={bulkReason}
              onChange={(e) => setBulkReason(e.target.value)}
              placeholder="Reason"
              className="rounded-md border border-[#273041] bg-[#0e1218] px-2.5 py-1 text-xs text-white"
            />
            <button
              type="button"
              onClick={() => void handleBulk("invalidate")}
              className="rounded-md bg-red-600 px-3 py-1 text-xs font-semibold text-white hover:bg-red-500"
            >
              Invalidate Selected
            </button>
            <button
              type="button"
              onClick={() => void handleBulk("restore")}
              className="rounded-md bg-emerald-600 px-3 py-1 text-xs font-semibold text-white hover:bg-emerald-500"
            >
              Restore Selected
            </button>
          </div>
        </div>
      )}

      {loading ? (
        <LoadingState label="Loading recorded laps..." />
      ) : (
        <Panel>
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead>
                <tr className="border-b border-[#273041] text-[11px] uppercase tracking-wider text-slate-400">
                  <th className="py-2 pr-2">
                    <input
                      type="checkbox"
                      checked={laps.length > 0 && selectedIds.length === laps.length}
                      onChange={(e) => setSelectedIds(e.target.checked ? laps.map((l) => l.id) : [])}
                      aria-label="Select all laps"
                    />
                  </th>
                  <th className="py-2 pr-3">Time</th>
                  <th className="py-2 pr-3">Driver</th>
                  <th className="py-2 pr-3">Sim</th>
                  <th className="py-2 pr-3">Track / Car</th>
                  <th className="py-2 pr-3">Validity</th>
                  <th className="py-2 pr-3">Recorded</th>
                  <th className="py-2 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#1e2532]">
                {laps.length === 0 ? (
                  <tr><td colSpan={8} className="py-8 text-center text-slate-500">No laps match your filters.</td></tr>
                ) : (
                  laps.map((lap) => (
                    <tr key={lap.id} className={lap.isValid ? "" : "opacity-65"}>
                      <td className="py-2.5 pr-2">
                        <input
                          type="checkbox"
                          checked={selectedIds.includes(lap.id)}
                          onChange={() => toggleSelect(lap.id)}
                          aria-label={`Select lap ${lap.id}`}
                        />
                      </td>
                      <td className={`py-2.5 pr-3 font-mono-num font-bold ${lap.isValid ? "text-emerald-300" : "line-through text-red-400"}`}>
                        {formatLapTime(lap.lapTimeMs)}
                      </td>
                      <td className="py-2.5 pr-3 text-white">{driverName(lap.driverId)}</td>
                      <td className="py-2.5 pr-3"><SimBadge sim={lap.sim} /></td>
                      <td className="py-2.5 pr-3 text-xs text-slate-300">
                        <div>{lap.trackSlug}</div>
                        <div className="text-slate-500">{lap.carSlug}</div>
                      </td>
                      <td className="py-2.5 pr-3">
                        {lap.isValid ? (
                          <span className="inline-flex items-center gap-1 rounded-full bg-emerald-500/15 px-2 py-0.5 text-[10px] font-semibold text-emerald-300">
                            <CheckCircle2 className="h-3 w-3" /> VALID
                          </span>
                        ) : (
                          <span className="inline-flex items-center gap-1 rounded-full bg-red-500/15 px-2 py-0.5 text-[10px] font-semibold text-red-300">
                            <Ban className="h-3 w-3" /> {lap.invalidReason ?? "INVALID"}
                          </span>
                        )}
                      </td>
                      <td className="py-2.5 pr-3 text-xs text-slate-400">{formatDateTime(lap.recordedAt)}</td>
                      <td className="py-2.5 text-right">
                        <div className="inline-flex gap-1.5">
                          <button
                            type="button"
                            onClick={() => {
                              void (async () => {
                                try {
                                  await api.laps.update(lap.id, {
                                    isValid: !lap.isValid,
                                    invalidReason: lap.isValid ? "manual_strike" : null,
                                  });
                                  notify(lap.isValid ? "Lap invalidated" : "Lap restored", "success");
                                  await loadData();
                                } catch (err) {
                                  notify(err instanceof Error ? err.message : "Failed to update lap", "error");
                                }
                              })();
                            }}
                            className="op-btn-secondary rounded px-2 py-1 text-[11px]"
                          >
                            {lap.isValid ? "Invalidate" : "Restore"}
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              setEditing(lap);
                              setEditDriverId(lap.driverId ?? "");
                              setEditTrack(lap.trackSlug);
                              setEditCar(lap.carSlug);
                              setEditReason(lap.invalidReason ?? "");
                            }}
                            aria-label="Edit lap metadata"
                            className="op-btn-secondary rounded p-1.5"
                          >
                            <Pencil className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </Panel>
      )}

      <Modal open={editing !== null} title="Edit Lap Metadata" onClose={() => setEditing(null)}>
        {editing && (
          <div className="space-y-3">
            <div>
              <label className="mb-1 block text-xs font-semibold uppercase text-slate-300">Driver</label>
              <select value={editDriverId} onChange={(e) => setEditDriverId(e.target.value)} className="op-input">
                <option value="">Unassigned</option>
                {drivers.map((d) => (
                  <option key={d.id} value={d.id}>{d.displayName}</option>
                ))}
              </select>
            </div>
            <div>
              <label className="mb-1 block text-xs font-semibold uppercase text-slate-300">Track Slug</label>
              <input value={editTrack} onChange={(e) => setEditTrack(e.target.value)} className="op-input" />
            </div>
            <div>
              <label className="mb-1 block text-xs font-semibold uppercase text-slate-300">Car Slug</label>
              <input value={editCar} onChange={(e) => setEditCar(e.target.value)} className="op-input" />
            </div>
            <div>
              <label className="mb-1 block text-xs font-semibold uppercase text-slate-300">Invalid Reason</label>
              <input value={editReason} onChange={(e) => setEditReason(e.target.value)} className="op-input" />
            </div>
            <div className="flex justify-end gap-2">
              <button type="button" onClick={() => setEditing(null)} className="op-btn-secondary rounded-lg px-4 py-2 text-xs uppercase">Cancel</button>
              <button type="button" onClick={() => void handleSaveEdit()} className="op-btn-primary rounded-lg px-4 py-2 text-xs uppercase">Save</button>
            </div>
          </div>
        )}
      </Modal>
    </div>
  );
}
