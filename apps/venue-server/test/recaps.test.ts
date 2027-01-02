/**
 * Copyright (c) 2026 JBC Software Development LLC & OpenPit Contributors
 * SPDX-License-Identifier: MIT
 */
import { mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { createVenueServer, type VenueServerInstance } from "../src/app.js";
import { buildFfmpegRecapArgs, type RecapRenderInvocation } from "../src/services/recap.js";

let server: VenueServerInstance | null = null;
const tempDirs: string[] = [];

function makeTempDir(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

afterEach(async () => {
  if (server) {
    await server.close();
    server = null;
  }
  while (tempDirs.length > 0) {
    rmSync(tempDirs.pop()!, { recursive: true, force: true });
  }
});

async function setupAdmin(srv: VenueServerInstance): Promise<string> {
  const reg = await srv.app.inject({
    method: "POST",
    url: "/api/v1/auth/setup",
    payload: { username: "admin", password: "AdminPassword123!" },
  });
  expect(reg.statusCode).toBe(201);
  const setCookie = reg.headers["set-cookie"];
  const list = Array.isArray(setCookie) ? setCookie : setCookie ? [setCookie] : [];
  return list.find((c) => c.startsWith("openpit_session="))!.split(";")[0]!;
}

describe("FFmpeg Session Recaps (Phase 2B)", () => {
  it("builds deterministic FFmpeg args for synthetic and clip-backed renders across aspect ratios", () => {
    const syntheticArgs = buildFfmpegRecapArgs({
      aspectRatio: "9:16",
      durationMs: 15_000,
      outputPath: "/tmp/recap_1.mp4",
      title: "Monza Hotlap: 1:47.2",
      sponsorName: "Apex Sim",
    });
    expect(syntheticArgs).toContain("-f");
    expect(syntheticArgs).toContain("lavfi");
    expect(syntheticArgs.join(" ")).toContain("1080x1920");
    expect(syntheticArgs).toContain("-movflags");
    expect(syntheticArgs).toContain("+faststart");
    expect(syntheticArgs.at(-1)).toBe("/tmp/recap_1.mp4");

    const clipArgs = buildFfmpegRecapArgs({
      aspectRatio: "16:9",
      durationMs: 30_000,
      windowStartMs: 10_000,
      inputPath: "/captures/session-1.mp4",
      outputPath: "/tmp/recap_2.mp4",
    });
    expect(clipArgs).toContain("-ss");
    expect(clipArgs).toContain("10.000");
    expect(clipArgs).toContain("-i");
    expect(clipArgs).toContain("/captures/session-1.mp4");
    expect(clipArgs).toContain("-t");
    expect(clipArgs).toContain("30.000");
    expect(clipArgs.join(" ")).toContain("1920:1080");
  });

  it("enqueues, renders via injectable runner, lists, downloads MP4, and enforces auth & path confinement", async () => {
    const outputDir = makeTempDir("openpit-recap-out-");
    const inputDir = makeTempDir("openpit-recap-in-");
    const outsideDir = makeTempDir("openpit-recap-outside-");
    writeFileSync(join(inputDir, "clip-1.mp4"), Buffer.from("fake-input-mp4"));
    writeFileSync(join(outsideDir, "secret.mp4"), Buffer.from("secret"));
    symlinkSync(join(outsideDir, "secret.mp4"), join(inputDir, "escape.mp4"));

    const invocations: RecapRenderInvocation[] = [];
    const fakeMp4 = Buffer.from("FTYPMP4-RENDERED-RECAP-BYTES");

    server = await createVenueServer({
      dbPath: ":memory:",
      recapOptions: {
        outputDir,
        inputDir,
        ffmpegBin: "ffmpeg",
        runFfmpeg: async (inv) => {
          invocations.push(inv);
          writeFileSync(inv.outputPath, fakeMp4);
        },
      },
    });
    const adminCookie = await setupAdmin(server);

    // Anonymous blocked
    const anon = await server.app.inject({ method: "GET", url: "/api/v1/recaps" });
    expect(anon.statusCode).toBe(401);

    // Enqueue a recap with an input clip
    const createRes = await server.app.inject({
      method: "POST",
      url: "/api/v1/recaps",
      headers: { cookie: adminCookie },
      payload: {
        sessionId: "sess-1",
        rigIds: ["rig-1"],
        driverPublicIds: ["drv-public-1"],
        windowStartMs: 5_000,
        windowEndMs: 25_000,
        aspectRatio: "1:1",
        title: "Best Lap Highlight",
        sponsor: { name: "OpenPit Racing" },
        inputClip: "clip-1.mp4",
      },
    });
    expect(createRes.statusCode).toBe(201);
    const created = createRes.json() as { job: { id: string; status: string } };
    expect(created.job.id).toMatch(/^recap_/);

    // Wait briefly for async render task to settle
    await server.recaps.waitForIdle();

    const getRes = await server.app.inject({
      method: "GET",
      url: `/api/v1/recaps/${created.job.id}`,
      headers: { cookie: adminCookie },
    });
    expect(getRes.statusCode).toBe(200);
    const fetched = getRes.json() as { job: { status: string; progressPct: number; outputUri: string } };
    expect(fetched.job.status).toBe("completed");
    expect(fetched.job.progressPct).toBe(100);
    expect(fetched.job.outputUri).toBe(`/api/v1/recaps/${created.job.id}/download`);
    expect(invocations).toHaveLength(1);
    expect(invocations[0]!.args).toContain(join(inputDir, "clip-1.mp4"));

    // Download rendered MP4
    const dlRes = await server.app.inject({
      method: "GET",
      url: `/api/v1/recaps/${created.job.id}/download`,
      headers: { cookie: adminCookie },
    });
    expect(dlRes.statusCode).toBe(200);
    expect(dlRes.headers["content-type"]).toContain("video/mp4");
    expect(dlRes.rawPayload.equals(fakeMp4)).toBe(true);

    // Reject traversal and symlink escape in inputClip
    for (const badClip of ["../secret.mp4", "escape.mp4", "/etc/passwd"]) {
      const badRes = await server.app.inject({
        method: "POST",
        url: "/api/v1/recaps",
        headers: { cookie: adminCookie },
        payload: {
          sessionId: "sess-1",
          rigIds: ["rig-1"],
          windowStartMs: 0,
          windowEndMs: 10_000,
          aspectRatio: "16:9",
          inputClip: badClip,
        },
      });
      expect([400, 403, 404]).toContain(badRes.statusCode);
    }

    // List jobs filtered by sessionId
    const listRes = await server.app.inject({
      method: "GET",
      url: "/api/v1/recaps?sessionId=sess-1",
      headers: { cookie: adminCookie },
    });
    expect(listRes.statusCode).toBe(200);
    const listBody = listRes.json() as { enabled: boolean; jobs: Array<{ id: string }> };
    expect(listBody.enabled).toBe(true);
    expect(listBody.jobs.map((j) => j.id)).toContain(created.job.id);
  });

  it("supports cancelling a queued recap job when autoRender is false", async () => {
    const outputDir = makeTempDir("openpit-recap-cancel-");
    server = await createVenueServer({
      dbPath: ":memory:",
      recapOptions: { outputDir, autoRender: false },
    });
    const adminCookie = await setupAdmin(server);

    const createRes = await server.app.inject({
      method: "POST",
      url: "/api/v1/recaps",
      headers: { cookie: adminCookie },
      payload: {
        sessionId: "sess-2",
        rigIds: ["rig-2"],
        windowStartMs: 0,
        windowEndMs: 15_000,
        aspectRatio: "16:9",
      },
    });
    expect(createRes.statusCode).toBe(201);
    const { job } = createRes.json() as { job: { id: string; status: string } };
    expect(job.status).toBe("queued");

    const cancelRes = await server.app.inject({
      method: "POST",
      url: `/api/v1/recaps/${job.id}/cancel`,
      headers: { cookie: adminCookie },
      payload: { reason: "Driver requested restart" },
    });
    expect(cancelRes.statusCode).toBe(200);
    const cancelled = cancelRes.json() as { job: { status: string; cancelReason: string } };
    expect(cancelled.job.status).toBe("cancelled");
    expect(cancelled.job.cancelReason).toBe("Driver requested restart");
  });
});
