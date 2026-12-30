/**
 * Copyright (c) 2026 JBC Software Development LLC & OpenPit Contributors
 * SPDX-License-Identifier: MIT
 */
import { randomUUID } from "node:crypto";
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { z } from "zod";
import { toPublicDriver } from "@openpit/protocol";
import { requireStaff } from "../auth/plugin.js";
import { AppError } from "../errors.js";
import {
  clampPagination,
  slugify,
  uniqueConstraintError,
} from "../services/leaderboard-events.js";
import type { VenueServerRepos } from "../types.js";

const CreateOrganizationBodySchema = z.object({
  name: z.string().trim().min(1).max(120),
  slug: z.string().trim().min(1).max(80).optional(),
  color: z.string().trim().max(32).nullable().optional(),
});

const CreateDriverBodySchema = z.object({
  displayName: z.string().trim().min(1).max(120),
  handle: z.string().trim().min(1).max(64).optional(),
  passportId: z.string().trim().min(1).max(120).nullable().optional(),
  organizationId: z.string().min(1).nullable().optional(),
  email: z.string().email().nullable().optional(),
  phone: z.string().trim().max(40).nullable().optional(),
  tags: z.array(z.string()).default([]),
  isEventGuest: z.boolean().default(false),
});

const UpdateDriverBodySchema = CreateDriverBodySchema.partial();

const CreateSignupFormBodySchema = z.object({
  slug: z.string().trim().min(1).max(80),
  title: z.string().trim().min(1).max(120),
  intro: z.string().max(2000).nullable().optional(),
  imageUrl: z.string().max(500).nullable().optional(),
  waiverText: z.string().min(1).max(20_000),
  waiverVersion: z.string().trim().min(1).max(40),
  fields: z.array(z.unknown()).default([]),
  defaultTags: z.array(z.string()).default([]),
  sponsorName: z.string().trim().max(120).nullable().optional(),
  active: z.boolean().default(true),
});

const UpdateSignupFormBodySchema = CreateSignupFormBodySchema.omit({ slug: true }).partial();

const PublicFormSubmitBodySchema = z.object({
  displayName: z.string().trim().min(1).max(120),
  handle: z.string().trim().min(1).max(64).optional(),
  email: z
    .union([z.string().email(), z.literal("")])
    .nullable()
    .optional(),
  phone: z.string().trim().max(40).nullable().optional(),
  passportId: z.string().trim().min(1).max(120).nullable().optional(),
  organizationSlug: z.string().trim().min(1).max(80).optional(),
  waiverAccepted: z.literal(true),
  waiverVersion: z.string().trim().min(1).max(40).optional(),
  answers: z.record(z.unknown()).default({}),
  sponsorOptIn: z.boolean().default(false),
});

