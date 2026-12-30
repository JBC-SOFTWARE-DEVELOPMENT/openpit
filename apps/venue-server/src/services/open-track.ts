/**
 * Copyright (c) 2026 JBC Software Development LLC & OpenPit Contributors
 * SPDX-License-Identifier: MIT
 */
import { randomUUID } from "node:crypto";
import type { DatabaseSync } from "node:sqlite";
import type {
  DriverRepository,
  LapRecord,
  LapRepository,
  LeaderboardRepository,
  OpenTrackEventRecord,
  OpenTrackGuestRecord,
  OpenTrackMode,
  OpenTrackRepository,
  RigRecord,
  RigRepository,
  SessionRepository,
  TrafficRepository,
} from "@openpit/database";
import {
  TrafficConfigSchema,
  type OpenTrackGuest,
  type SimId,
  type TrafficScoreEvent,
} from "@openpit/protocol";
import { AppError } from "../errors.js";
import type { WsHub } from "../ws/hub.js";
import { broadcastLeaderboardInvalidation, slugify } from "./leaderboard-events.js";
import type { RigCoordinator } from "./rig-coordinator.js";

const HEADER_NAMES = new Set([
  "name",
  "guest",
  "guest name",
  "guest_name",
  "guestname",
  "driver",
  "driver name",
  "driver_name",
  "drivername",
  "display name",
  "display_name",
  "displayname",
]);

function parseCsvRows(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let inQuotes = false;

  for (let i = 0; i < text.length; i++) {
    const ch = text[i]!;
    if (inQuotes) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          field += '"';
          i += 1;
        } else {
          inQuotes = false;
        }
      } else {
        field += ch;
      }
      continue;
    }

    if (ch === '"') {
      inQuotes = true;
    } else if (ch === ",") {
      row.push(field);
      field = "";
    } else if (ch === "\r" || ch === "\n") {
      if (ch === "\r" && text[i + 1] === "\n") {
        i += 1;
      }
      row.push(field);
      rows.push(row);
      row = [];
      field = "";
    } else {
      field += ch;
    }
  }

  if (field.length > 0 || row.length > 0) {
    row.push(field);
    rows.push(row);
  }
  return rows;
}

export function parseGuestCsv(csvText: string): string[] {
  const stripped = csvText.replace(/^\uFEFF/, "");
  const rows = parseCsvRows(stripped).filter((row) =>
    row.some((cell) => cell.trim().length > 0),
  );
  if (rows.length === 0) return [];

  let nameCol = 0;
  let startIdx = 0;
  const firstRow = rows[0]!;
  const matchedHeaderIdx = firstRow.findIndex((cell) =>
    HEADER_NAMES.has(cell.trim().toLowerCase()),
  );
  if (matchedHeaderIdx >= 0) {
    nameCol = matchedHeaderIdx;
    startIdx = 1;
  }

  const names: string[] = [];
  for (let i = startIdx; i < rows.length; i++) {
    const raw = rows[i]![nameCol] ?? "";
    const cleaned = raw.trim();
    if (cleaned.length > 0) {
      names.push(cleaned);
    }
  }
  return names;
}

export interface CreateOpenTrackEventServiceInput {
  name: string;
  mode: OpenTrackMode;
  sim: SimId;
  trackSlug: string;
  carSlug: string;
  rigIds: string[];
  minutesPerGuest: number;
  setupGapSeconds?: number;
  autoAdvance?: boolean;
  lives?: number | null;
  status?: "draft" | "active";
}

export interface OpenTrackPublicGuest {
  id: string;
  displayName: string;
  status: OpenTrackGuest["status"];
  queuePosition: number;
  assignedRigId: string | null;
  remainingMs: number | null;
  runsCompleted: number;
  bestLapMs: number | null;
  bestTrafficScore: number | null;
}

export interface OpenTrackPublicView {
  event: {
    id: string;
    name: string;
    mode: OpenTrackMode;
    sim: SimId;
    trackSlug: string;
    carSlug: string;
    rigIds: string[];
    minutesPerGuest: number;
    setupGapSeconds: number;
    autoAdvance: boolean;
    lives: number | null;
    status: string;
    leaderboardSlug: string | null;
    startedAt: string | null;
    endedAt: string | null;
  };
  guests: OpenTrackPublicGuest[];
}

