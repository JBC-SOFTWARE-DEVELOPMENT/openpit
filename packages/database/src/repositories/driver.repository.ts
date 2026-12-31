/**
 * Copyright (c) 2026 JBC Software Development LLC & OpenPit Contributors
 * SPDX-License-Identifier: MIT
 */
import type { DatabaseSync, SQLInputValue } from "node:sqlite";
import { toPublicDriver, type PublicDriver } from "@openpit/protocol";
import { serializeCsv } from "../csv.js";
import {
  asRow,
  asRows,
  boolToInt,
  intToBool,
  newId,
  nowIso,
  parseJson,
  type SqlRow,
} from "../helpers.js";

export interface OrganizationRecord {
  id: string;
  name: string;
  slug: string;
  color: string | null;
  createdAt: string;
}

export interface CreateOrganizationInput {
  id?: string;
  name: string;
  slug: string;
  color?: string | null;
  createdAt?: string;
}

export interface DriverRecord {
  id: string;
  publicId: string;
  displayName: string;
  handle: string;
  passportId: string | null;
  organizationId: string | null;
  organizationName: string | null;
  email: string | null;
  phone: string | null;
  waiverSignedAt: string | null;
  waiverVersion: string | null;
  waiverConsentText: string | null;
  tags: string[];
  isEventGuest: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface CreateDriverInput {
  id?: string;
  publicId?: string;
  displayName: string;
  handle: string;
  passportId?: string | null;
  organizationId?: string | null;
  email?: string | null;
  phone?: string | null;
  waiverSignedAt?: string | null;
  waiverVersion?: string | null;
  waiverConsentText?: string | null;
  tags?: string[];
  isEventGuest?: boolean;
  createdAt?: string;
  updatedAt?: string;
}

export interface UpdateDriverInput {
  displayName?: string;
  handle?: string;
  passportId?: string | null;
  organizationId?: string | null;
  email?: string | null;
  phone?: string | null;
  waiverSignedAt?: string | null;
  waiverVersion?: string | null;
  waiverConsentText?: string | null;
  tags?: string[];
  isEventGuest?: boolean;
}

export interface SignupFormRecord {
  id: string;
  slug: string;
  title: string;
  intro: string | null;
  imageUrl: string | null;
  waiverText: string;
  waiverVersion: string;
  fields: unknown[];
  defaultTags: string[];
  sponsorName: string | null;
  active: boolean;
  createdAt: string;
}

export interface CreateSignupFormInput {
  id?: string;
  slug: string;
  title: string;
  intro?: string | null;
  imageUrl?: string | null;
  waiverText: string;
  waiverVersion: string;
  fields?: unknown[];
  defaultTags?: string[];
  sponsorName?: string | null;
  active?: boolean;
  createdAt?: string;
}

export interface UpdateSignupFormInput {
  title?: string;
  intro?: string | null;
  imageUrl?: string | null;
  waiverText?: string;
  waiverVersion?: string;
  fields?: unknown[];
  defaultTags?: string[];
  sponsorName?: string | null;
  active?: boolean;
}

export interface WaiverSubmissionRecord {
  id: string;
  formId: string;
  driverId: string;
  answers: Record<string, unknown>;
  consentText: string;
  waiverVersion: string;
  sponsorOptIn: boolean;
  submittedAt: string;
}

export interface CreateWaiverSubmissionInput {
  id?: string;
  formId: string;
  driverId: string;
  answers?: Record<string, unknown>;
  consentText: string;
  waiverVersion: string;
  sponsorOptIn?: boolean;
  submittedAt?: string;
}

function mapOrg(row: SqlRow): OrganizationRecord {
  return {
    id: String(row.id),
    name: String(row.name),
    slug: String(row.slug),
    color: (row.color as string | null) ?? null,
    createdAt: String(row.created_at),
  };
}

function mapDriver(row: SqlRow): DriverRecord {
  return {
    id: String(row.id),
    publicId: String(row.public_id),
    displayName: String(row.display_name),
    handle: String(row.handle),
    passportId: (row.passport_id as string | null) ?? null,
    organizationId: (row.organization_id as string | null) ?? null,
    organizationName: (row.organization_name as string | null) ?? null,
    email: (row.email as string | null) ?? null,
    phone: (row.phone as string | null) ?? null,
    waiverSignedAt: (row.waiver_signed_at as string | null) ?? null,
    waiverVersion: (row.waiver_version as string | null) ?? null,
    waiverConsentText: (row.waiver_consent_text as string | null) ?? null,
    tags: parseJson<string[]>(row.tags_json as string | null, []),
    isEventGuest: intToBool(row.is_event_guest),
    createdAt: String(row.created_at),
    updatedAt: String(row.updated_at),
  };
}

function mapSignupForm(row: SqlRow): SignupFormRecord {
  return {
    id: String(row.id),
    slug: String(row.slug),
    title: String(row.title),
    intro: (row.intro as string | null) ?? null,
    imageUrl: (row.image_url as string | null) ?? null,
    waiverText: String(row.waiver_text),
    waiverVersion: String(row.waiver_version),
    fields: parseJson<unknown[]>(row.fields_json as string | null, []),
    defaultTags: parseJson<string[]>(row.default_tags_json as string | null, []),
    sponsorName: (row.sponsor_name as string | null) ?? null,
    active: intToBool(row.active),
    createdAt: String(row.created_at),
  };
}

function mapWaiverSubmission(row: SqlRow): WaiverSubmissionRecord {
  return {
    id: String(row.id),
    formId: String(row.form_id),
    driverId: String(row.driver_id),
    answers: parseJson<Record<string, unknown>>(row.answers_json as string | null, {}),
    consentText: String(row.consent_text),
    waiverVersion: String(row.waiver_version),
    sponsorOptIn: intToBool(row.sponsor_opt_in),
    submittedAt: String(row.submitted_at),
  };
}

const DRIVER_SELECT = `
  SELECT d.*, o.name AS organization_name
  FROM drivers d
  LEFT JOIN organizations o ON o.id = d.organization_id
`;

export class DriverRepository {
  constructor(private readonly db: DatabaseSync) {}

