/**
 * Copyright (c) 2026 JBC Software Development LLC & OpenPit Contributors
 * SPDX-License-Identifier: MIT
 */
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createVenueServer, type VenueServerInstance } from "../src/app.js";

describe("static SPA serving and fallback", () => {
  let distDir: string;
  let server: VenueServerInstance;

  beforeAll(async () => {
    distDir = mkdtempSync(join(tmpdir(), "openpit-spa-test-"));
    mkdirSync(join(distDir, "assets"), { recursive: true });
    writeFileSync(
      join(distDir, "index.html"),
      "<!doctype html><html><body><div id='root'>OPENPIT_SPA_OK</div></body></html>",
      "utf8",
    );
    writeFileSync(join(distDir, "assets", "app.js"), "console.log('openpit');", "utf8");

    server = await createVenueServer({
      dbPath: ":memory:",
      webDistPath: distDir,
    });
  });

  afterAll(async () => {
    await server.close();
    rmSync(distDir, { recursive: true, force: true });
  });

  it("serves static files and index.html fallback for SPA navigation routes", async () => {
    const assetRes = await server.app.inject({ method: "GET", url: "/assets/app.js" });
    expect(assetRes.statusCode).toBe(200);
    expect(assetRes.headers["content-type"]).toContain("javascript");
    expect(assetRes.body).toContain("console.log('openpit')");

    const routes = [
      "/",
      "/admin",
      "/admin/settings",
      "/kiosk",
      "/tv/board/gt3-monza",
      "/tv/live",
      "/rig/rig-1",
      "/register/friday-open",
      "/drivers/pub-123",
      "/leaderboards",
    ];
    for (const url of routes) {
      const res = await server.app.inject({ method: "GET", url });
      expect(res.statusCode, `GET ${url}`).toBe(200);
      expect(res.headers["content-type"]).toContain("text/html");
      expect(res.body).toContain("OPENPIT_SPA_OK");
    }

    const headRes = await server.app.inject({ method: "HEAD", url: "/tv/live" });
    expect(headRes.statusCode).toBe(200);
  });

  it("returns JSON 404 for unknown /api, /ws, /mcp, missing static assets, and non-GET routes", async () => {
    const apiRes = await server.app.inject({ method: "GET", url: "/api/v1/does-not-exist" });
    expect(apiRes.statusCode).toBe(404);
    expect(apiRes.headers["content-type"]).toContain("application/json");
    expect(apiRes.json()).toMatchObject({ error: expect.any(String) });

    const wsRes = await server.app.inject({ method: "GET", url: "/ws/does-not-exist" });
    expect(wsRes.statusCode).toBe(404);
    expect(wsRes.headers["content-type"]).toContain("application/json");

    const mcpRes = await server.app.inject({ method: "GET", url: "/mcp/unknown" });
    expect(mcpRes.statusCode).toBe(404);
    expect(mcpRes.headers["content-type"]).toContain("application/json");

    const missingAssetRes = await server.app.inject({ method: "GET", url: "/assets/missing.js" });
    expect(missingAssetRes.statusCode).toBe(404);
    expect(missingAssetRes.headers["content-type"]).toContain("application/json");

    const missingCssRes = await server.app.inject({ method: "GET", url: "/styles/missing.css" });
    expect(missingCssRes.statusCode).toBe(404);
    expect(missingCssRes.headers["content-type"]).toContain("application/json");

    const postRes = await server.app.inject({ method: "POST", url: "/tv/live" });
    expect(postRes.statusCode).toBe(404);
    expect(postRes.headers["content-type"]).toContain("application/json");

    const exactReserved = [
      "/api",
      "/ws",
      "/mcp",
      "/API/v1/x",
      "/%61pi/secret",
      "/assets/missing.%6as",
      "/..%2fpackage.json",
      "//api/v1/secret",
      "/./api/v1/secret",
      "//ws/live",
      "/./mcp",
    ];
    for (const url of exactReserved) {
      const res = await server.app.inject({ method: "GET", url });
      expect(res.statusCode, `GET ${url}`).toBe(404);
      expect(res.headers["content-type"], `GET ${url} content-type`).toContain("application/json");
    }

    const healthRes = await server.app.inject({ method: "GET", url: "/api/v1/health" });
    expect(healthRes.statusCode).toBe(200);
    expect(healthRes.headers["content-type"]).toContain("application/json");
  });

  it("treats blank staticDir as unset instead of breaking SPA fallback", async () => {
    const blankServer = await createVenueServer({
      dbPath: ":memory:",
      staticDir: "   ",
    });
    try {
      const res = await blankServer.app.inject({ method: "GET", url: "/tv/live" });
      expect(res.statusCode).toBe(200);
      expect(res.headers["content-type"]).toContain("text/html");
    } finally {
      await blankServer.close();
    }
  });
});