export interface OpenTrackServiceDeps {
  db: DatabaseSync;
  repos: {
    openTrack: OpenTrackRepository;
    rigs: RigRepository;
    drivers: DriverRepository;
    sessions: SessionRepository;
    laps: LapRepository;
    traffic: TrafficRepository;
    leaderboards: LeaderboardRepository;
  };
  coordinator: RigCoordinator;
  wsHub: WsHub;
  now?: () => number;
}

function toWsGuestStatus(status: OpenTrackGuestRecord["status"]): OpenTrackGuest["status"] {
  return status === "racing" ? "running" : status;
}

export class OpenTrackService {
  private readonly db: DatabaseSync;
  private readonly repos: OpenTrackServiceDeps["repos"];
  private readonly coordinator: RigCoordinator;
  private readonly wsHub: WsHub;
  private readonly now: () => number;

  constructor(deps: OpenTrackServiceDeps) {
    this.db = deps.db;
    this.repos = deps.repos;
    this.coordinator = deps.coordinator;
    this.wsHub = deps.wsHub;
    this.now = deps.now ?? Date.now;
  }

  private nowIso(): string {
    return new Date(this.now()).toISOString();
  }

  private buildUniqueLeaderboardSlug(prefix: string, name: string): string {
    const base = `${prefix}-${slugify(name, "event")}`.slice(0, 56);
    if (!this.repos.leaderboards.getBoardBySlug(base)) {
      return base;
    }
    return `${base}-${randomUUID().slice(0, 8)}`;
  }

  private toWsGuests(event: OpenTrackEventRecord, guests: OpenTrackGuestRecord[]): OpenTrackGuest[] {
    return guests.map((g) => {
      const rig = g.assignedRigId ? this.repos.rigs.getRigById(g.assignedRigId) : null;
      return {
        id: g.id,
        eventId: g.eventId,
        driverId: g.driverId,
        displayName: g.guestName,
        status: toWsGuestStatus(g.status),
        queuePosition: g.queueOrder,
        assignedRigId: g.assignedRigId,
        activeSessionId: rig?.activeSessionId ?? event.sessionId ?? null,
        runsCompleted: g.runsCompleted,
        bestLapMs: g.bestLapMs && g.bestLapMs > 0 ? g.bestLapMs : null,
        bestTrafficScore:
          g.bestTrafficScore !== null && g.bestTrafficScore >= 0 ? g.bestTrafficScore : null,
        extraSeconds: 0,
        createdAt: g.createdAt,
        updatedAt: g.createdAt,
      };
    });
  }

  private broadcastQueueUpdated(eventId: string): OpenTrackGuestRecord[] {
    const event = this.repos.openTrack.getEventById(eventId);
    if (!event) return [];
    const guests = this.repos.openTrack.listGuests(eventId);
    this.wsHub.broadcastLive({
      type: "open_track.queue_updated",
      eventId,
      guests: this.toWsGuests(event, guests),
    });
    return guests;
  }

  private findEventByIdOrRig(rigId: string, eventId?: string): OpenTrackEventRecord {
    if (eventId) {
      const event = this.repos.openTrack.getEventById(eventId);
      if (!event) {
        throw new AppError("EVENT_NOT_FOUND", `Open Track event ${eventId} not found`, 404);
      }
      return event;
    }

    const candidates = this.repos.openTrack
      .listEvents()
      .filter((e) => e.status !== "completed" && e.rigIds.includes(rigId));
    if (candidates.length === 0) {
      throw new AppError(
        "EVENT_NOT_FOUND",
        `No active Open Track event assigned to rig ${rigId}`,
        404,
      );
    }
    return candidates[0]!;
  }

  private findActiveGuestOnRig(eventId: string, rigId: string): OpenTrackGuestRecord | null {
    const guests = this.repos.openTrack.listGuests(eventId);
    return (
      guests.find(
        (g) =>
          g.assignedRigId === rigId &&
          (g.status === "racing" || g.status === "paused" || g.status === "assigned"),
      ) ?? null
    );
  }

  private computeLiveRemainingMs(
    rig: RigRecord | null,
    guest: OpenTrackGuestRecord,
    event: OpenTrackEventRecord,
  ): number {
    if (rig && rig.activeSessionId) {
      if (rig.status === "running" && rig.clockEndsAt) {
        return Math.max(0, Date.parse(rig.clockEndsAt) - this.now());
      }
      if (rig.status === "paused" && rig.remainingMsOnPause !== null) {
        return Math.max(0, rig.remainingMsOnPause);
      }
    }
    if (guest.remainingMs !== null) {
      return Math.max(0, guest.remainingMs);
    }
    return event.minutesPerGuest * 60_000;
  }

