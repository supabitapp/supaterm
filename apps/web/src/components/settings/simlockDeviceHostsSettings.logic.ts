import type { EnvironmentId } from "@supaterm/contracts/baseSchemas";
import {
  SimlockDeviceHostConfig,
  SimlockGatewayUrl,
  type DevicePlatformAvailability,
  type DeviceServiceState,
} from "@supaterm/contracts/device";
import type { SettingsSecretValue } from "@supaterm/contracts/settingsSecretValue";
import * as Schema from "effect/Schema";
import * as Option from "effect/Option";
import { msg, plural, part, mSource } from "gt-react";

import type { MessageResolver } from "../../i18n/messages";

const isSimlockDeviceHost = Schema.is(SimlockDeviceHostConfig);
const decodeGateway = Schema.decodeUnknownOption(SimlockGatewayUrl);

export const simlockGatewayOrigin = (url: string) => Option.getOrNull(decodeGateway(url));

export const newSimlockDeviceHost = (id: string): SimlockDeviceHostConfig => ({
  kind: "simlock",
  id,
  label: "Simlock",
  gatewayUrl: "",
  agentToken: "",
  maxLeases: 2,
  maxLeaseMinutes: 60,
});

function upsertHost(
  hosts: ReadonlyArray<SimlockDeviceHostConfig>,
  host: SimlockDeviceHostConfig,
): ReadonlyArray<SimlockDeviceHostConfig> {
  return hosts.some((candidate) => candidate.id === host.id)
    ? hosts.map((candidate) => (candidate.id === host.id ? host : candidate))
    : [...hosts, host];
}

export function simlockLeaseLimits(
  host: SimlockDeviceHostConfig,
  resolve: MessageResolver = mSource,
) {
  return resolve(
    msg`${plural(
      { count: host.maxLeases },
      {
        one: part`Up to ${{ count: host.maxLeases }} device at once, each released after ${{ minutes: host.maxLeaseMinutes }} min`,
        other: part`Up to ${{ count: host.maxLeases }} devices at once, each released after ${{ minutes: host.maxLeaseMinutes }} min`,
      },
    )}`,
  );
}

export interface SimlockHostMember {
  readonly environmentId: EnvironmentId;
  readonly label: string;
  readonly state: DeviceServiceState | undefined;
}

export type SimlockPlatformReport = DevicePlatformAvailability &
  Pick<SimlockHostMember, "environmentId" | "label">;

export function simlockHostStanding(hostId: string, members: ReadonlyArray<SimlockHostMember>) {
  const standings = members.map(({ state, ...member }) => {
    const status = state?.hostStatuses[hostId];
    const reported = state?.hosts.find((host) => host.id === hostId)?.platforms ?? [];
    const reasons = reported.some((platform) => platform.available)
      ? []
      : [...new Set(reported.flatMap((platform) => platform.reason ?? []))];
    if (status?.status === "failed") {
      const detail = reasons.length === 1 ? reasons[0] : status.detail;
      return {
        member,
        status,
        platforms: reported.map(({ platform }) => ({ platform, available: false, reason: detail })),
        problem: { tone: "error" as const, detail },
      };
    }
    return {
      member,
      status,
      platforms: reported,
      problem:
        reasons.length > 0
          ? { tone: "error" as const, detail: reasons.join(" ") }
          : status?.status === "ready" && status.detail
            ? { tone: "warning" as const, detail: status.detail }
            : undefined,
    };
  });
  return {
    platforms: (["ios", "android"] as const).flatMap((platform) => {
      const reports = standings.flatMap(({ member, platforms }) =>
        platforms.flatMap((candidate): ReadonlyArray<SimlockPlatformReport> =>
          candidate.platform === platform ? [{ ...member, ...candidate }] : [],
        ),
      );
      return reports.length > 0 ? [{ platform, reports }] : [];
    }),
    connecting: standings.some(
      ({ status }) => status?.status === "installing" || status?.status === "starting",
    ),
    problems: standings.flatMap(({ member, problem }) =>
      problem ? [{ ...member, ...problem }] : [],
    ),
  };
}

export interface SimlockHostEnvironment {
  readonly environmentId: EnvironmentId;
  readonly label: string;
  readonly hosts: ReadonlyArray<SimlockDeviceHostConfig>;
}

export type SimlockTokenEntry =
  | { kind: "saved" }
  | { kind: "new"; origin: string; value: SettingsSecretValue }
  | { kind: "cleared" };

export function simlockTokenForGateway(
  environment: SimlockHostEnvironment,
  hostId: string,
  origin: string | null,
  entry: SimlockTokenEntry | undefined,
): { saved: SettingsSecretValue; token: SimlockTokenEntry } {
  const host = environment.hosts.find((candidate) => candidate.id === hostId);
  const saved = host && host.gatewayUrl === origin ? host.agentToken : "";
  if (entry?.kind === "cleared" || (entry?.kind === "new" && entry.origin === origin)) {
    return { saved, token: entry };
  }
  return { saved, token: saved ? { kind: "saved" } : { kind: "cleared" } };
}

export type SimlockHostPatch = Pick<SimlockHostEnvironment, "environmentId" | "hosts">;

export function planSimlockDeviceHostSave(
  environments: ReadonlyArray<SimlockHostEnvironment>,
  draft: SimlockDeviceHostConfig,
  tokens: ReadonlyMap<EnvironmentId, SimlockTokenEntry>,
  resolve: MessageResolver = mSource,
): { readonly problem: string } | { readonly patches: ReadonlyArray<SimlockHostPatch> } {
  if (!draft.label.trim()) return { problem: resolve(msg("Give the host a label.")) };
  const origin = simlockGatewayOrigin(draft.gatewayUrl);
  if (!origin)
    return {
      problem: resolve(
        msg("Enter the gateway's origin, such as https://gateway.example.ts.net:4700."),
      ),
    };
  if (!isSimlockDeviceHost(draft))
    return { problem: resolve(msg("Keep the limits within the ranges shown.")) };
  const patches = [];
  for (const environment of environments) {
    const { saved, token: entry } = simlockTokenForGateway(
      environment,
      draft.id,
      origin,
      tokens.get(environment.environmentId),
    );
    const agentToken =
      entry.kind === "saved"
        ? saved
        : entry.kind !== "new"
          ? ""
          : typeof entry.value === "string"
            ? entry.value.trim()
            : entry.value;
    patches.push({
      environmentId: environment.environmentId,
      hosts: upsertHost(environment.hosts, { ...draft, gatewayUrl: origin, agentToken }),
    });
  }
  return { patches };
}