export function registerDriverRoutes(
  app: FastifyInstance,
  deps: {
    repos: Pick<VenueServerRepos, "drivers">;
    now: () => number;
  },
): void {
  const { repos, now } = deps;

  const getPublicDriverHandler = async (request: FastifyRequest, reply: FastifyReply) => {
    const params = request.params as { publicId?: string; id?: string };
    const publicId = params.publicId ?? params.id ?? "";
    const driver = repos.drivers.getDriverByPublicId(publicId);
    if (!driver) return reply.code(404).send({ error: "Driver not found" });
    return { driver: toPublicDriver(driver) };
  };

  // STRICT zero-PII public driver profile endpoints
  app.get("/api/v1/public/drivers/:publicId", getPublicDriverHandler);
  app.get("/api/v1/drivers/public/:id", getPublicDriverHandler);

  // PUBLIC QR sign-up forms
  app.get("/api/v1/public/forms/:slug", async (request, reply) => {
    const { slug } = request.params as { slug: string };
    const form = repos.drivers.getSignupFormBySlug(slug);
    if (!form || !form.active) {
      return reply.code(404).send({ error: "Sign-up form not found" });
    }
    return {
      form: {
        id: form.id,
        slug: form.slug,
        title: form.title,
        intro: form.intro,
        imageUrl: form.imageUrl,
        waiverText: form.waiverText,
        waiverVersion: form.waiverVersion,
        fields: form.fields,
        sponsorName: form.sponsorName,
        active: form.active,
      },
    };
  });

  app.post("/api/v1/public/forms/:slug/submit", async (request, reply) => {
    const { slug } = request.params as { slug: string };
    const form = repos.drivers.getSignupFormBySlug(slug);
    if (!form || !form.active) {
      return reply.code(404).send({ error: "Sign-up form not found" });
    }

    const body = PublicFormSubmitBodySchema.parse(request.body);
    if (body.waiverVersion && body.waiverVersion !== form.waiverVersion) {
      throw new AppError(
        "WAIVER_VERSION_MISMATCH",
        `Form waiver version is "${form.waiverVersion}", please reload and re-accept`,
        409,
      );
    }

    const nowIso = new Date(now()).toISOString();
    const org = body.organizationSlug
      ? repos.drivers.getOrganizationBySlug(body.organizationSlug)
      : null;
    const handle = body.handle
      ? body.handle.trim()
      : `${slugify(body.displayName, "driver").slice(0, 32)}_${randomUUID().slice(0, 6)}`;
    const email = body.email && body.email.length > 0 ? body.email : null;
    const tags = [...new Set(form.defaultTags)];

    let driver;
    try {
      driver = repos.drivers.createDriver({
        displayName: body.displayName,
        handle,
        passportId: body.passportId ?? null,
        organizationId: org?.id ?? null,
        email,
        phone: body.phone ?? null,
        // Always persist the exact server-side waiver consent text, never client-supplied text.
        waiverSignedAt: nowIso,
        waiverVersion: form.waiverVersion,
        waiverConsentText: form.waiverText,
        tags,
        isEventGuest: false,
        createdAt: nowIso,
      });
    } catch (err) {
      if (uniqueConstraintError(err)) {
        throw new AppError("HANDLE_EXISTS", `Handle "${handle}" is already taken`, 409);
      }
      throw err;
    }

    const submission = repos.drivers.createWaiverSubmission({
      formId: form.id,
      driverId: driver.id,
      answers: body.answers,
      consentText: form.waiverText,
      waiverVersion: form.waiverVersion,
      sponsorOptIn: body.sponsorOptIn,
      submittedAt: nowIso,
    });

    // Zero-PII public response
    return reply.code(201).send({
      submissionId: submission.id,
      waiverVersion: submission.waiverVersion,
      sponsorOptIn: submission.sponsorOptIn,
      submittedAt: submission.submittedAt,
      driver: toPublicDriver(driver),
    });
  });

  // Staff CRUD: Organizations
  app.get("/api/v1/organizations", { preHandler: requireStaff }, async () => {
    return { organizations: repos.drivers.listOrganizations() };
  });

  app.post("/api/v1/organizations", { preHandler: requireStaff }, async (request, reply) => {
    const body = CreateOrganizationBodySchema.parse(request.body);
    try {
      const org = repos.drivers.createOrganization({
        name: body.name,
        slug: slugify(body.slug ?? body.name, "org"),
        color: body.color ?? null,
        createdAt: new Date(now()).toISOString(),
      });
      return reply.code(201).send({ organization: org });
    } catch (err) {
      if (uniqueConstraintError(err)) {
        throw new AppError("ORGANIZATION_EXISTS", "Organization name or slug already exists", 409);
      }
      throw err;
    }
  });

  // Staff CRUD: Drivers
  app.get("/api/v1/drivers", { preHandler: requireStaff }, async (request) => {
    const query = (request.query ?? {}) as Record<string, unknown>;
    const organizationId =
      typeof query.organizationId === "string" && query.organizationId.trim()
        ? query.organizationId.trim()
        : undefined;
    const search =
      typeof query.search === "string" && query.search.trim() ? query.search.trim() : undefined;
    const isEventGuest =
      query.isEventGuest === "true"
        ? true
        : query.isEventGuest === "false"
          ? false
          : undefined;
    const { limit, offset } = clampPagination(query, { limit: 100, maxLimit: 500 });
    const all = repos.drivers.listDrivers({ organizationId, isEventGuest, search });
    return {
      drivers: all.slice(offset, offset + limit),
      total: all.length,
      limit,
      offset,
    };
  });

  app.get("/api/v1/drivers/:id", { preHandler: requireStaff }, async (request, reply) => {
    const { id } = request.params as { id: string };
    const driver = repos.drivers.getDriverById(id);
    if (!driver) return reply.code(404).send({ error: "Driver not found" });
    return { driver };
  });

  app.post("/api/v1/drivers", { preHandler: requireStaff }, async (request, reply) => {
    const body = CreateDriverBodySchema.parse(request.body);
    const handle =
      body.handle ?? `${slugify(body.displayName, "driver").slice(0, 32)}_${randomUUID().slice(0, 6)}`;
    try {
      const driver = repos.drivers.createDriver({
        ...body,
        handle,
        createdAt: new Date(now()).toISOString(),
      });
      return reply.code(201).send({ driver });
    } catch (err) {
      if (uniqueConstraintError(err)) {
        throw new AppError("HANDLE_EXISTS", `Handle "${handle}" already exists`, 409);
      }
      throw err;
    }
  });

  app.patch("/api/v1/drivers/:id", { preHandler: requireStaff }, async (request, reply) => {
    const { id } = request.params as { id: string };
    const body = UpdateDriverBodySchema.parse(request.body);
    try {
      const driver = repos.drivers.updateDriver(id, body);
      if (!driver) return reply.code(404).send({ error: "Driver not found" });
      return { driver };
    } catch (err) {
      if (uniqueConstraintError(err)) {
        throw new AppError("HANDLE_EXISTS", "Handle already exists", 409);
      }
      throw err;
    }
  });

  app.delete("/api/v1/drivers/:id", { preHandler: requireStaff }, async (request, reply) => {
    const { id } = request.params as { id: string };
    if (!repos.drivers.deleteDriver(id)) {
      return reply.code(404).send({ error: "Driver not found" });
    }
    return { ok: true };
  });

  // Staff CRUD: Sign-up forms & sponsor CSV export
  app.get("/api/v1/forms/sponsors.csv", { preHandler: requireStaff }, async (request, reply) => {
    const query = (request.query ?? {}) as Record<string, unknown>;
    const formId =
      typeof query.formId === "string" && query.formId.trim() ? query.formId.trim() : undefined;
    const csv = repos.drivers.exportSponsorOptInCsv(formId);
    return reply
      .header("Content-Type", "text/csv; charset=utf-8")
      .header("Content-Disposition", 'attachment; filename="sponsor-opt-ins.csv"')
      .send(csv);
  });

  app.get("/api/v1/forms", { preHandler: requireStaff }, async (request) => {
    const query = (request.query ?? {}) as Record<string, unknown>;
    const activeOnly = query.activeOnly === "true";
    return { forms: repos.drivers.listSignupForms(activeOnly) };
  });

  app.post("/api/v1/forms", { preHandler: requireStaff }, async (request, reply) => {
    const body = CreateSignupFormBodySchema.parse(request.body);
    const normalizedSlug = slugify(body.slug, "form");
    try {
      const form = repos.drivers.createSignupForm({
        ...body,
        slug: normalizedSlug,
        createdAt: new Date(now()).toISOString(),
      });
      return reply.code(201).send({ form });
    } catch (err) {
      if (uniqueConstraintError(err)) {
        throw new AppError("SLUG_EXISTS", `Form slug "${normalizedSlug}" already exists`, 409);
      }
      throw err;
    }
  });

  app.patch("/api/v1/forms/:id", { preHandler: requireStaff }, async (request, reply) => {
    const { id } = request.params as { id: string };
    const body = UpdateSignupFormBodySchema.parse(request.body);
    const form = repos.drivers.updateSignupForm(id, body);
    if (!form) return reply.code(404).send({ error: "Sign-up form not found" });
    return { form };
  });

  app.get(
    "/api/v1/forms/:id/submissions",
    { preHandler: requireStaff },
    async (request, reply) => {
      const { id } = request.params as { id: string };
      if (!repos.drivers.getSignupFormById(id)) {
        return reply.code(404).send({ error: "Sign-up form not found" });
      }
      const query = (request.query ?? {}) as Record<string, unknown>;
      const sponsorOptInOnly = query.sponsorOptInOnly === "true";
      const { limit, offset } = clampPagination(query, { limit: 100, maxLimit: 500 });
      const all = repos.drivers.listWaiverSubmissions({ formId: id, sponsorOptInOnly });
      return {
        submissions: all.slice(offset, offset + limit),
        total: all.length,
        limit,
        offset,
      };
    },
  );

  app.get(
    "/api/v1/forms/:id/sponsors.csv",
    { preHandler: requireStaff },
    async (request, reply) => {
      const { id } = request.params as { id: string };
      if (!repos.drivers.getSignupFormById(id)) {
        return reply.code(404).send({ error: "Sign-up form not found" });
      }
      const csv = repos.drivers.exportSponsorOptInCsv(id);
      return reply
        .header("Content-Type", "text/csv; charset=utf-8")
        .header("Content-Disposition", `attachment; filename="sponsor-opt-ins-${id}.csv"`)
        .send(csv);
    },
  );
}