  private createGuestDriver(guestName: string): string {
    const baseHandle = `guest_${slugify(guestName, "driver").slice(0, 32)}`;
    const handle = `${baseHandle}_${randomUUID().slice(0, 8)}`;
    const driver = this.repos.drivers.createDriver({
      displayName: guestName,
      handle,
      isEventGuest: true,
      tags: ["open-track-guest"],
      createdAt: this.nowIso(),
    });
    return driver.id;
  }

  createEvent(input: CreateOpenTrackEventServiceInput): OpenTrackEventRecord {
    const uniqueRigIds = [...new Set(input.rigIds)];
    if (uniqueRigIds.length === 0) {
      throw new AppError("NO_RIGS", "At least one rig is required for an Open Track event", 400);
    }
    for (const rigId of uniqueRigIds) {
      if (!this.repos.rigs.getRigById(rigId)) {
        throw new AppError("RIG_NOT_FOUND", `Rig ${rigId} not found`, 404);
      }
    }
    if (!Number.isInteger(input.minutesPerGuest) || input.minutesPerGuest <= 0) {
      throw new AppError("INVALID_DURATION", "minutesPerGuest must be a positive integer", 400);
    }
    const setupGapSeconds = input.setupGapSeconds ?? 0;
    if (!Number.isInteger(setupGapSeconds) || setupGapSeconds < 0) {
      throw new AppError("INVALID_GAP", "setupGapSeconds must be a non-negative integer", 400);
    }

    let lives: number | null = null;
    if (input.mode === "traffic") {
      lives = input.lives ?? 3;
      if (!Number.isInteger(lives) || lives < 1 || lives > 9) {
        throw new AppError("INVALID_LIVES", "lives must be an integer between 1 and 9", 400);
      }
    } else if (input.lives !== undefined && input.lives !== null) {
      if (!Number.isInteger(input.lives) || input.lives < 1 || input.lives > 9) {
        throw new AppError("INVALID_LIVES", "lives must be an integer between 1 and 9", 400);
      }
      lives = input.lives;
    }

    const createdAt = this.nowIso();
    const leaderboardSlug = this.buildUniqueLeaderboardSlug("open-track", input.name);

    this.repos.leaderboards.createBoard({
      slug: leaderboardSlug,
      title: input.name,
      mode: input.mode,
      orientation: "landscape",
      filters: {
        sim: input.sim,
        trackSlug: input.trackSlug,
        carSlug: input.carSlug,
        includeEventGuests: true,
        from: createdAt,
      },
      includeGlobalTimes: false,
      maxRows: 20,
      createdAt,
    });

    const event = this.repos.openTrack.createEvent({
      name: input.name,
      mode: input.mode,
      sim: input.sim,
      trackSlug: input.trackSlug,
      carSlug: input.carSlug,
      rigIds: uniqueRigIds,
      minutesPerGuest: input.minutesPerGuest,
      setupGapSeconds,
      autoAdvance: input.autoAdvance ?? true,
      lives,
      status: input.status ?? "active",
      leaderboardSlug,
      createdAt,
      startedAt: (input.status ?? "active") === "active" ? createdAt : null,
    });

    return event;
  }

  getEvent(eventId: string): { event: OpenTrackEventRecord; guests: OpenTrackGuestRecord[] } {
    const event = this.repos.openTrack.getEventById(eventId);
    if (!event) {
      throw new AppError("EVENT_NOT_FOUND", `Open Track event ${eventId} not found`, 404);
    }
    return { event, guests: this.repos.openTrack.listGuests(eventId) };
  }

  listEvents(status?: string): OpenTrackEventRecord[] {
    return this.repos.openTrack.listEvents(status);
  }

  getPublicEventView(eventId: string): OpenTrackPublicView {
    const { event, guests } = this.getEvent(eventId);
    return {
      event: {
        id: event.id,
        name: event.name,
        mode: event.mode,
        sim: event.sim,
        trackSlug: event.trackSlug,
        carSlug: event.carSlug,
        rigIds: event.rigIds,
        minutesPerGuest: event.minutesPerGuest,
        setupGapSeconds: event.setupGapSeconds,
        autoAdvance: event.autoAdvance,
        lives: event.lives,
        status: event.status,
        leaderboardSlug: event.leaderboardSlug,
        startedAt: event.startedAt,
        endedAt: event.endedAt,
      },
      guests: guests.map((g) => {
        const rig = g.assignedRigId ? this.repos.rigs.getRigById(g.assignedRigId) : null;
        const remainingMs =
          g.status === "racing" || g.status === "paused"
            ? this.computeLiveRemainingMs(rig, g, event)
            : g.remainingMs;
        return {
          id: g.id,
          displayName: g.guestName,
          status: toWsGuestStatus(g.status),
          queuePosition: g.queueOrder,
          assignedRigId: g.assignedRigId,
          remainingMs,
          runsCompleted: g.runsCompleted,
          bestLapMs: g.bestLapMs,
          bestTrafficScore: g.bestTrafficScore,
        };
      }),
    };
  }

