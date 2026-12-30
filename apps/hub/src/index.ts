/**
 * Copyright (c) 2026 JBC Software Development LLC & OpenPit Contributors
 * SPDX-License-Identifier: MIT
 */
import { pathToFileURL } from "node:url";
import { createHubServer } from "./app.js";

export { createHubServer, type CreateHubServerOptions, type HubServerInstance } from "./app.js";
export { openHubDatabase, isOfficialCombo, getHubSettings } from "./db.js";
export { HubError } from "./errors.js";

async function main(): Promise<void> {
  const port = Number.parseInt(process.env.OPENPIT_HUB_PORT ?? process.env.PORT ?? "4200", 10);
  const host = process.env.OPENPIT_HUB_HOST ?? process.env.HOST ?? "0.0.0.0";
  const corsEnv = process.env.OPENPIT_HUB_CORS_ORIGINS?.trim();
  const corsOrigins = corsEnv
    ? corsEnv.split(",").map((s) => s.trim()).filter(Boolean)
    : false;

  const server = await createHubServer({
    dbPath: process.env.OPENPIT_HUB_DB_PATH ?? "./data/openpit-hub.sqlite",
    logger: true,
    secureCookies: process.env.OPENPIT_HUB_SECURE_COOKIES === "true",
    trustProxy: process.env.OPENPIT_HUB_TRUST_PROXY === "true",
    corsOrigins,
  });

  const shutdown = async () => {
    await server.close();
    process.exit(0);
  };
  process.once("SIGINT", () => void shutdown());
  process.once("SIGTERM", () => void shutdown());

  await server.app.listen({ port, host });
}

const isEntrypoint =
  typeof process.argv[1] === "string" &&
  import.meta.url === pathToFileURL(process.argv[1]).href;

if (isEntrypoint) {
  main().catch((err) => {
    console.error("Failed to start OpenLaps hub server:", err);
    process.exit(1);
  });
}
