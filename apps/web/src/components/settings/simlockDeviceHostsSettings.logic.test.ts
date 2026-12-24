import { describe, expect, it } from "vite-plus/test";

import type { EnvironmentId } from "@supaterm/contracts/baseSchemas";
import { SecretProviderId } from "@supaterm/contracts/secretReference";

import {
  newSimlockDeviceHost,
  type SimlockTokenEntry,
  planSimlockDeviceHostSave,
} from "./simlockDeviceHostsSettings.logic";

const host = {
  ...newSimlockDeviceHost("simlock"),
  gatewayUrl: "https://gateway.example.ts.net:4700",
  agentToken: "agent",
};

describe("Simlock device host settings", () => {
  it("saves the shared fields everywhere and each environment's own token, if it has one", () => {
    const mbp = "mbp" as EnvironmentId;
    const cups = "cups" as EnvironmentId;
    const environments = [
      { environmentId: mbp, label: "mbp", hosts: [{ ...host, agentToken: "<redacted>" }] },
      { environmentId: cups, label: "cups", hosts: [] },
    ];
    const draft = { ...host, label: "Pool", agentToken: "" };

    expect(
      planSimlockDeviceHostSave(environments, draft, new Map([[mbp, { kind: "saved" }]])),
    ).toEqual({
      patches: [
        { environmentId: mbp, hosts: [{ ...draft, agentToken: "<redacted>" }] },
        { environmentId: cups, hosts: [{ ...draft, agentToken: "" }] },
      ],
    });
    const tokens = new Map<EnvironmentId, SimlockTokenEntry>([
      [mbp, { kind: "saved" }],
      [cups, { kind: "new", value: " cups-token ", origin: host.gatewayUrl }],
    ]);
    expect(
      planSimlockDeviceHostSave(
        environments,
        { ...draft, gatewayUrl: "https://other.example" },
        tokens,
      ),
    ).toMatchObject({
      patches: [
        { environmentId: mbp, hosts: [{ agentToken: "" }] },
        { environmentId: cups, hosts: [{ agentToken: "" }] },
      ],
    });
    expect(planSimlockDeviceHostSave(environments, draft, tokens)).toEqual({
      patches: [
        { environmentId: mbp, hosts: [{ ...draft, agentToken: "<redacted>" }] },
        { environmentId: cups, hosts: [{ ...draft, agentToken: "cups-token" }] },
      ],
    });
    const reference = { provider: SecretProviderId.make("homelab"), reference: "simlock#token" };
    expect(
      planSimlockDeviceHostSave(
        environments,
        draft,
        new Map([[cups, { kind: "new", value: reference, origin: host.gatewayUrl }]]),
      ),
    ).toMatchObject({
      patches: [{}, { environmentId: cups, hosts: [{ ...draft, agentToken: reference }] }],
    });
  });
});