  addGuest(eventId: string, guestName: string): OpenTrackGuestRecord {
    const { event } = this.getEvent(eventId);
    const trimmed = guestName.trim();
    if (!trimmed) {
      throw new AppError("INVALID_GUEST_NAME", "Guest name must not be empty", 400);
    }

    const driverId = this.createGuestDriver(trimmed);
    const guest = this.repos.openTrack.addGuest({
      eventId: event.id,
      driverId,
      guestName: trimmed,
      status: "queued",
      remainingMs: event.minutesPerGuest * 60_000,
      createdAt: this.nowIso(),
    });
    this.broadcastQueueUpdated(event.id);
    return guest;
  }

  importGuestsCsv(eventId: string, csvText: string): OpenTrackGuestRecord[] {
    const { event } = this.getEvent(eventId);
    const names = parseGuestCsv(csvText);
    const created: OpenTrackGuestRecord[] = [];
    const createdAt = this.nowIso();

    for (const name of names) {
      const driverId = this.createGuestDriver(name);
      created.push(
        this.repos.openTrack.addGuest({
          eventId: event.id,
          driverId,
          guestName: name,
          status: "queued",
          remainingMs: event.minutesPerGuest * 60_000,
          createdAt,
        }),
      );
    }
    this.broadcastQueueUpdated(event.id);
    return created;
  }

  reorderGuests(eventId: string, orderedGuestIds: string[]): OpenTrackGuestRecord[] {
    this.getEvent(eventId);
    this.repos.openTrack.reorderGuests(eventId, orderedGuestIds);
    return this.broadcastQueueUpdated(eventId);
  }

  assignNextGuest(
    rigId: string,
    eventId?: string,
  ): { completed: OpenTrackGuestRecord | null; assigned: OpenTrackGuestRecord | null } {
    const event = this.findEventByIdOrRig(rigId, eventId);
    const rig = this.repos.rigs.getRigById(rigId);
    if (!rig) {
      throw new AppError("RIG_NOT_FOUND", `Rig ${rigId} not found`, 404);
    }

    // If the rig currently has an active session, end it before rotating the next guest in.
    if (rig.activeSessionId) {
      this.coordinator.endSession(rigId, "open_track_rotated", true);
    }

    let completedId: string | null = null;
    let assignedId: string | null = null;

    this.db.exec("BEGIN");
    try {
      const currentRow = this.db
        .prepare(
          `SELECT id, runs_completed FROM open_track_guests
           WHERE event_id = ? AND assigned_rig_id = ? AND status IN ('assigned', 'racing', 'paused')
           LIMIT 1`,
        )
        .get(event.id, rigId) as { id: string; runs_completed: number } | undefined;

      if (currentRow) {
        this.db
          .prepare(
            `UPDATE open_track_guests
             SET status = 'done', assigned_rig_id = NULL, remaining_ms = 0, runs_completed = ?
             WHERE id = ?`,
          )
          .run(currentRow.runs_completed + 1, currentRow.id);
        completedId = currentRow.id;
      }

      // Only pick queued guests or unassigned paused guests — never steal a guest paused on another rig.
      const nextRow = this.db
        .prepare(
          `SELECT id, remaining_ms FROM open_track_guests
           WHERE event_id = ?
             AND (status = 'queued' OR (status = 'paused' AND assigned_rig_id IS NULL))
           ORDER BY queue_order ASC, created_at ASC
           LIMIT 1`,
        )
        .get(event.id) as { id: string; remaining_ms: number | null } | undefined;

      if (nextRow) {
        const nextRemainingMs =
          nextRow.remaining_ms !== null && nextRow.remaining_ms > 0
            ? nextRow.remaining_ms
            : event.minutesPerGuest * 60_000;
        this.db
          .prepare(
            `UPDATE open_track_guests
             SET status = 'assigned', assigned_rig_id = ?, remaining_ms = ?
             WHERE id = ?`,
          )
          .run(rigId, nextRemainingMs, nextRow.id);
        assignedId = nextRow.id;
      }

      this.db.exec("COMMIT");
    } catch (err) {
      this.db.exec("ROLLBACK");
      throw err;
    }

    const completed = completedId ? this.repos.openTrack.getGuestById(completedId) : null;
    const assigned = assignedId ? this.repos.openTrack.getGuestById(assignedId) : null;

    this.broadcastQueueUpdated(event.id);
    return { completed, assigned };
  }

