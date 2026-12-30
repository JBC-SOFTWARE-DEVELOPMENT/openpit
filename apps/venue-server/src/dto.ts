/**
 * Copyright (c) 2026 JBC Software Development LLC & OpenPit Contributors
 * SPDX-License-Identifier: MIT
 */
import type {
  AdminUserRecord,
  ApiKeyRecord,
  DevicePairingRecord,
  RigRecord,
} from "@openpit/database";
import type {
  LiveBroadcastMessage,
  Rig,
  RigLauncherPolicy,
} from "@openpit/protocol";

export interface RigRuntimeMeta {
  ipAddress: string | null;
  agentVersion: string | null;
  hostname: string | null;
  os: string | null;
  simsAvailable: string[];
  hardwareProfile: Record<string, unknown> | undefined;
}

export interface SafeAdminUserResponse {
  id: string;
  username: string;
  role: string;
  createdAt: string;
}

export interface SafeDevicePairingResponse {
  id: string;
  kind: DevicePairingRecord["kind"];
  label: string;
  pairingExpiresAt: string | null;
  paired: boolean;
  pairedAt: string | null;
  revoked: boolean;
  revokedAt: string | null;
  createdAt: string;
}

export interface SafeApiKeyResponse {
  id: string;
  label: string;
  scope: ApiKeyRecord["scope"];
  keyPrefix: string;
  createdAt: string;
  lastUsedAt: string | null;
  revoked: boolean;
  revokedAt: string | null;
}

export interface AdminRigResponse extends Rig {
  launcherPolicyOverride: RigLauncherPolicy | null;
  activeDriverId: string | null;
  activePresetId: string | null;
  clockStartedAt: string | null;
  clockEndsAt: string | null;
  clockWaitingSince: string | null;
  pausedAt: string | null;
  remainingMsOnPause: number | null;
  rigCheck: RigRecord["rigCheck"];
  lastSeenAt: string | null;
  sortOrder: number;
}

export function toSafeAdminUser(user: AdminUserRecord): SafeAdminUserResponse {
  return {
    id: user.id,
    username: user.username,
    role: user.role,
    createdAt: user.createdAt,
  };
}

export function toSafePairingResponse(pairing: DevicePairingRecord): SafeDevicePairingResponse {
  return {
    id: pairing.id,
    kind: pairing.kind,
    label: pairing.label,
    pairingExpiresAt: pairing.pairingExpiresAt,
    paired: pairing.pairedAt !== null,
    pairedAt: pairing.pairedAt,
    revoked: pairing.revokedAt !== null,
    revokedAt: pairing.revokedAt,
    createdAt: pairing.createdAt,
  };
}

export function toSafeApiKeyResponse(apiKey: ApiKeyRecord): SafeApiKeyResponse {
  return {
    id: apiKey.id,
    label: apiKey.label,
    scope: apiKey.scope,
    keyPrefix: apiKey.keyPrefix,
    createdAt: apiKey.createdAt,
    lastUsedAt: apiKey.lastUsedAt,
    revoked: apiKey.revokedAt !== null,
    revokedAt: apiKey.revokedAt,
  };
}

function inferRigNumber(rig: RigRecord): number {
  if (rig.sortOrder > 0) return rig.sortOrder;
  const match = /(\d+)$/.exec(rig.id);
  if (match) {
    const parsed = Number.parseInt(match[1]!, 10);
    if (Number.isInteger(parsed) && parsed > 0) return parsed;
  }
  return 1;
}

