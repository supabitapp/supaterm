import {
  SimlockDeviceHostConfig,
  SimlockGatewayUrl,
  type EnvironmentId,
  type SettingsSecretValue,
} from "@supaterm/contracts";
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