  createOrganization(input: CreateOrganizationInput): OrganizationRecord {
    const id = input.id ?? newId();
    const createdAt = input.createdAt ?? nowIso();
    this.db
      .prepare(
        `INSERT INTO organizations (id, name, slug, color, created_at)
         VALUES (?, ?, ?, ?, ?)`,
      )
      .run(id, input.name, input.slug, input.color ?? null, createdAt);
    return this.getOrganizationById(id)!;
  }

  getOrganizationById(id: string): OrganizationRecord | null {
    const row = asRow(this.db.prepare("SELECT * FROM organizations WHERE id = ?").get(id));
    return row ? mapOrg(row) : null;
  }

  getOrganizationBySlug(slug: string): OrganizationRecord | null {
    const row = asRow(this.db.prepare("SELECT * FROM organizations WHERE slug = ?").get(slug));
    return row ? mapOrg(row) : null;
  }

  listOrganizations(): OrganizationRecord[] {
    return asRows(
      this.db.prepare("SELECT * FROM organizations ORDER BY name ASC").all(),
    ).map(mapOrg);
  }

  createDriver(input: CreateDriverInput): DriverRecord {
    const id = input.id ?? newId();
    const publicId = input.publicId ?? newId();
    const createdAt = input.createdAt ?? nowIso();
    const updatedAt = input.updatedAt ?? createdAt;

    this.db
      .prepare(
        `INSERT INTO drivers (
          id, public_id, display_name, handle, passport_id, organization_id,
          email, phone, waiver_signed_at, waiver_version, waiver_consent_text,
          tags_json, is_event_guest, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        id,
        publicId,
        input.displayName,
        input.handle,
        input.passportId ?? null,
        input.organizationId ?? null,
        input.email ?? null,
        input.phone ?? null,
        input.waiverSignedAt ?? null,
        input.waiverVersion ?? null,
        input.waiverConsentText ?? null,
        JSON.stringify(input.tags ?? []),
        boolToInt(input.isEventGuest ?? false),
        createdAt,
        updatedAt,
      );
    return this.getDriverById(id)!;
  }

  getDriverById(id: string): DriverRecord | null {
    const row = asRow(this.db.prepare(`${DRIVER_SELECT} WHERE d.id = ?`).get(id));
    return row ? mapDriver(row) : null;
  }

  getDriverByPublicId(publicId: string): DriverRecord | null {
    const row = asRow(
      this.db.prepare(`${DRIVER_SELECT} WHERE d.public_id = ?`).get(publicId),
    );
    return row ? mapDriver(row) : null;
  }

  getDriverByHandle(handle: string): DriverRecord | null {
    const row = asRow(
      this.db.prepare(`${DRIVER_SELECT} WHERE d.handle = ?`).get(handle),
    );
    return row ? mapDriver(row) : null;
  }

  getPublicDriverById(id: string): PublicDriver | null {
    const driver = this.getDriverById(id);
    return driver ? toPublicDriver(driver) : null;
  }

  getPublicDriverByPublicId(publicId: string): PublicDriver | null {
    const driver = this.getDriverByPublicId(publicId);
    return driver ? toPublicDriver(driver) : null;
  }

  listDrivers(options?: {
    organizationId?: string;
    isEventGuest?: boolean;
    search?: string;
  }): DriverRecord[] {
    const clauses: string[] = [];
    const params: SQLInputValue[] = [];

    if (options?.organizationId) {
      clauses.push("d.organization_id = ?");
      params.push(options.organizationId);
    }
    if (options?.isEventGuest !== undefined) {
      clauses.push("d.is_event_guest = ?");
      params.push(boolToInt(options.isEventGuest));
    }
    if (options?.search) {
      clauses.push("(d.display_name LIKE ? OR d.handle LIKE ?)");
      const like = `%${options.search}%`;
      params.push(like, like);
    }

    const where = clauses.length > 0 ? `WHERE ${clauses.join(" AND ")}` : "";
    return asRows(
      this.db
        .prepare(`${DRIVER_SELECT} ${where} ORDER BY d.display_name ASC`)
        .all(...params),
    ).map(mapDriver);
  }

  listPublicDrivers(options?: { organizationId?: string; search?: string }): PublicDriver[] {
    return this.listDrivers({
      organizationId: options?.organizationId,
      search: options?.search,
    }).map((driver) => toPublicDriver(driver));
  }

  updateDriver(id: string, patch: UpdateDriverInput): DriverRecord | null {
    const current = this.getDriverById(id);
    if (!current) return null;

    this.db
      .prepare(
        `UPDATE drivers SET
          display_name = ?,
          handle = ?,
          passport_id = ?,
          organization_id = ?,
          email = ?,
          phone = ?,
          waiver_signed_at = ?,
          waiver_version = ?,
          waiver_consent_text = ?,
          tags_json = ?,
          is_event_guest = ?,
          updated_at = ?
        WHERE id = ?`,
      )
      .run(
        patch.displayName ?? current.displayName,
        patch.handle ?? current.handle,
        patch.passportId !== undefined ? patch.passportId : current.passportId,
        patch.organizationId !== undefined ? patch.organizationId : current.organizationId,
        patch.email !== undefined ? patch.email : current.email,
        patch.phone !== undefined ? patch.phone : current.phone,
        patch.waiverSignedAt !== undefined ? patch.waiverSignedAt : current.waiverSignedAt,
        patch.waiverVersion !== undefined ? patch.waiverVersion : current.waiverVersion,
        patch.waiverConsentText !== undefined
          ? patch.waiverConsentText
          : current.waiverConsentText,
        JSON.stringify(patch.tags ?? current.tags),
        boolToInt(patch.isEventGuest ?? current.isEventGuest),
        nowIso(),
        id,
      );
    return this.getDriverById(id);
  }

  deleteDriver(id: string): boolean {
    return this.db.prepare("DELETE FROM drivers WHERE id = ?").run(id).changes > 0;
  }

  createSignupForm(input: CreateSignupFormInput): SignupFormRecord {
    const id = input.id ?? newId();
    const createdAt = input.createdAt ?? nowIso();
    this.db
      .prepare(
        `INSERT INTO signup_forms (
          id, slug, title, intro, image_url, waiver_text, waiver_version,
          fields_json, default_tags_json, sponsor_name, active, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        id,
        input.slug,
        input.title,
        input.intro ?? null,
        input.imageUrl ?? null,
        input.waiverText,
        input.waiverVersion,
        JSON.stringify(input.fields ?? []),
        JSON.stringify(input.defaultTags ?? []),
        input.sponsorName ?? null,
        boolToInt(input.active ?? true),
        createdAt,
      );
    return this.getSignupFormById(id)!;
  }

  getSignupFormById(id: string): SignupFormRecord | null {
    const row = asRow(this.db.prepare("SELECT * FROM signup_forms WHERE id = ?").get(id));
    return row ? mapSignupForm(row) : null;
  }

  getSignupFormBySlug(slug: string): SignupFormRecord | null {
    const row = asRow(this.db.prepare("SELECT * FROM signup_forms WHERE slug = ?").get(slug));
    return row ? mapSignupForm(row) : null;
  }

  listSignupForms(activeOnly = false): SignupFormRecord[] {
    if (activeOnly) {
      return asRows(
        this.db
          .prepare("SELECT * FROM signup_forms WHERE active = 1 ORDER BY created_at DESC")
          .all(),
      ).map(mapSignupForm);
    }
    return asRows(
      this.db.prepare("SELECT * FROM signup_forms ORDER BY created_at DESC").all(),
    ).map(mapSignupForm);
  }

  updateSignupForm(id: string, patch: UpdateSignupFormInput): SignupFormRecord | null {
    const current = this.getSignupFormById(id);
    if (!current) return null;

    this.db
      .prepare(
        `UPDATE signup_forms SET
          title = ?,
          intro = ?,
          image_url = ?,
          waiver_text = ?,
          waiver_version = ?,
          fields_json = ?,
          default_tags_json = ?,
          sponsor_name = ?,
          active = ?
        WHERE id = ?`,
      )
      .run(
        patch.title ?? current.title,
        patch.intro !== undefined ? patch.intro : current.intro,
        patch.imageUrl !== undefined ? patch.imageUrl : current.imageUrl,
        patch.waiverText ?? current.waiverText,
        patch.waiverVersion ?? current.waiverVersion,
        JSON.stringify(patch.fields ?? current.fields),
        JSON.stringify(patch.defaultTags ?? current.defaultTags),
        patch.sponsorName !== undefined ? patch.sponsorName : current.sponsorName,
        boolToInt(patch.active ?? current.active),
        id,
      );
    return this.getSignupFormById(id);
  }

  createWaiverSubmission(input: CreateWaiverSubmissionInput): WaiverSubmissionRecord {
    const id = input.id ?? newId();
    const submittedAt = input.submittedAt ?? nowIso();
    this.db
      .prepare(
        `INSERT INTO waiver_submissions (
          id, form_id, driver_id, answers_json, consent_text, waiver_version,
          sponsor_opt_in, submitted_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        id,
        input.formId,
        input.driverId,
        JSON.stringify(input.answers ?? {}),
        input.consentText,
        input.waiverVersion,
        boolToInt(input.sponsorOptIn ?? false),
        submittedAt,
      );
    const row = asRow(this.db.prepare("SELECT * FROM waiver_submissions WHERE id = ?").get(id));
    return mapWaiverSubmission(row!);
  }

  listWaiverSubmissions(filter?: {
    formId?: string;
    driverId?: string;
    sponsorOptInOnly?: boolean;
  }): WaiverSubmissionRecord[] {
    const clauses: string[] = [];
    const params: SQLInputValue[] = [];
    if (filter?.formId) {
      clauses.push("form_id = ?");
      params.push(filter.formId);
    }
    if (filter?.driverId) {
      clauses.push("driver_id = ?");
      params.push(filter.driverId);
    }
    if (filter?.sponsorOptInOnly) {
      clauses.push("sponsor_opt_in = 1");
    }
    const where = clauses.length > 0 ? `WHERE ${clauses.join(" AND ")}` : "";
    return asRows(
      this.db
        .prepare(`SELECT * FROM waiver_submissions ${where} ORDER BY submitted_at DESC`)
        .all(...params),
    ).map(mapWaiverSubmission);
  }

  exportSponsorOptInCsv(formId?: string): string {
    const params: SQLInputValue[] = [];
    const formClause = formId ? "AND ws.form_id = ?" : "";
    if (formId) params.push(formId);

    const rows = asRows(
      this.db
        .prepare(
          `SELECT
            f.title AS form_title,
            f.sponsor_name AS sponsor_name,
            d.display_name AS display_name,
            d.handle AS handle,
            d.email AS email,
            d.phone AS phone,
            ws.waiver_version AS waiver_version,
            ws.submitted_at AS submitted_at
           FROM waiver_submissions ws
           INNER JOIN signup_forms f ON f.id = ws.form_id
           INNER JOIN drivers d ON d.id = ws.driver_id
           WHERE ws.sponsor_opt_in = 1 ${formClause}
           ORDER BY ws.submitted_at DESC`,
        )
        .all(...params),
    );

    return serializeCsv(
      [
        "form_title",
        "sponsor_name",
        "display_name",
        "handle",
        "email",
        "phone",
        "waiver_version",
        "submitted_at",
      ],
      rows.map((r) => [
        r.form_title as string | null,
        r.sponsor_name as string | null,
        r.display_name as string | null,
        r.handle as string | null,
        r.email as string | null,
        r.phone as string | null,
        r.waiver_version as string | null,
        r.submitted_at as string | null,
      ]),
    );
  }
}