export function toRigDto(
  rig: RigRecord,
  options: {
    launcherPolicy: RigLauncherPolicy;
    driverPublicId?: string | null;
    meta?: RigRuntimeMeta;
    includeStaffFields: boolean;
  },
): Rig {
  const base: Rig = {
    id: rig.id,
    name: rig.name,
    zone: rig.zone,
    number: inferRigNumber(rig),
    status: rig.status,
    launcherPolicy: options.launcherPolicy,
    activeSim: rig.activeSim,
    activeSessionId: rig.activeSessionId,
    activeDriverPublicId: options.driverPublicId ?? null,
    agentVersion: options.meta?.agentVersion ?? null,
    lastHeartbeatAt: rig.lastSeenAt,
    lastCheckStatus: rig.rigCheckStatus,
    enabled: true,
    createdAt: rig.createdAt,
    updatedAt: rig.lastSeenAt ?? rig.createdAt,
  };

  if (options.includeStaffFields) {
    if (options.meta?.ipAddress !== undefined) {
      base.ipAddress = options.meta.ipAddress;
    }
    if (options.meta?.hardwareProfile !== undefined) {
      base.hardwareProfile = options.meta.hardwareProfile;
    }
  }

  return base;
}

export function toAdminRigResponse(
  rig: RigRecord,
  options: {
    launcherPolicy: RigLauncherPolicy;
    driverPublicId?: string | null;
    meta?: RigRuntimeMeta;
  },
): AdminRigResponse {
  return {
    ...toRigDto(rig, {
      launcherPolicy: options.launcherPolicy,
      driverPublicId: options.driverPublicId,
      meta: options.meta,
      includeStaffFields: true,
    }),
    launcherPolicyOverride: rig.launcherPolicyOverride,
    activeDriverId: rig.activeDriverId,
    activePresetId: rig.activePresetId,
    clockStartedAt: rig.clockStartedAt,
    clockEndsAt: rig.clockEndsAt,
    clockWaitingSince: rig.clockWaitingSince,
    pausedAt: rig.pausedAt,
    remainingMsOnPause: rig.remainingMsOnPause,
    rigCheck: rig.rigCheck,
    lastSeenAt: rig.lastSeenAt,
    sortOrder: rig.sortOrder,
  };
}

function stripKeys(
  obj: Record<string, unknown>,
  keysToStrip: readonly string[],
): Record<string, unknown> {
  const clone: Record<string, unknown> = { ...obj };
  for (const key of keysToStrip) {
    delete clone[key];
  }
  return clone;
}

const SECRET_KEYS = ["passwordHash", "tokenHash", "keyHash", "sharedSecret"] as const;
const PUBLIC_STRIPPED_KEYS = [
  ...SECRET_KEYS,
  "ipAddress",
  "hardwareProfile",
  "driverId",
] as const;

export function sanitizeLiveBroadcastMessage(
  msg: LiveBroadcastMessage,
  isStaff: boolean,
): Record<string, unknown> | null {
  if (!isStaff && (msg.type === "ai.approval_requested" || msg.type === "ai.approval_resolved")) {
    return null;
  }

  const stripList = isStaff ? SECRET_KEYS : PUBLIC_STRIPPED_KEYS;

  switch (msg.type) {
    case "rig.updated":
      return {
        ...msg,
        rig: stripKeys(msg.rig as unknown as Record<string, unknown>, stripList),
      };
    case "lap.completed":
      return {
        ...msg,
        lap: stripKeys(msg.lap as unknown as Record<string, unknown>, stripList),
      };
    case "open_track.queue_updated":
      return {
        ...msg,
        guests: msg.guests.map((guest) =>
          stripKeys(guest as unknown as Record<string, unknown>, stripList),
        ),
      };
    default:
      return stripKeys(msg as unknown as Record<string, unknown>, stripList);
  }
}

export function redactJoinUri(joinUri: string | null): string | null {
  if (!joinUri) return null;
  try {
    const parsed = new URL(joinUri);
    parsed.searchParams.delete("password");
    return parsed.toString();
  } catch {
    return joinUri
      .replace(/([?&])password=[^&]*(&?)/gi, (_m, prefix: string, suffix: string) =>
        prefix === "?" && suffix === "&" ? "?" : suffix,
      )
      .replace(/[?&]$/, "");
  }
}
