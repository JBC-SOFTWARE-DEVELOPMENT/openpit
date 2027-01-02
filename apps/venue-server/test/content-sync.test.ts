/**
 * Copyright (c) 2026 JBC Software Development LLC & OpenPit Contributors
 * SPDX-License-Identifier: MIT
 */
import { createHash } from "node:crypto";
import { mkdtempSync, mkdirSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { createVenueServer, type VenueServerInstance } from "../src/app.js";

let server: VenueServerInstance | null = null;
const tempDirs: string[] = [];

function makeTempDir(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

function sha256(buf: Buffer | string): string {
  return createHash("sha256").update(buf).digest("hex");
}

afterEach(async () => {
  if (server) {
    await server.close();
    server = null;
  }
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!;
    rmSync(dir, { recursive: true, force: true });
  }
});

async function setupRigAuth(srv: VenueServerInstance): Promise<{ adminCookie: string; rigToken: string }> {
  const reg = await srv.app.inject({
    method: "POST",
    url: "/api/v1/auth/setup",
    payload: { username: "admin", password: "AdminPassword123!" },
  });
  expect(reg.statusCode).toBe(201);
  const setCookie = reg.headers["set-cookie"];
  const cookieList = Array.isArray(setCookie) ? setCookie : setCookie ? [setCookie] : [];
  const adminCookie = cookieList.find((c) => c.startsWith("openpit_session="))!.split(";")[0]!;

  const rigRes = await srv.app.inject({
    method: "POST",
    url: "/api/v1/rigs",
    headers: { cookie: adminCookie },
    payload: { id: "rig-1", name: "Rig 01", number: 1, zone: "main" },
  });
  expect(rigRes.statusCode).toBe(201);
  const body = rigRes.json() as { rigToken: string };
  return { adminCookie, rigToken: body.rigToken };
}

describe("LAN Content Sync routes & service", () => {
  it("reports disabled cleanly when contentDir is not configured and rejects anonymous requests", async () => {
    server = await createVenueServer({ dbPath: ":memory:" });
    const { rigToken } = await setupRigAuth(server);

    const anonRes = await server.app.inject({
      method: "GET",
      url: "/api/v1/content/manifest",
    });
    expect(anonRes.statusCode).toBe(401);

    const manifestRes = await server.app.inject({
      method: "GET",
      url: "/api/v1/content/manifest",
      headers: { "x-rig-token": rigToken },
    });
    expect(manifestRes.statusCode).toBe(200);
    expect(manifestRes.json()).toEqual({ enabled: false, manifest: null });

    const planRes = await server.app.inject({
      method: "POST",
      url: "/api/v1/content/plan",
      headers: { "x-rig-token": rigToken },
      payload: { entries: [] },
    });
    expect(planRes.statusCode).toBe(503);

    const chunkRes = await server.app.inject({
      method: "GET",
      url: "/api/v1/content/chunk?category=car&path=a.txt&offset=0&length=16",
      headers: { "x-rig-token": rigToken },
    });
    expect(chunkRes.statusCode).toBe(503);
  });

  it("scans car/track/csp/app, ignores symlinks and dotfiles, diffs manifests, and streams verified chunks", async () => {
    const contentDir = makeTempDir("openpit-content-");
    const outsideDir = makeTempDir("openpit-outside-");
    writeFileSync(join(outsideDir, "secret.txt"), "top-secret");

    mkdirSync(join(contentDir, "car", "gt3_ferrari"), { recursive: true });
    mkdirSync(join(contentDir, "track", "monza"), { recursive: true });
    mkdirSync(join(contentDir, "csp"), { recursive: true });

    const carPayload = Buffer.from("0123456789abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ");
    const trackPayload = Buffer.from("monza-track-layout-v2");
    writeFileSync(join(contentDir, "car", "gt3_ferrari", "data.acd"), carPayload);
    writeFileSync(join(contentDir, "track", "monza", "models.ini"), trackPayload);
    writeFileSync(join(contentDir, "car", "gt3_ferrari", ".hidden"), "ignored");
    writeFileSync(join(contentDir, "car", "gt3_ferrari", "partial.openpit.tmp"), "ignored");
    symlinkSync(join(outsideDir, "secret.txt"), join(contentDir, "car", "escape.txt"));

    server = await createVenueServer({ dbPath: ":memory:", contentDir });
    const { rigToken } = await setupRigAuth(server);

    // 1. Manifest lists only valid regular files
    const manifestRes = await server.app.inject({
      method: "GET",
      url: "/api/v1/content/manifest",
      headers: { "x-rig-token": rigToken },
    });
    expect(manifestRes.statusCode).toBe(200);
    const manifestBody = manifestRes.json() as {
      enabled: boolean;
      manifest: {
        manifestHash: string;
        entries: Array<{ category: string; path: string; sizeBytes: number; sha256: string }>;
      };
    };
    expect(manifestBody.enabled).toBe(true);
    expect(manifestBody.manifest.entries).toEqual([
      {
        category: "car",
        path: "gt3_ferrari/data.acd",
        sizeBytes: carPayload.length,
        sha256: sha256(carPayload),
      },
      {
        category: "track",
        path: "monza/models.ini",
        sizeBytes: trackPayload.length,
        sha256: sha256(trackPayload),
      },
    ]);

    // 2. Plan delta: rig already has unchanged track, has stale/removed car, missing ferrari
    const planRes = await server.app.inject({
      method: "POST",
      url: "/api/v1/content/plan",
      headers: { "x-rig-token": rigToken },
      payload: {
        chunkSizeBytes: 20,
        entries: [
          {
            category: "track",
            path: "monza/models.ini",
            sizeBytes: trackPayload.length,
            sha256: sha256(trackPayload),
          },
          {
            category: "car",
            path: "old_car/data.acd",
            sizeBytes: 10,
            sha256: sha256("0123456789"),
          },
        ],
      },
    });
    expect(planRes.statusCode).toBe(200);
    const planBody = planRes.json() as {
      manifestHash: string;
      diff: {
        added: Array<{ path: string }>;
        removed: Array<{ path: string }>;
        unchanged: Array<{ path: string }>;
      };
      plan: {
        totalTransferBytes: number;
        chunks: Array<{
          category: string;
          path: string;
          index: number;
          totalChunks: number;
          offset: number;
          length: number;
          fileSha256: string;
        }>;
        deleteTargets: Array<{ category: string; path: string }>;
      };
    };
    expect(planBody.manifestHash).toBe(manifestBody.manifest.manifestHash);
    expect(planBody.diff.added.map((e) => e.path)).toEqual(["gt3_ferrari/data.acd"]);
    expect(planBody.diff.unchanged.map((e) => e.path)).toEqual(["monza/models.ini"]);
    expect(planBody.diff.removed.map((e) => e.path)).toEqual(["old_car/data.acd"]);
    expect(planBody.plan.deleteTargets).toEqual([{ category: "car", path: "old_car/data.acd" }]);
    expect(planBody.plan.chunks.length).toBe(Math.ceil(carPayload.length / 20));

    // 3. Download every chunk and verify reassembled file SHA-256
    const parts: Buffer[] = [];
    for (const chunk of planBody.plan.chunks) {
      const qs = new URLSearchParams({
        category: chunk.category,
        path: chunk.path,
        offset: String(chunk.offset),
        length: String(chunk.length),
      });
      const res = await server.app.inject({
        method: "GET",
        url: `/api/v1/content/chunk?${qs.toString()}`,
        headers: { "x-rig-token": rigToken },
      });
      expect(res.statusCode).toBe(200);
      expect(res.headers["content-type"]).toContain("application/octet-stream");
      expect(res.headers["x-openpit-total-size"]).toBe(String(carPayload.length));
      const raw = res.rawPayload;
      expect(raw.length).toBe(chunk.length);
      expect(res.headers["x-openpit-chunk-sha256"]).toBe(sha256(raw));
      parts.push(raw);
    }
    const reassembled = Buffer.concat(parts);
    expect(sha256(reassembled)).toBe(sha256(carPayload));

    // 4. Security: reject traversal, symlink escape, and invalid categories
    for (const badUrl of [
      "/api/v1/content/chunk?category=car&path=../secret.txt&offset=0&length=10",
      "/api/v1/content/chunk?category=car&path=escape.txt&offset=0&length=10",
      "/api/v1/content/chunk?category=invalid&path=a.txt&offset=0&length=10",
      "/api/v1/content/chunk?category=car&path=gt3_ferrari/data.acd&offset=-1&length=10",
      "/api/v1/content/chunk?category=car&path=gt3_ferrari/data.acd&offset=0&length=99999999",
    ]) {
      const badRes = await server.app.inject({
        method: "GET",
        url: badUrl,
        headers: { "x-rig-token": rigToken },
      });
      expect([400, 403, 404]).toContain(badRes.statusCode);
    }
  });
});
