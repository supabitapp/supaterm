import { EnvironmentId, ThreadId, TurnItemId } from "@supaterm/contracts/baseSchemas";
import { DEFAULT_IROH_RELAY_URLS } from "@supaterm/contracts/relay";
import type { ServerConfig } from "@supaterm/contracts/server";
import * as Option from "effect/Option";
import { describe, expect, it } from "vite-plus/test";

import { BearerConnectionProfile } from "./connection/catalog.ts";
import { BearerConnectionTarget, SshConnectionTarget } from "./connection/model.ts";
import type { EnvironmentPresentation } from "./connection/presentation.ts";
import {
  ANOTHER_ADDRESS,
  linkableMachines,
  linkedEnvironmentName,
  linkedEnvironmentNames,
  linkPairing,
  linkRequestAnswerInput,
  linkRequestFailureMessage,
  linkRequestTarget,
  linkRequestTargetName,
  staleLinkChoices,
} from "./linkRequest.ts";

const item = {
  id: TurnItemId.make("turn-item:link-request:1"),
  threadId: ThreadId.make("thread-1"),
};
const relayAddress = `https://${"a".repeat(32)}.${"b".repeat(32)}.relay.supaterm.alt`;

describe("linkRequestAnswerInput", () => {
  const vps = {
    environmentId: EnvironmentId.make("environment-vps"),
    label: "VPS",
    urls: ["https://vps.ts.net", "http://10.0.0.2:3773"],
  };

  it("answers with the machine picked and every address known for it", () => {
    expect(
      linkRequestAnswerInput(item, {
        type: "link",
        target: vps,
        access: "auto",
        pairingCode: "  abc  ",
      }),
    ).toEqual({
      threadId: item.threadId,
      turnItemId: item.id,
      answer: { type: "link", ...vps, access: "auto", pairingCode: "abc" },
    });
    expect(
      linkRequestAnswerInput(item, {
        type: "link",
        target: { url: " https://box.ts.net " },
        access: "auto",
        pairingCode: "abc",
      }),
    ).toMatchObject({ answer: { urls: ["https://box.ts.net"] } });
  });
});

const presentation = (
  id: string,
  label: string,
  options: {
    readonly saved?: ReadonlyArray<string>;
    /** The relay each saved address was saved with. */
    readonly relays?: ReadonlyArray<string | undefined>;
    readonly reported?: ReadonlyArray<string>;
    readonly connected?: boolean;
  } = {},
): EnvironmentPresentation & { readonly environmentId: EnvironmentId } => {
  const environmentId = EnvironmentId.make(id);
  const [first, ...rest] = (options.saved ?? []).map((httpBaseUrl, index) => {
    const connectionId = `${id}-${index}`;
    const relay = options.relays?.[index];
    return {
      target: new BearerConnectionTarget({ environmentId, label, connectionId }),
      profile: Option.some(
        new BearerConnectionProfile({
          connectionId,
          environmentId,
          label,
          httpBaseUrl,
          wsBaseUrl: httpBaseUrl,
          ...(relay === undefined ? {} : { iroh: { relayUrls: [relay] } }),
        }),
      ),
    };
  });
  return {
    environmentId,
    entry: {
      ...(first ?? {
        target: new SshConnectionTarget({ environmentId, label, connectionId: `${id}-ssh` }),
        profile: Option.none(),
      }),
      ...(rest.length === 0 ? {} : { alternateRoutes: rest }),
      enabled: true,
    },
    connection: {
      phase: options.connected === false ? "offline" : "connected",
      error: null,
      traceId: null,
    },
    serverConfig:
      options.reported === undefined
        ? null
        : ({
            environment: { platform: { machine: "laptop" } },
            directEndpoints: options.reported.map((httpBaseUrl) => ({
              kind: "tailnet",
              httpBaseUrl,
            })),
          } as unknown as ServerConfig),
    refusedRouteIds: [],
  };
};

describe("linkedEnvironmentName", () => {
  const vm = EnvironmentId.make("environment-vm");
  const links = [
    { environmentId: vm, label: "old name" },
    { environmentId: EnvironmentId.make("environment-other"), label: "other" },
    { environmentId: vm, label: "fs-17" },
    { environmentId: vm, label: "expired name", status: "expired" as const },
  ];

  it("names one machine as the full map does", () => {
    for (const localLabel of [null, "My VM"]) {
      const environments = localLabel === null ? [] : [{ environmentId: vm, label: localLabel }];
      expect(linkedEnvironmentName({ links, environmentId: vm, localLabel })).toBe(
        linkedEnvironmentNames({ links, environments }).get(vm),
      );
    }
    expect(
      linkedEnvironmentName({
        links,
        environmentId: EnvironmentId.make("environment-unlinked"),
        localLabel: "Saved",
      }),
    ).toBeUndefined();
  });
});