  startGuest(
    guestId: string,
    rigId?: string,
    expectedEventId?: string,
  ): { guest: OpenTrackGuestRecord; rig: RigRecord; sessionId: string } {
    const guest = this.repos.openTrack.getGuestById(guestId);
    if (!guest || (expectedEventId && guest.eventId !== expectedEventId)) {
      throw new AppError("GUEST_NOT_FOUND", `Guest ${guestId} not found`, 404);
    }
    const event = this.repos.openTrack.getEventById(guest.eventId);
    if (!event) {
      throw new AppError("EVENT_NOT_FOUND", `Open Track event ${guest.eventId} not found`, 404);
    }

    let targetRigId = rigId ?? guest.assignedRigId;
    if (!targetRigId) {
      const candidate = event.rigIds.find((id) => {
        const r = this.repos.rigs.getRigById(id);
        return r && !r.activeSessionId;
      });
      targetRigId = candidate ?? null;
    }
    if (!targetRigId) {
      throw new AppError("NO_RIG_ASSIGNED", "No rig assigned or available for guest", 409);
    }

    const targetRig = this.repos.rigs.getRigById(targetRigId);
    if (!targetRig) {
      throw new AppError("RIG_NOT_FOUND", `Rig ${targetRigId} not found`, 404);
    }

    const remainingMs =
      guest.remainingMs !== null && guest.remainingMs > 0
        ? guest.remainingMs
        : event.minutesPerGuest * 60_000;

    if (targetRig.activeSessionId) {
      const existingSession = this.repos.sessions.getSessionById(targetRig.activeSessionId);
      if (existingSession?.type === "open_track") {
        // Re-queue any guest currently displaced from targetRigId while preserving their remainingMs.
        const displacedRows = this.db
          .prepare(
            `SELECT id, event_id FROM open_track_guests
             WHERE assigned_rig_id = ? AND id != ? AND status IN ('assigned', 'racing', 'paused')`,
          )
          .all(targetRigId, guest.id) as Array<{ id: string; event_id: string }>;
        const displacedEvents = new Set<string>();
        for (const row of displacedRows) {
          const displacedGuest = this.repos.openTrack.getGuestById(row.id);
          const displacedEvent = this.repos.openTrack.getEventById(row.event_id);
          if (displacedGuest && displacedEvent) {
            const preservedMs = this.computeLiveRemainingMs(targetRig, displacedGuest, displacedEvent);
            this.repos.openTrack.updateGuest(displacedGuest.id, {
              status: "queued",
              assignedRigId: null,
              remainingMs: preservedMs,
            });
            if (row.event_id !== event.id) {
              displacedEvents.add(row.event_id);
            }
          }
        }
        this.coordinator.endSession(targetRigId, "open_track_replaced", false);
        for (const displacedEventId of displacedEvents) {
          this.broadcastQueueUpdated(displacedEventId);
        }
      } else if (targetRig.status !== "demo") {
        throw new AppError(
          "RIG_BUSY",
          `Rig ${targetRigId} is busy in another active session`,
          409,
        );
      }
    }

    const launched = this.coordinator.launchSession({
      type: "open_track",
      mode: event.mode === "traffic" ? "traffic" : "hotlap",
      sim: event.sim,
      trackSlug: event.trackSlug,
      carSlug: event.carSlug,
      durationMinutes: Math.max(1, Math.ceil(remainingMs / 60_000)),
      durationMsOverride: remainingMs,
      title: `${event.name} — ${guest.guestName}`,
      startClockWhenReady: false,
      trafficConfig:
        event.mode === "traffic"
          ? TrafficConfigSchema.parse({ enabled: true, density: "medium", lives: event.lives ?? 3 })
          : null,
      rigAssignments: [
        {
          rigId: targetRigId,
          driverId: guest.driverId,
          carSlug: event.carSlug,
        },
      ],
      source: "staff",
    });

    if (event.status === "draft") {
      this.repos.openTrack.updateEvent(event.id, {
        status: "active",
        startedAt: event.startedAt ?? this.nowIso(),
      });
    }

    const updatedGuest = this.repos.openTrack.updateGuest(guest.id, {
      status: "racing",
      assignedRigId: targetRigId,
      remainingMs,
    })!;

    this.broadcastQueueUpdated(event.id);
    return {
      guest: updatedGuest,
      rig: launched.rigs[0]!,
      sessionId: launched.session.id,
    };
  }

