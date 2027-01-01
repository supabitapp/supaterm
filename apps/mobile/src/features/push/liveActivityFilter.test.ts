import { EnvironmentId } from "@supaterm/contracts/baseSchemas";
import { pushPublicKey } from "@supaterm/shared/mobilePush";
import { encodeBase64 } from "@supaterm/shared/relay/protocol";
import { beforeEach, describe, expect, it } from "@effect/vitest";
import { vi } from "vite-plus/test";

const phone = vi.hoisted(() => ({
  stored: null as string | null,
  setActivity: vi.fn(async (_id: string, _channel: string | null) => {}),
  startActivity: vi.fn(async (_id: string, channel: string) => ({ channel, token: "ab" })),
  configure: vi.fn(async (_target: { environmentId: string; input: object }) => {}),
  requests: [] as Array<{ path: string; body: { grant?: string; channel?: string | null } }>,
}));

vi.mock("react-native", () => ({ Platform: { OS: "ios", Version: "26.0" } }));
vi.mock("expo-constants", () => ({
  default: { expoConfig: { extra: { appVariant: "preview", push: { ios: true } } } },
}));
vi.mock("expo-notifications", () => ({}));
vi.mock("expo-crypto", () => ({
  getRandomBytesAsync: async (size: number) => new Uint8Array(size).fill(1),
}));
vi.mock("@supaterm/mobile-push", () => ({
  default: { setActivity: phone.setActivity, startActivity: phone.startActivity },
}));
vi.mock("../../lib/diagnosticLog", () => ({ logDiagnostic: () => {} }));
vi.mock("../../lib/agentCountCopy", () => ({}));
vi.mock("../../lib/protectedData", () => ({ whenProtectedDataAvailable: async () => {} }));
vi.mock("../../persistence/secureStore", () => ({
  WHEN_UNLOCKED_THIS_DEVICE_ONLY: 0,
  getItemAsync: async () => phone.stored,
  setItemAsync: async (_name: string, value: string) => {
    phone.stored = value;
  },
}));
vi.mock("../../connection/runtime", () => ({ connectionAtomRuntime: {} }));
vi.mock("../../state/shell", () => ({ environmentShell: {} }));
vi.mock("../../connection/catalog", async () => {
  const Atom = await import("effect/reactivity/Atom");
  const enabled = { enabled: true };
  return {
    environmentCatalog: {
      catalogValueAtom: Atom.make({
        isReady: true,
        entries: new Map([
          ["laptop", enabled],
          ["server", enabled],
        ]),
      }),
    },
  };
});
vi.mock("../../state/preferences", async () => {
  const Atom = await import("effect/reactivity/Atom");
  const AsyncResult = await import("effect/reactivity/AsyncResult");
  return { mobilePreferencesAtom: Atom.make(AsyncResult.initial()).pipe(Atom.keepAlive) };
});
vi.mock("../../state/atom-registry", async () => {
  const AtomRegistry = await import("effect/reactivity/AtomRegistry");
  return { appAtomRegistry: AtomRegistry.make() };
});
vi.mock("@supaterm/client-runtime/state/runtime", () => ({
  createEnvironmentRpcCommand: () => ({}),
  runAtomCommand: async (
    _registry: unknown,
    _command: unknown,
    target: { environmentId: string; input: object },
  ) => {
    await phone.configure(target);
    return { _tag: "Success", value: {} };
  },
}));

import * as AsyncResult from "effect/reactivity/AsyncResult";
import { appAtomRegistry } from "../../state/atom-registry";
import { mobilePreferencesAtom } from "../../state/preferences";
import { refreshActivity, retireSubscriptions } from "./mobilePush";

const laptop = EnvironmentId.make("laptop");
const server = EnvironmentId.make("server");

const filterChats = (environmentId: EnvironmentId | null) =>
  appAtomRegistry.set(
    mobilePreferencesAtom as never,
    AsyncResult.success({ threadListFilters: { environmentId, projectKey: null } }) as never,
  );

const bound = () =>
  Object.fromEntries(
    (
      JSON.parse(phone.stored ?? "{}") as {
        subscriptions: Array<{ id: string; value: { activityChannel?: string } }>;
      }
    ).subscriptions.map(({ id, value }) => [id, value.activityChannel]),
  );

describe("the iPhone card follows the Chats machine filter", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    phone.requests = [];
    const secret = new Uint8Array(32).fill(2);
    phone.stored = JSON.stringify({
      owner: "owner",
      preferences: { enabled: true, onlyWhenNeeded: false, live: true, alerts: true },
      subscriptions: [laptop, server].map((id) => ({
        id,
        value: {
          phase: "active",
          installation: "ab".repeat(32),
          keyId: `key-${id}`,
          grant: `grant-${id}`,
          secret: encodeBase64(secret),
          publicKey: pushPublicKey(secret),
          tokenHash: "token",
          renewedAt: 0,
          activityChannel: "card",
        },
      })),
    });
    vi.stubGlobal("fetch", async (url: string, init: { body: string }) => {
      phone.requests.push({ path: new URL(url).pathname, body: JSON.parse(init.body) });
      return new Response(null, { status: 204 });
    });
  });

  it("takes only the filtered-out machine off the card and keeps its alerts", async () => {
    filterChats(laptop);
    await retireSubscriptions(() => new Map([laptop, server].map((id) => [id, {}])));
    expect(phone.setActivity.mock.calls).toEqual([["key-server", null]]);
    expect(phone.requests).toEqual([
      {
        path: "/v1/activity",
        body: expect.objectContaining({ grant: "grant-server", channel: null }),
      },
    ]);
    expect(phone.configure.mock.calls).toEqual([
      [
        {
          environmentId: server,
          input: expect.objectContaining({ action: "activity", channel: null }),
        },
      ],
    ]);
    expect(bound()).toEqual({ laptop: "card", server: undefined });
  });

  it("refuses to bind a filtered-out machine", async () => {
    filterChats(laptop);
    await expect(refreshActivity(server, "follow", () => true)).rejects.toThrow();
    expect(phone.startActivity).not.toHaveBeenCalled();
    await expect(refreshActivity(laptop, "follow", () => true)).resolves.toBe("bound");
  });

  it("keeps every machine when no filter is set", async () => {
    filterChats(null);
    await retireSubscriptions(() => new Map([laptop, server].map((id) => [id, {}])));
    expect(phone.requests).toEqual([]);
    expect(bound()).toEqual({ laptop: "card", server: "card" });
  });
});