describe("linkableMachines", () => {
  it("lists the other machines with reported addresses before saved ones, once each", () => {
    const here = presentation("environment-here", "Here", { saved: ["http://localhost:3773"] });
    // A loopback address would name the linking server itself, and a server sends no
    // credentials over plain http off the tailnet, so neither is an address of the VPS.
    const vps = presentation("environment-vps", "VPS", {
      saved: [
        "https://vps.example.com",
        "https://vps.ts.net",
        "http://127.0.0.1:3773",
        "http://100.64.0.7:3773",
        "http://192.168.1.20:3773",
      ],
      reported: ["https://vps.ts.net", "http://localhost:3773", "http://vps.tail1234.ts.net:3773"],
    });
    // Reached only over SSH, which names this client's device: no address a server could use.
    const mini = presentation("environment-mini", "Mini", { connected: false });
    expect(
      linkableMachines({
        environments: [here, vps, mini],
        threadEnvironmentId: here.environmentId,
        links: [{ environmentId: mini.environmentId, status: "unreachable" }],
      }),
    ).toEqual([
      {
        environmentId: vps.environmentId,
        label: "VPS",
        machine: "laptop",
        connected: true,
        linked: false,
        saved: { enabled: vps.entry.enabled, connection: vps.connection },
        urls: ["https://vps.ts.net", "http://vps.tail1234.ts.net:3773", "https://vps.example.com"],
      },
      {
        environmentId: mini.environmentId,
        label: "Mini",
        machine: "server",
        connected: false,
        linked: true,
        saved: { enabled: mini.entry.enabled, connection: mini.connection },
        urls: [],
      },
    ]);
  });

  it("reaches a machine paired over the Encrypted Relay at its relay address", () => {
    const here = presentation("environment-here", "Here", { saved: ["http://localhost:3773"] });
    const box = presentation("environment-box", "Box", {
      saved: [relayAddress],
      relays: ["https://relay.example.com/"],
    });
    expect(
      linkableMachines({
        environments: [here, box],
        threadEnvironmentId: here.environmentId,
        links: [],
      })[0],
    ).toMatchObject({ urls: [relayAddress], irohRelayUrls: ["https://relay.example.com/"] });
    // A link holds one relay server, so an address saved with another is left out.
    const otherRelayAddress = relayAddress.replace("a".repeat(32), "c".repeat(32));
    const twice = presentation("environment-twice", "Twice", {
      saved: [relayAddress, otherRelayAddress, "https://twice.ts.net"],
      relays: [DEFAULT_IROH_RELAY_URLS[0], "https://relay.example.com/", undefined],
    });
    const listed = linkableMachines({
      environments: [here, twice],
      threadEnvironmentId: here.environmentId,
      links: [],
    })[0];
    expect(listed?.urls).toEqual([relayAddress, "https://twice.ts.net"]);
    expect(listed).not.toHaveProperty("irohRelayUrls");
    // A direct address saved with no relay server names none.
    const vps = presentation("environment-vps", "VPS", { saved: ["https://vps.ts.net"] });
    expect(
      linkableMachines({
        environments: [here, vps],
        threadEnvironmentId: here.environmentId,
        links: [],
      })[0],
    ).not.toHaveProperty("irohRelayUrls");
  });
});

describe("linkPairing", () => {
  const saved = (
    connection: Partial<EnvironmentPresentation["connection"]> = {},
    enabled = true,
  ) => ({
    saved: {
      enabled,
      connection: { phase: "connected" as const, error: null, traceId: null, ...connection },
    },
  });
  const ready = {
    machine: saved(),
    needsAddress: false,
    prepared: true,
    access: "granted" as const,
    mintFailed: false,
    pasted: false,
    pasteChosen: false,
  };

  it("creates codes only on a saved machine at its own addresses, once it is ready", () => {
    expect(linkPairing(ready)).toEqual({ kind: "mint" });
    // Anything can answer at a typed address, or as a machine this app has no session with.
    expect(linkPairing({ ...ready, needsAddress: true })).toEqual({
      kind: "manual",
      denied: false,
    });
    expect(linkPairing({ ...ready, machine: { saved: null } })).toEqual({
      kind: "manual",
      denied: false,
    });
    expect(linkPairing({ ...ready, machine: undefined }).kind).toBe("manual");
    expect(linkPairing({ ...ready, mintFailed: true }).kind).toBe("manual");
    expect(linkPairing({ ...ready, access: "denied" })).toEqual({ kind: "manual", denied: true });
    // Still asking the machine is not a reason to ask the user for a code.
    expect(linkPairing({ ...ready, access: "pending" })).toEqual({ kind: "checking" });
    expect(linkPairing({ ...ready, prepared: false })).toEqual({ kind: "checking" });
  });

  it("says why a saved machine cannot create a code yet", () => {
    const reason = (machine: ReturnType<typeof saved>) =>
      linkPairing({ ...ready, machine, access: "pending", prepared: false });
    expect(reason(saved({ phase: "reconnecting", error: "refused" }))).toEqual({
      kind: "unavailable",
      reason: "reconnecting",
    });
    expect(reason(saved({ phase: "offline" }))).toMatchObject({ reason: "offline" });
    expect(reason(saved({ phase: "reconnecting", isError: true }))).toMatchObject({
      reason: "failed",
    });
    expect(reason(saved({}, false))).toEqual({ kind: "unavailable", reason: "disabled" });
    expect(reason(saved({ phase: "error" }))).toMatchObject({ reason: "failed" });
    expect(reason(saved({ phase: "connecting" }))).toMatchObject({ reason: "connecting" });
    // A failed attempt is not a reason to ask for a code while the machine is away.
    expect(
      linkPairing({ ...ready, machine: saved({ phase: "reconnecting" }), mintFailed: true }),
    ).toMatchObject({ kind: "unavailable" });
    // A saved machine with no address yet still says it is away, so Reconnect can find one.
    expect(
      linkPairing({ ...ready, machine: saved({ phase: "reconnecting" }), needsAddress: true }),
    ).toMatchObject({ kind: "unavailable", reason: "reconnecting" });
  });

  it("uses a typed code across connection changes, and asking to paste only while it must", () => {
    const offline = { ...ready, machine: saved({ phase: "reconnecting" }) };
    expect(linkPairing({ ...offline, pasted: true })).toEqual({ kind: "manual", denied: false });
    expect(linkPairing({ ...ready, pasted: true })).toEqual({ kind: "manual", denied: false });
    expect(linkPairing({ ...ready, access: "denied", pasted: true })).toEqual({
      kind: "manual",
      denied: true,
    });
    expect(linkPairing({ ...offline, pasteChosen: true }).kind).toBe("manual");
    expect(linkPairing({ ...ready, pasteChosen: true })).toEqual({ kind: "mint" });
    // Once codes can be created again the choice is dropped, so a later outage offers Reconnect.
    expect(staleLinkChoices({ ...ready, pasteChosen: true }).pasteChosen).toBe(true);
    expect(staleLinkChoices({ ...offline, pasteChosen: true }).pasteChosen).toBe(false);
    // A failed code is dropped while the machine is away, even with a code typed meanwhile.
    expect(staleLinkChoices({ ...offline, mintFailed: true, pasted: true }).mintFailed).toBe(true);
    expect(staleLinkChoices({ ...ready, mintFailed: true }).mintFailed).toBe(false);
  });
});