  addTime(
    rigId: string,
    addSeconds: number,
    eventId?: string,
  ): { rig: RigRecord; guest: OpenTrackGuestRecord | null; remainingMs: number | null } {
    if (!Number.isInteger(addSeconds) || addSeconds <= 0) {
      throw new AppError("INVALID_SECONDS", "addSeconds must be a positive integer", 400);
    }
    const event = this.findEventByIdOrRig(rigId, eventId);
    let rig = this.repos.rigs.getRigById(rigId);
    if (!rig) {
      throw new AppError("RIG_NOT_FOUND", `Rig ${rigId} not found`, 404);
    }

    const guest = this.findActiveGuestOnRig(event.id, rigId);
    if (rig.activeSessionId && (rig.status === "running" || rig.status === "paused")) {
      rig = this.coordinator.extendSession(rigId, addSeconds);
    }

    let updatedGuest: OpenTrackGuestRecord | null = null;
    let remainingMs: number | null = null;
    if (guest) {
      if (rig.activeSessionId && rig.status === "running" && rig.clockEndsAt) {
        remainingMs = Math.max(0, Date.parse(rig.clockEndsAt) - this.now());
      } else if (rig.activeSessionId && rig.status === "paused") {
        remainingMs = Math.max(0, rig.remainingMsOnPause ?? 0);
      } else {
        remainingMs = (guest.remainingMs ?? event.minutesPerGuest * 60_000) + addSeconds * 1000;
      }
      updatedGuest = this.repos.openTrack.updateGuest(guest.id, { remainingMs });
      this.broadcastQueueUpdated(event.id);
    }

    return { rig, guest: updatedGuest, remainingMs };
  }

  pauseRig(
    rigId: string,
    eventId?: string,
  ): { rig: RigRecord; guest: OpenTrackGuestRecord | null; remainingMs: number } {
    const event = this.findEventByIdOrRig(rigId, eventId);
    let rig = this.repos.rigs.getRigById(rigId);
    if (!rig) {
      throw new AppError("RIG_NOT_FOUND", `Rig ${rigId} not found`, 404);
    }
    const guest = this.findActiveGuestOnRig(event.id, rigId);

    const remainingMs =
      rig.status === "running" && rig.clockEndsAt
        ? Math.max(0, Date.parse(rig.clockEndsAt) - this.now())
        : rig.status === "paused"
          ? Math.max(0, rig.remainingMsOnPause ?? 0)
          : Math.max(0, guest?.remainingMs ?? event.minutesPerGuest * 60_000);

    if (rig.status === "running") {
      rig = this.coordinator.pauseRig(rigId, "open_track_pause");
      if (rig.remainingMsOnPause !== remainingMs) {
        rig = this.repos.rigs.updateRig(rigId, { remainingMsOnPause: remainingMs })!;
        this.coordinator.broadcastRigUpdated(rig);
      }
    }

    let updatedGuest: OpenTrackGuestRecord | null = null;
    if (guest) {
      updatedGuest = this.repos.openTrack.updateGuest(guest.id, {
        status: "paused",
        assignedRigId: rigId,
        remainingMs,
      });
      this.broadcastQueueUpdated(event.id);
    }

    return { rig, guest: updatedGuest, remainingMs };
  }

  resumeRig(
    rigId: string,
    eventId?: string,
  ): { rig: RigRecord; guest: OpenTrackGuestRecord | null } {
    const event = this.findEventByIdOrRig(rigId, eventId);
    let rig = this.repos.rigs.getRigById(rigId);
    if (!rig) {
      throw new AppError("RIG_NOT_FOUND", `Rig ${rigId} not found`, 404);
    }
    const guest = this.findActiveGuestOnRig(event.id, rigId);

    if (rig.status === "paused") {
      rig = this.coordinator.resumeRig(rigId);
    }

    let updatedGuest: OpenTrackGuestRecord | null = null;
    if (guest) {
      const remainingMs =
        rig.status === "running" && rig.clockEndsAt
          ? Math.max(0, Date.parse(rig.clockEndsAt) - this.now())
          : guest.remainingMs;
      updatedGuest = this.repos.openTrack.updateGuest(guest.id, {
        status: "racing",
        assignedRigId: rigId,
        remainingMs,
      });
      this.broadcastQueueUpdated(event.id);
    }

    return { rig, guest: updatedGuest };
  }

