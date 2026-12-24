import { describe, expect, it } from "@effect/vitest";
import * as Schema from "effect/Schema";
import {
  DeviceServiceState,
  EasDeviceHostConfig,
  SimlockDeviceHostConfig,
  DeviceSimlockIdentityInput,
} from "./device.ts";
import { secretSettingsFields } from "./settings.ts";
const decodePool = Schema.decodeUnknownSync(SimlockDeviceHostConfig);
const isIdentityCheck = Schema.is(DeviceSimlockIdentityInput);
const encodeState = Schema.encodeSync(DeviceServiceState);
const decodeState = Schema.decodeUnknownSync(DeviceServiceState);
// The host summary as clients decoded it before Expo hosts existed.
const decodeOlderState = Schema.decodeUnknownSync(
  Schema.Struct({
    hosts: Schema.Array(
      Schema.Struct({ id: Schema.String, kind: Schema.Literals(["local", "ssh"]) }),
    ),
  }),
);

describe("configured device hosts", () => {
  it("accepts only gateway origins for saved pools and identity checks", () => {
    const host = { kind: "simlock", id: "pool", label: "Pool" };
    for (const gatewayUrl of ["https://GATEWAY.example:4700/", "http://[::1]:4700"]) {
      expect(decodePool({ ...host, gatewayUrl })).toMatchObject({
        gatewayUrl: new URL(gatewayUrl).origin,
        maxLeases: 2,
        maxLeaseMinutes: 60,
        agentToken: "",
      });
    }
    for (const gatewayUrl of [
      "https://agent:token@gateway.test",
      "https://gateway.test/path",
      "https://gateway.test?token=secret",
      "https://gateway.test#fragment",
      "https://gateway.test:bad",
      "file://gateway.test",
    ]) {
      expect(isIdentityCheck({ gatewayUrl })).toBe(false);
      expect(() => decodePool({ ...host, gatewayUrl })).toThrow();
    }
  });

  it("marks device host tokens as secret settings", () => {
    expect(secretSettingsFields(EasDeviceHostConfig)).toEqual(["accessToken"]);
    expect(secretSettingsFields(SimlockDeviceHostConfig)).toEqual(["agentToken"]);
  });
});

describe("device state for clients from before Expo hosts", () => {
  const summary = {
    label: "Host",
    platforms: [],
    hubInstalled: true,
    agentDeviceInstalled: true,
  };
  const state = {
    hosts: [
      { ...summary, id: "local", kind: "local" as const },
      { ...summary, id: "eas", kind: "eas" as const },
      { ...summary, id: "pool", kind: "simlock" as const },
    ],
    hostStatus: "ready" as const,
    hostStatuses: {},
    devices: [],
    sessions: [],
    onboardingCompleted: true,
    agentAccessEnabled: true,
    hubBasePath: "/api/device-hub",
    revision: 1,
  };

  it("sends Expo and Simlock hosts where an older client does not look, and reads them back", () => {
    const wire = encodeState(state);
    expect(decodeOlderState(wire).hosts.map((host) => host.id)).toEqual(["local"]);
    expect(decodeState(wire).hosts).toEqual(state.hosts);
  });
});
