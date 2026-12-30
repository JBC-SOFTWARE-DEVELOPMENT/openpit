/**
 * Copyright (c) 2026 JBC Software Development LLC & OpenPit Contributors
 * SPDX-License-Identifier: MIT
 */
import { spawn, type ChildProcess } from "node:child_process";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { randomUUID } from "node:crypto";
import type { SimId } from "@openpit/protocol";
import {
  buildContentManagerJoinUri,
  defaultSimAdapterRegistry,
  type GeneratedFile,
  type ServerBundleConfig,
} from "@openpit/sim-adapters";
import { AppError } from "../errors.js";

export interface PortAllocation {
  slot: number;
  udpPort: number;
  tcpPort: number;
  httpPort: number;
  pluginLocalPort: number;
  pluginAddressPort: number;
}

export interface ServerSupervisorOptions {
  externalHost?: string;
  portPoolStart?: number;
  httpPortPoolStart?: number;
  pluginPortPoolStart?: number;
  maxInstances?: number;
  acServerBinaryPath?: string;
  workDir?: string;
  spawnFn?: typeof spawn;
}

export interface PrepareExternalBundleInput extends ServerBundleConfig {
  sim: SimId;
  serverHost?: string;
}

export interface ExternalBundleResult {
  mode: "external";
  sim: SimId;
  serverHost: string;
  udpPort: number;
  tcpPort: number;
  httpPort: number;
  pluginLocalPort: number;
  pluginAddress: string;
  joinUri: string | null;
  files: GeneratedFile[];
}

export interface StartLocalServerInput extends ServerBundleConfig {
  sessionId: string;
  sim: SimId;
  binaryPath?: string;
}

export interface ManagedServerInstance {
  id: string;
  sessionId: string;
  sim: SimId;
  mode: "local";
  status: "starting" | "running" | "stopped" | "unavailable" | "error";
  ports: PortAllocation;
  joinUri: string | null;
  files: GeneratedFile[];
  pid: number | null;
  workDir: string | null;
  startedAt: string;
  stoppedAt: string | null;
  error: string | null;
}

export interface StartLocalServerResult {
  started: boolean;
  error: string | null;
  instance: ManagedServerInstance;
}

export class ServerSupervisor {
  private readonly externalHost: string;
  private readonly portPoolStart: number;
  private readonly httpPortPoolStart: number;
  private readonly pluginPortPoolStart: number;
  private readonly maxInstances: number;
  private readonly acServerBinaryPath?: string;
  private readonly workDir: string;
  private readonly spawnFn: typeof spawn;

  private readonly usedSlots = new Set<number>();
  private readonly portsReleased = new Map<string, boolean>();
  private readonly instances = new Map<string, ManagedServerInstance>();
  private readonly processes = new Map<string, ChildProcess>();

  constructor(options: ServerSupervisorOptions = {}) {
    this.externalHost = options.externalHost ?? "127.0.0.1";
    this.portPoolStart = options.portPoolStart ?? 9600;
    this.httpPortPoolStart = options.httpPortPoolStart ?? 8081;
    this.pluginPortPoolStart = options.pluginPortPoolStart ?? 9996;
    this.maxInstances = Math.max(1, options.maxInstances ?? 16);
    this.acServerBinaryPath = options.acServerBinaryPath;
    this.workDir = options.workDir ?? join(tmpdir(), "openpit-servers");
    this.spawnFn = options.spawnFn ?? spawn;
  }

  getExternalHost(): string {
    return this.externalHost;
  }

  allocatePorts(): PortAllocation {
    for (let slot = 0; slot < this.maxInstances; slot++) {
      if (this.usedSlots.has(slot)) continue;
      this.usedSlots.add(slot);
      const pluginLocalPort = this.pluginPortPoolStart + slot * 2;
      return {
        slot,
        udpPort: this.portPoolStart + slot,
        tcpPort: this.portPoolStart + slot,
        httpPort: this.httpPortPoolStart + slot,
        pluginLocalPort,
        pluginAddressPort: pluginLocalPort + 1,
      };
    }
    throw new AppError("PORT_POOL_EXHAUSTED", "No available server port slots", 503);
  }

  releasePorts(slot: number): void {
    this.usedSlots.delete(slot);
  }

  private releaseSlotOnce(instanceId: string, slot: number): void {
    if (this.portsReleased.get(instanceId)) return;
    this.portsReleased.set(instanceId, true);
    this.releasePorts(slot);
  }