describe("linkRequestTarget", () => {
  const box = {
    environmentId: EnvironmentId.make("environment-box"),
    label: "Box",
    machine: "server",
    connected: true,
    linked: false,
    saved: null,
    urls: ["http://10.0.0.2:3773", "https://box.example.net/"],
  } as const;

  it("takes a machine from an address the agent gave only where this app already reaches it", () => {
    // Anything can answer at an address as the box, so an id beside one is not trusted.
    const unfamiliar = {
      url: "https://other.example",
      environmentId: box.environmentId,
      label: "Box",
    };
    expect(linkRequestTarget(unfamiliar, [box], null)).toEqual({ kind: "address" });
    expect(linkRequestTarget(unfamiliar, [box], box.environmentId)).toEqual({ kind: "address" });
    expect(linkRequestTargetName(unfamiliar)).toBe("https://other.example");
    // A username in the address must not pass for the host the code goes to.
    expect(linkRequestTargetName({ url: "https://box.example.net@other.example/x" })).toBe(
      "https://other.example",
    );
    // A known address in another spelling is the box, linked at its own addresses only.
    expect(linkRequestTarget({ url: "https://BOX.example.net:443/mcp" }, [box], null)).toEqual({
      kind: "machine",
      environmentId: box.environmentId,
      label: "Box",
      urls: box.urls,
      linked: false,
    });
    expect(linkRequestTarget({ url: "http://box.example.net" }, [box], null)).toEqual({
      kind: "address",
    });
    expect(linkRequestTarget({ url: "not a url" }, [box], null)).toEqual({ kind: "address" });
    expect(linkRequestTarget({ url: "blob:https://box.example.net/1" }, [box], null)).toEqual({
      kind: "address",
    });
    // A private address two machines share names neither.
    const mini = { ...box, environmentId: EnvironmentId.make("environment-mini") };
    expect(linkRequestTarget({ url: "http://10.0.0.2:3773" }, [box, mini], null)).toEqual({
      kind: "address",
    });
  });

  it("links the machine the agent named or the user picked, at the addresses this app has", () => {
    expect(linkRequestTarget({ environmentId: box.environmentId }, [box], null)).toMatchObject({
      kind: "machine",
      label: "Box",
      urls: box.urls,
    });
    expect(linkRequestTarget({}, [box], box.environmentId)).toMatchObject({ kind: "machine" });
    expect(linkRequestTarget({}, [box], ANOTHER_ADDRESS)).toEqual({ kind: "address" });
    expect(linkRequestTarget({}, [box], null)).toEqual({ kind: "none" });
  });
});

describe("linkRequestFailureMessage", () => {
  it("passes through only known user-facing errors", () => {
    expect(
      linkRequestFailureMessage({ _tag: "PeerLinkRequestError", message: "Already answered." }),
    ).toBe("Already answered.");
    expect(linkRequestFailureMessage({ _tag: "SchemaError", message: "code=abc" })).toBe(
      "Could not answer the request. Try again.",
    );
  });
});