  moveGuestRig(
    guestId: string,
    targetRigId: string,
    expectedEventId?: string,
  ): { guest: OpenTrackGuestRecord; rig: RigRecord; remainingMs: number } {
    const guest = this.repos.openTrack.getGuestById(guestId);
    if (!guest || (expectedEventId && guest.eventId !== expectedEventId)) {
      throw new AppError("GUEST_NOT_FOUND", `Guest ${guestId} not found`, 404);
    }
    const event = this.repos.openTrack.getEventById(guest.eventId);
    if (!event) {
      throw new AppError("EVENT_NOT_FOUND", `Open Track event ${guest.eventId} not found`, 404);
    }
    const targetRig = this.repos.rigs.getRigById(targetRigId);
    if (!targetRig) {
      throw new AppError("RIG_NOT_FOUND", `Rig ${targetRigId} not found`, 404);
    }

    const sourceRig = guest.assignedRigId ? this.repos.rigs.getRigById(guest.assignedRigId) : null;
    const remainingMs = this.computeLiveRemainingMs(sourceRig, guest, event);

    if (guest.assignedRigId === targetRigId) {
      return { guest, rig: targetRig, remainingMs };
    }

    if (
      targetRig.activeSessionId &&
      (targetRig.status === "waiting_start" ||
        targetRig.status === "running" ||
        targetRig.status === "paused")
    ) {
      throw new AppError("RIG_BUSY", `Target rig ${targetRigId} is already busy`, 409);
    }

    const wasPaused = sourceRig?.status === "paused" || guest.status === "paused";
    const wasRunning = sourceRig?.status === "running" || guest.status === "racing";

    if (sourceRig?.activeSessionId) {
      this.coordinator.endSession(sourceRig.id, "moved_rig", false);
    }

    let nextRig = targetRig;
    let nextStatus: OpenTrackGuestRecord["status"] = "assigned";

    if (wasRunning || wasPaused) {
      const launched = this.coordinator.launchSession({
        type: "open_track",
        mode: event.mode === "traffic" ? "traffic" : "hotlap",
        sim: event.sim,
        trackSlug: event.trackSlug,
        carSlug: event.carSlug,
        durationMinutes: Math.max(1, Math.ceil(Math.max(1, remainingMs) / 60_000)),
        durationMsOverride: Math.max(1, remainingMs),
        title: `${event.name} — ${guest.guestName}`,
        startClockWhenReady: false,
        trafficConfig:
          event.mode === "traffic"
            ? TrafficConfigSchema.parse({ enabled: true, density: "medium", lives: event.lives ?? 3 })
            : null,
        rigAssignments: [
          {
            rigId: targetRigId,
            driverId: guest.driverId,
            carSlug: event.carSlug,
          },
        ],
        source: "staff",
      });
      nextRig = launched.rigs[0]!;

      if (wasPaused) {
        nextRig = this.coordinator.pauseRig(targetRigId, "moved_rig_paused");
        // Guarantee exact millisecond preservation with zero clock-tick drift.
        nextRig = this.repos.rigs.updateRig(targetRigId, {
          remainingMsOnPause: remainingMs,
        })!;
        this.coordinator.broadcastRigUpdated(nextRig);
        nextStatus = "paused";
      } else {
        const exactEndsAt = new Date(this.now() + remainingMs).toISOString();
        if (nextRig.clockEndsAt !== exactEndsAt) {
          nextRig = this.repos.rigs.updateRig(targetRigId, {
            clockEndsAt: exactEndsAt,
          })!;
          this.coordinator.broadcastRigUpdated(nextRig);
        }
        nextStatus = "racing";
      }
    }

    const updatedGuest = this.repos.openTrack.updateGuest(guest.id, {
      status: nextStatus,
      assignedRigId: targetRigId,
      remainingMs,
    })!;

    this.broadcastQueueUpdated(event.id);
    return { guest: updatedGuest, rig: nextRig, remainingMs };
  }