  prepareExternalBundle(input: PrepareExternalBundleInput): ExternalBundleResult {
    const adapter = defaultSimAdapterRegistry.get(input.sim);
    if (!adapter || !adapter.generateServerBundle) {
      throw new AppError(
        "UNSUPPORTED_SERVER_SIM",
        `Sim "${input.sim}" does not support dedicated server bundle generation`,
        400,
      );
    }

    const udpPort = input.udpPort ?? this.portPoolStart;
    const tcpPort = input.tcpPort ?? udpPort;
    const httpPort = input.httpPort ?? this.httpPortPoolStart;
    const pluginLocalPort = input.pluginLocalPort ?? this.pluginPortPoolStart;
    const pluginAddress = input.pluginAddress ?? `127.0.0.1:${pluginLocalPort + 1}`;
    const serverHost = input.serverHost ?? this.externalHost;

    const files = adapter.generateServerBundle({
      ...input,
      udpPort,
      tcpPort,
      httpPort,
      pluginLocalPort,
      pluginAddress,
    });

    const joinUri =
      input.sim === "ac"
        ? buildContentManagerJoinUri(serverHost, httpPort, input.password)
        : null;

    return {
      mode: "external",
      sim: input.sim,
      serverHost,
      udpPort,
      tcpPort,
      httpPort,
      pluginLocalPort,
      pluginAddress,
      joinUri,
      files,
    };
  }

  startLocalServer(input: StartLocalServerInput): StartLocalServerResult {
    const adapter = defaultSimAdapterRegistry.get(input.sim);
    if (!adapter || !adapter.generateServerBundle) {
      throw new AppError(
        "UNSUPPORTED_SERVER_SIM",
        `Sim "${input.sim}" does not support local dedicated servers`,
        400,
      );
    }

    const id = `srv_${randomUUID()}`;
    const ports = this.allocatePorts();
    this.portsReleased.set(id, false);
    const pluginAddress = input.pluginAddress ?? `127.0.0.1:${ports.pluginAddressPort}`;
    const files = adapter.generateServerBundle({
      ...input,
      udpPort: ports.udpPort,
      tcpPort: ports.tcpPort,
      httpPort: ports.httpPort,
      pluginLocalPort: ports.pluginLocalPort,
      pluginAddress,
    });
    const joinUri =
      input.sim === "ac"
        ? buildContentManagerJoinUri(this.externalHost, ports.httpPort, input.password)
        : null;

    const startedAt = new Date().toISOString();
    const binaryPath = input.binaryPath ?? this.acServerBinaryPath;

    if (!binaryPath || !existsSync(binaryPath)) {
      this.releaseSlotOnce(id, ports.slot);
      const error = binaryPath
        ? `Dedicated server binary not found at configured path: ${binaryPath}`
        : "Dedicated server binary path is not configured on this host";
      const instance: ManagedServerInstance = {
        id,
        sessionId: input.sessionId,
        sim: input.sim,
        mode: "local",
        status: "unavailable",
        ports,
        joinUri,
        files,
        pid: null,
        workDir: null,
        startedAt,
        stoppedAt: startedAt,
        error,
      };
      this.instances.set(id, instance);
      return { started: false, error, instance };
    }

    const instanceDir = resolve(this.workDir, id);
    const cfgDir = join(instanceDir, "cfg");
    mkdirSync(cfgDir, { recursive: true });
    for (const file of files) {
      writeFileSync(join(cfgDir, file.path), file.content, "utf8");
    }

    const instance: ManagedServerInstance = {
      id,
      sessionId: input.sessionId,
      sim: input.sim,
      mode: "local",
      status: "starting",
      ports,
      joinUri,
      files,
      pid: null,
      workDir: instanceDir,
      startedAt,
      stoppedAt: null,
      error: null,
    };
    this.instances.set(id, instance);

    try {
      const child = this.spawnFn(binaryPath, [], {
        cwd: instanceDir,
        stdio: "ignore",
      });
      instance.pid = child.pid ?? null;
      instance.status = "running";
      this.processes.set(id, child);

      child.once("error", (err) => {
        if (instance.status === "running" || instance.status === "starting") {
          instance.status = "error";
          instance.error = err.message;
          instance.stoppedAt = new Date().toISOString();
        }
        this.processes.delete(id);
        this.releaseSlotOnce(id, ports.slot);
      });

      child.once("exit", () => {
        if (instance.status === "running" || instance.status === "starting") {
          instance.status = "stopped";
          instance.stoppedAt = new Date().toISOString();
        }
        this.processes.delete(id);
        this.releaseSlotOnce(id, ports.slot);
      });

      return { started: true, error: null, instance };
    } catch (err) {
      this.releaseSlotOnce(id, ports.slot);
      const message = err instanceof Error ? err.message : String(err);
      instance.status = "error";
      instance.error = message;
      instance.stoppedAt = new Date().toISOString();
      return { started: false, error: message, instance };
    }
  }

  stopInstance(instanceId: string): boolean {
    const instance = this.instances.get(instanceId);
    if (!instance) return false;

    const child = this.processes.get(instanceId);
    if (child) {
      this.processes.delete(instanceId);
      try {
        child.kill("SIGTERM");
      } catch {
        // ignore if already exited
      }
    }

    if (instance.status === "running" || instance.status === "starting") {
      instance.status = "stopped";
      instance.stoppedAt = new Date().toISOString();
    }
    this.releaseSlotOnce(instanceId, instance.ports.slot);
    return true;
  }

  getInstance(instanceId: string): ManagedServerInstance | null {
    return this.instances.get(instanceId) ?? null;
  }

  listInstances(): ManagedServerInstance[] {
    return [...this.instances.values()];
  }

  dispose(): void {
    for (const id of [...this.processes.keys()]) {
      this.stopInstance(id);
    }
  }
}