  sendAgain(guestId: string, expectedEventId?: string): OpenTrackGuestRecord {
    const guest = this.repos.openTrack.getGuestById(guestId);
    if (!guest || (expectedEventId && guest.eventId !== expectedEventId)) {
      throw new AppError("GUEST_NOT_FOUND", `Guest ${guestId} not found`, 404);
    }
    const event = this.repos.openTrack.getEventById(guest.eventId);
    if (!event) {
      throw new AppError("EVENT_NOT_FOUND", `Open Track event ${guest.eventId} not found`, 404);
    }

    if (guest.assignedRigId) {
      const rig = this.repos.rigs.getRigById(guest.assignedRigId);
      if (rig?.activeSessionId) {
        this.coordinator.endSession(rig.id, "open_track_requeued", true);
      }
    }

    const allGuests = this.repos.openTrack.listGuests(event.id);
    const maxOrder = allGuests.reduce((max, g) => Math.max(max, g.queueOrder), -1);

    const updated = this.repos.openTrack.updateGuest(guest.id, {
      status: "queued",
      assignedRigId: null,
      remainingMs: event.minutesPerGuest * 60_000,
      queueOrder: maxOrder + 1,
    })!;

    this.broadcastQueueUpdated(event.id);
    return updated;
  }

  handleLapCompleted(lap: LapRecord): void {
    if (!lap.isValid || !lap.driverId) return;

    const rows = this.db
      .prepare("SELECT id, event_id, best_lap_ms FROM open_track_guests WHERE driver_id = ?")
      .all(lap.driverId) as Array<{
      id: string;
      event_id: string;
      best_lap_ms: number | null;
    }>;

    const touchedEvents = new Set<string>();
    for (const row of rows) {
      if (row.best_lap_ms === null || lap.lapTimeMs < row.best_lap_ms) {
        this.repos.openTrack.updateGuest(row.id, { bestLapMs: lap.lapTimeMs });
        touchedEvents.add(row.event_id);
      }
    }

    for (const eventId of touchedEvents) {
      this.broadcastQueueUpdated(eventId);
      const event = this.repos.openTrack.getEventById(eventId);
      if (event?.leaderboardSlug) {
        const board = this.repos.leaderboards.getBoardBySlug(event.leaderboardSlug);
        if (board) {
          broadcastLeaderboardInvalidation(this.wsHub, this.repos.leaderboards, {
            leaderboardIds: [board.id],
            sim: event.sim,
            trackSlug: event.trackSlug,
            carSlug: event.carSlug,
          });
        }
      }
    }
  }

  handleLapUpdated(lap: LapRecord, previous?: LapRecord): void {
    const driverIds = new Set<string>();
    if (lap.driverId) driverIds.add(lap.driverId);
    if (previous?.driverId) driverIds.add(previous.driverId);
    if (driverIds.size === 0) return;

    const touchedEvents = new Set<string>();
    for (const driverId of driverIds) {
      const guestRows = this.db
        .prepare("SELECT id, event_id FROM open_track_guests WHERE driver_id = ?")
        .all(driverId) as Array<{ id: string; event_id: string }>;

      if (guestRows.length === 0) continue;

      const validLaps = this.repos.laps.listLaps({ driverId, isValid: true });
      const bestLapMs =
        validLaps.length > 0
          ? validLaps.reduce((min, l) => Math.min(min, l.lapTimeMs), Infinity)
          : null;

      for (const row of guestRows) {
        this.repos.openTrack.updateGuest(row.id, { bestLapMs });
        touchedEvents.add(row.event_id);
      }
    }

    for (const eventId of touchedEvents) {
      this.broadcastQueueUpdated(eventId);
    }
  }

  handleTrafficEvent(event: TrafficScoreEvent): void {
    const runs = this.repos.traffic.listRuns({ sessionId: event.sessionId, rigId: event.rigId });
    const run = runs[0];
    const driverId = run?.driverId ?? this.repos.rigs.getRigById(event.rigId)?.activeDriverId ?? null;
    if (!driverId) return;

    const rows = this.db
      .prepare(
        "SELECT id, event_id, best_traffic_score FROM open_track_guests WHERE driver_id = ?",
      )
      .all(driverId) as Array<{
      id: string;
      event_id: string;
      best_traffic_score: number | null;
    }>;

    const touchedEvents = new Set<string>();
    for (const row of rows) {
      if (row.best_traffic_score === null || event.totalScore > row.best_traffic_score) {
        this.repos.openTrack.updateGuest(row.id, { bestTrafficScore: event.totalScore });
        touchedEvents.add(row.event_id);
      }
    }

    for (const eventId of touchedEvents) {
      this.broadcastQueueUpdated(eventId);
    }
  }
}
