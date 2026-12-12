import {
  DEFAULT_IROH_RELAY_URLS,
  DEFAULT_PUBLIC_RELAY_URL,
  EnvironmentId,
  MAX_IROH_DIRECT_ADDRS,
  ORCHESTRATION_PROTOCOL_VERSION,
} from "@supaterm/contracts";
import { describe, expect, it } from "@effect/vitest";
import * as Option from "effect/Option";

import {
  BearerConnectionProfile,
  BearerConnectionTarget,
  type ConnectionCatalogEntry,
  type ConnectionRoute,
  SshConnectionTarget,
} from "./index.ts";
import {
  advertisedConnectionRoutes,
  advertisedIrohRelayUrls,
  credentialAllowsAddress,
  credentialConnectionId,
  connectionRouteAddress,
  connectionRouteId,
  connectionRouteKind,
  connectionRouteLabel,
  connectionRoutes,
  entryWithRoutes,
  insertRoute,
  isDirectUploadConnection,
  isLearned,
  mergeLearnedRoutes,
  pairingFallbackRoutes,
  routeKeepsItsHost,
  routesAfterRemoving,
  routeHttpBaseUrl,
  sendsTokenInClear,
  upsertRoute,
  usableRoutes,
} from "./routes.ts";

const environmentId = EnvironmentId.make("environment-routes");
const credential = "bearer:environment-routes";

function route(
  httpBaseUrl: string,
  connectionId = credential,
  environment = environmentId,
): ConnectionRoute {
  const target = new BearerConnectionTarget({
    environmentId: environment,
    label: "Remote",
    connectionId,
  });
  return {
    target,
    profile: Option.some(
      new BearerConnectionProfile({
        connectionId,
        environmentId: environment,
        label: "Remote",
        httpBaseUrl,
        wsBaseUrl: httpBaseUrl.replace(/^http/, "ws"),
      }),
    ),
  };
}

describe("connection routes", () => {
  it("orders LAN ahead of VPN and public routes", () => {
    const publicRoute = route("https://remote.example.test", "public");
    const vpnRoute = route("http://100.100.10.2:4389", "vpn");
    const lanRoute = route("http://192.168.1.20:4389", "lan");
    expect(connectionRouteKind(lanRoute)).toBe("lan");
    expect(connectionRouteKind(vpnRoute)).toBe("vpn");
    expect(
      insertRoute(insertRoute([publicRoute], vpnRoute), lanRoute).map((item) =>
        connectionRouteKind(item),
      ),
    ).toEqual(["lan", "vpn", "public"]);
  });

  it("learns both direct endpoint kinds while reusing the paired credential", () => {
    const active = route("http://192.168.1.30:4389");
    const entry = entryWithRoutes(
      { target: active.target, profile: active.profile, enabled: true },
      [active],
    );
    const learned = mergeLearnedRoutes({
      entry,
      activeRoute: active,
      reported: [
        { httpBaseUrl: "http://192.168.1.20:4389/" },
        { httpBaseUrl: "http://100.100.10.2:4389/" },
      ],
      allowInsecure: true,
    });
    expect(learned).not.toBeNull();
    expect(learned).toHaveLength(3);
    const learnedRoutes = learned?.filter(isLearned) ?? [];
    expect(learnedRoutes).toHaveLength(2);
    expect(
      learnedRoutes.map((item) =>
        item.target._tag === "BearerConnectionTarget" ? item.target.connectionId : "",
      ),
    ).toEqual([
      "learned:environment-routes:http://192.168.1.20:4389@bearer:environment-routes",
      "learned:environment-routes:http://100.100.10.2:4389@bearer:environment-routes",
    ]);
  });

  it("knows which addresses reach the same machine on every network", () => {
    const tailnetIp = route("http://100.101.102.103:3773/", "ts-ip");
    const profile = Option.getOrThrow(tailnetIp.profile) as BearerConnectionProfile;
    const marked = {
      target: tailnetIp.target,
      profile: Option.some(new BearerConnectionProfile({ ...profile, network: "tailscale" })),
    };
    expect(routeKeepsItsHost(route("https://desk.example.com/", "public"))).toBe(true);
    expect(routeKeepsItsHost(route("https://desk.tail1234.ts.net/", "ts-tls"))).toBe(true);
    expect(routeKeepsItsHost(route("http://127.0.0.1:3773/", "lo"))).toBe(true);
    // With Tailscale down, a plain http tailnet address can reach another host:
    // carrier networks use 100.64.0.0/10 too, and nothing proves who answers.
    expect(routeKeepsItsHost(route("http://desk.tail1234.ts.net:3773/", "ts"))).toBe(false);
    expect(routeKeepsItsHost(marked)).toBe(false);
    expect(routeKeepsItsHost(tailnetIp)).toBe(false);
    expect(routeKeepsItsHost(route("http://192.168.1.10:3773/", "lan"))).toBe(false);
    expect(routeKeepsItsHost(route("http://desk.example.com/", "http"))).toBe(false);
  });

  it("takes large uploads only on loopback and Tailscale routes it reaches itself", () => {
    const direct = (httpBaseUrl: string, tailscalePeer?: boolean) =>
      isDirectUploadConnection({ target: route(httpBaseUrl).target, httpBaseUrl }, tailscalePeer);
    expect(direct("http://127.0.0.1:3773/")).toBe(true);
    expect(direct("https://desk.tail1234.ts.net/")).toBe(true);
    expect(direct("http://100.101.102.103:3773/")).toBe(true);
    expect(direct("http://192.168.1.10:3773/")).toBe(false);
    expect(direct("https://desk.example.com/")).toBe(false);
    // A short MagicDNS name or a custom control server's domain also resolves off the tailnet,
    // so only the server's view of the peer counts.
    expect(direct("http://desk:3773/")).toBe(false);
    expect(direct("http://desk:3773/", true)).toBe(true);
    expect(direct("https://desk.headscale.example.com/", true)).toBe(true);
    expect(direct(relayEndpoint, true)).toBe(false);
    // The relay gateway is on loopback; the host says whether the tunnel itself runs direct.
    const gateway = "http://127.0.0.1:41000/";
    const relayed = (tailscalePeer?: boolean) =>
      isDirectUploadConnection(
        { target: route(gateway).target, httpBaseUrl: gateway, connectionMethod: "relay" },
        tailscalePeer,
      );
    expect(relayed()).toBe(false);
    expect(relayed(true)).toBe(true);
    expect(isDirectUploadConnection(null)).toBe(false);
  });

  it.each([true, false])(
    "preserves custom relay configuration when tailnet provenance becomes %s",
    (tailscale) => {
      const paired = route("http://100.100.10.2:4389");
      const profile = Option.getOrThrow(paired.profile);
      if (profile._tag !== "BearerConnectionProfile") throw new Error("Expected bearer profile");
      const active: ConnectionRoute = {
        target: paired.target,
        profile: Option.some(
          new BearerConnectionProfile({
            ...profile,
            relayUrl: "https://custom-relay.example.test",
            ...(tailscale ? {} : { network: "tailscale" as const }),
          }),
        ),
      };
      const updated = mergeLearnedRoutes({
        entry: { target: active.target, profile: active.profile, enabled: true },
        activeRoute: active,
        reported: [
          { httpBaseUrl: "http://100.100.10.2:4389", kind: tailscale ? "tailnet" : "vpn" },
        ],
        allowInsecure: true,
      });
      expect(updated).not.toBeNull();
      const next = Option.getOrThrow(updated![0]!.profile);
      expect(next._tag).toBe("BearerConnectionProfile");
      if (next._tag !== "BearerConnectionProfile") throw new Error("Expected bearer profile");
      expect(next.relayUrl).toBe("https://custom-relay.example.test");
      expect(next.network).toBe(tailscale ? "tailscale" : undefined);
    },
  );

  it("drops learned routes when the paired route is removed", () => {
    const active = route("http://192.168.1.30:4389");
    const learned = mergeLearnedRoutes({
      entry: { target: active.target, profile: active.profile, enabled: true },
      activeRoute: active,
      reported: [{ httpBaseUrl: "http://192.168.1.20:4389/" }],
      allowInsecure: true,
    })!;
    const learnedRoute = learned.find(isLearned)!;
    expect(
      routesAfterRemoving(
        learned,
        learnedRoute.target._tag === "BearerConnectionTarget"
          ? learnedRoute.target.connectionId
          : "",
      ),
    ).toHaveLength(1);
    expect(routesAfterRemoving(learned, credential)).toHaveLength(0);
  });

  it("offers the other addresses of the saved environment a pairing link points at", () => {
    const tailnet = route("https://minim5.tail.ts.net/", "tailnet");
    const lan = route("http://192.168.1.20:4389/", "learned-lan");
    const ssh: ConnectionRoute = {
      target: new SshConnectionTarget({ environmentId, label: "Remote", connectionId: "ssh" }),
      profile: Option.none(),
    };
    const entry = entryWithRoutes(
      { target: tailnet.target, profile: tailnet.profile, enabled: true },
      [lan, tailnet, route("https://minim5.tail.ts.net/other-path/", "tailnet-duplicate"), ssh],
    );
    const entries = new Map([[environmentId, entry]]);

    expect(pairingFallbackRoutes(entries, "http://192.168.1.20:4389/", undefined)).toEqual({
      environmentId,
      routes: [{ httpBaseUrl: "https://minim5.tail.ts.net/" }],
    });
    expect(pairingFallbackRoutes(entries, "http://192.168.1.30:4389/", undefined)).toBeNull();
  });

  it("offers no fallback when two saved environments share the address", () => {
    const lan = route("http://192.168.1.20:4389/", "lan");
    const home = entryWithRoutes({ target: lan.target, profile: lan.profile, enabled: true }, [
      lan,
      route("https://minim5.tail.ts.net/", "tailnet"),
    ]);
    const officeId = EnvironmentId.make("environment-office");
    const officeLan = route("http://192.168.1.20:4389/", "office-lan", officeId);
    const office = { target: officeLan.target, profile: officeLan.profile, enabled: true };

    expect(
      pairingFallbackRoutes(
        new Map([[environmentId, home]]),
        "http://192.168.1.20:4389/",
        undefined,
      ),
    ).not.toBeNull();
    expect(
      pairingFallbackRoutes(
        new Map([
          [environmentId, home],
          [officeId, office],
        ]),
        "http://192.168.1.20:4389/",
        undefined,
      ),
    ).toBeNull();
  });

  it("pairs a route added to a named environment through its saved addresses", () => {
    const tailnet = route("https://minim5.tail.ts.net/", "tailnet");
    const entry = { target: tailnet.target, profile: tailnet.profile, enabled: true };
    const entries = new Map([[environmentId, entry]]);

    expect(pairingFallbackRoutes(entries, "http://192.168.1.99:4389/", undefined)).toBeNull();
    expect(pairingFallbackRoutes(entries, "http://192.168.1.99:4389/", environmentId)).toEqual({
      environmentId,
      routes: [{ httpBaseUrl: "https://minim5.tail.ts.net/" }],
    });
  });

  it("puts a newly paired route ahead of saved routes of the same kind", () => {
    const lan = route("http://192.168.1.10:3773/", "lan");
    const tailnet = route("https://desk.tail1234.ts.net/", "tailnet");
    const pasted = route("http://192.168.1.11:3773/", "lan-2");
    expect(upsertRoute([lan, tailnet], pasted)).toEqual([pasted, lan, tailnet]);
  });
});

const relayEndpoint = `https://${"11".repeat(16)}.${"22".repeat(16)}.relay.supaterm.alt/`;
const relayAdvertisement = { relayEndpoint, relayUrl: "wss://relay.example.test" };
const environment = {
  environmentId,
  label: "Test",
  platform: { os: "linux", arch: "x64" } as const,
  serverVersion: "test",
  orchestrationProtocolVersion: ORCHESTRATION_PROTOCOL_VERSION,
  capabilities: {},
};
const active = route("http://192.168.1.20:4389/");
const baseEntry = { ...active, enabled: true };
const learnRelay = (overrides: Partial<Parameters<typeof mergeLearnedRoutes>[0]> = {}) =>
  mergeLearnedRoutes({
    entry: baseEntry,
    activeRoute: active,
    allowInsecure: true,
    allowRelay: true,
    relayAdvertisement,
    ...overrides,
  });

describe("relay route advertisements", () => {
  it.each([undefined, "wss://custom-relay.example.test/relay"])(
    "displays the encrypted relay server while retaining the host identity: %s",
    (relayUrl) => {
      const relay = route(relayEndpoint);
      const profile = Option.getOrThrow(relay.profile);
      if (profile._tag !== "BearerConnectionProfile") throw new Error("Expected bearer profile");
      const saved = {
        ...relay,
        profile: Option.some(
          new BearerConnectionProfile({
            ...profile,
            ...(relayUrl === undefined ? {} : { relayUrl }),
          }),
        ),
      };

      expect(connectionRouteKind(saved)).toBe("relay");
      expect(connectionRouteLabel(saved)).toBe("Encrypted Relay");
      const legacy = relayUrl ?? DEFAULT_PUBLIC_RELAY_URL;
      expect(connectionRouteAddress(saved)).toBe(legacy);
      expect(routeHttpBaseUrl(saved)).toBe(relayEndpoint);

      // A host on the new transport shows that relay, unless its doorway fell back.
      const marked = {
        ...saved,
        profile: Option.some(
          new BearerConnectionProfile({
            ...Option.getOrThrow(saved.profile),
            iroh: { relayUrls: ["https://iroh.example/"] },
          }),
        ),
      };
      expect(
        ([undefined, "iroh-relay", "iroh-direct", "relay", "direct"] as const).map((via) =>
          connectionRouteAddress(marked, via),
        ),
      ).toEqual([
        "https://iroh.example",
        "https://iroh.example",
        "https://iroh.example",
        legacy,
        legacy,
      ]);
    },
  );

  it("keeps relay after direct and SSH routes", () => {
    const relay = route(relayEndpoint);
    const direct = route("http://192.168.1.20:4389/", "lan");
    const publicRoute = route("https://remote.example.test", "public");
    const ssh = {
      target: new SshConnectionTarget({ environmentId, label: "SSH", connectionId: "ssh" }),
      profile: Option.none(),
    };

    expect(insertRoute([direct, publicRoute, ssh], relay)).toEqual([
      direct,
      publicRoute,
      ssh,
      relay,
    ]);
    expect(insertRoute(insertRoute([relay], ssh), publicRoute)).toEqual([publicRoute, ssh, relay]);
  });

  it("does not identify ordinary or malformed public addresses as encrypted relay", () => {
    const ordinary = route("https://remote.example.test");
    const malformed = route("https://bad.relay.supaterm.alt");

    expect(connectionRouteKind(ordinary)).toBe("public");
    expect(connectionRouteAddress(ordinary)).toBe("https://remote.example.test");
    expect(connectionRouteKind(malformed)).toBe("public");
  });

  it("learns relay after direct routes with the existing credential and custom server", () => {
    const routes = learnRelay({
      reported: [{ httpBaseUrl: "http://100.100.10.2:4389/", kind: "tailnet" }],
    })!;
    expect(routes.map(connectionRouteKind)).toEqual(["lan", "tailnet", "relay"]);
    expect(credentialConnectionId(connectionRouteId(routes[2]!.target))).toBe(credential);
    expect(Option.getOrThrow(routes[2]!.profile)).toMatchObject({
      httpBaseUrl: relayEndpoint,
      relayUrl: relayAdvertisement.relayUrl,
      learned: true,
    });
    expect(
      learnRelay({
        entry: entryWithRoutes(baseEntry, routes),
        reported: [{ httpBaseUrl: "http://100.100.10.2:4389/", kind: "tailnet" }],
      }),
    ).toBeNull();
  });

  it("updates a learned relay URL in place without resetting route preference or credential", () => {
    const learned = learnRelay()![1]!;
    const entry = entryWithRoutes(baseEntry, [learned, active]);
    const updated = learnRelay({
      entry,
      relayAdvertisement: { ...relayAdvertisement, relayUrl: "wss://next.example.test/relay/" },
    })!;
    expect(updated.map((route) => route.target)).toEqual([learned.target, active.target]);
    expect(Option.getOrThrow(updated[0]!.profile)).toMatchObject({
      relayUrl: "wss://next.example.test/relay",
    });
  });

  it.each([
    undefined,
    { relayEndpoint: "https://ordinary.example.test", relayUrl: "wss://relay.example.test" },
    { relayEndpoint: "https://bad.relay.supaterm.alt", relayUrl: "wss://relay.example.test" },
    { relayEndpoint, relayUrl: "https://relay.example.test" },
  ])("preserves learned relay for unknown or malformed advertisements: %j", (advertisement) => {
    const routes = learnRelay()!;
    expect(
      learnRelay({ entry: entryWithRoutes(baseEntry, routes), relayAdvertisement: advertisement }),
    ).toBeNull();
  });

  it("withdraws only learned relay while retaining direct routes and explicit relay routes", () => {
    const routes = learnRelay({
      reported: [{ httpBaseUrl: "http://100.100.10.2:4389/", kind: "tailnet" }],
    })!;
    const explicit = route(relayEndpoint, "explicit-relay");
    const next = learnRelay({
      entry: entryWithRoutes(baseEntry, [...routes, explicit]),
      relayAdvertisement: null,
    })!;
    expect(next).toEqual([routes[0], routes[1], explicit]);
    expect(routesAfterRemoving(routes, credential)).toEqual([]);
  });

  it("preserves explicit relay metadata and avoids duplicating the same relay identity", () => {
    const explicit = route(relayEndpoint, "explicit-relay");
    expect(learnRelay({ entry: entryWithRoutes(baseEntry, [active, explicit]) })).toBeNull();
  });

  it("does not learn relay on unsupported clients and preserves previously saved relay", () => {
    expect(learnRelay({ allowRelay: false })).toBeNull();
    expect(
      learnRelay({
        entry: entryWithRoutes(baseEntry, learnRelay()!),
        allowRelay: false,
        relayAdvertisement: null,
      }),
    ).toBeNull();
  });

  it("keeps direct and relay advertisements independent", () => {
    const routes = learnRelay({
      reported: [{ httpBaseUrl: "http://100.100.10.2:4389/", kind: "tailnet" }],
    })!;
    expect(
      learnRelay({
        entry: entryWithRoutes(baseEntry, routes),
        reported: [],
        relayAdvertisement: undefined,
      }),
    ).toEqual([routes[0], routes[2]]);
    expect(
      learnRelay({ reported: [{ httpBaseUrl: relayEndpoint }], relayAdvertisement: undefined }),
    ).toBeNull();
  });

  it("treats missing relay fields as withdrawn and partial fields as unknown", () => {
    expect(advertisedConnectionRoutes({ environment }).relayAdvertisement).toBeNull();
    expect(
      advertisedConnectionRoutes({ environment: { ...environment, ...relayAdvertisement } })
        .relayAdvertisement,
    ).toEqual(relayAdvertisement);
    expect(
      advertisedConnectionRoutes({ environment: { ...environment, relayEndpoint } })
        .relayAdvertisement,
    ).toBeUndefined();
  });
});

describe("plain HTTP learned routes", () => {
  const LAN = route("http://192.168.1.10:3773/", "lan");
  const PUBLIC = route("https://desk.example.com/", "public");
  const RELAY = route(relayEndpoint, "relay");
  const base = { target: PUBLIC.target, profile: PUBLIC.profile, enabled: true };
  const ids = (routes: ReadonlyArray<ConnectionRoute> | null) =>
    routes?.map((item) => connectionRouteId(item.target)) ?? null;
  const learnedRoute = (connectionId: string, httpBaseUrl: string): ConnectionRoute => {
    const plain = route(httpBaseUrl, connectionId);
    const profile = Option.getOrThrow(plain.profile);
    if (profile._tag !== "BearerConnectionProfile") throw new Error("Expected bearer profile");
    return {
      target: plain.target,
      profile: Option.some(new BearerConnectionProfile({ ...profile, learned: true })),
    };
  };
  const withTailscaleLabel = (learned: ConnectionRoute): ConnectionRoute => {
    const profile = Option.getOrThrow(learned.profile);
    if (profile._tag !== "BearerConnectionProfile") throw new Error("Expected bearer profile");
    return {
      target: learned.target,
      profile: Option.some(new BearerConnectionProfile({ ...profile, network: "tailscale" })),
    };
  };

  it("keeps a token paired over HTTPS off plain HTTP addresses outside the tailnet", () => {
    const routes = mergeLearnedRoutes({
      entry: entryWithRoutes(base, [PUBLIC]),
      activeRoute: PUBLIC,
      reported: [
        { kind: "lan", httpBaseUrl: "http://192.168.1.10:3773/" },
        { kind: "tailnet", httpBaseUrl: "http://100.101.102.103:3773/" },
        { kind: "tailnet", httpBaseUrl: "https://desk.tail1234.ts.net/" },
      ],
      allowInsecure: true,
    });
    expect(ids(routes)).toEqual([
      `learned:${environmentId}:http://100.101.102.103:3773@public`,
      `learned:${environmentId}:https://desk.tail1234.ts.net@public`,
      "public",
    ]);
  });

  it("learns plain HTTP LAN addresses over a token paired over plain HTTP", () => {
    const routes = mergeLearnedRoutes({
      entry: entryWithRoutes(base, [LAN, RELAY]),
      activeRoute: LAN,
      reported: [{ kind: "lan", httpBaseUrl: "http://10.0.0.42:3773/" }],
      allowInsecure: true,
    });
    expect(ids(routes)).toEqual([
      "lan",
      `learned:${environmentId}:http://10.0.0.42:3773@lan`,
      "relay",
    ]);
  });

  it("keeps a token paired over the relay off plain HTTP LAN and tailnet addresses", () => {
    const lanOrigin = "http://10.0.0.42:3773";
    const tailnetOrigin = "http://100.101.102.103:3773";
    const stale = learnedRoute(`learned:${environmentId}:${lanOrigin}@public`, `${lanOrigin}/`);
    const overRelay = learnedRoute(`learned:${environmentId}:${lanOrigin}@relay`, `${lanOrigin}/`);
    const tailnetOverRelay = withTailscaleLabel(
      learnedRoute(`learned:${environmentId}:${tailnetOrigin}@relay`, `${tailnetOrigin}/`),
    );
    const entry = entryWithRoutes(base, [stale, PUBLIC, RELAY]);
    expect(ids(usableRoutes(entry))).toEqual(["public", "relay"]);
    const routes = mergeLearnedRoutes({
      entry,
      activeRoute: RELAY,
      reported: [
        { kind: "lan", httpBaseUrl: `${lanOrigin}/` },
        { kind: "tailnet", httpBaseUrl: `${tailnetOrigin}/` },
      ],
      allowInsecure: true,
    });
    expect(ids(routes)).toEqual(["public", "relay"]);
    const persisted = [overRelay, tailnetOverRelay, RELAY];
    expect(sendsTokenInClear(persisted, overRelay)).toBe(true);
    expect(sendsTokenInClear(persisted, tailnetOverRelay)).toBe(true);
    expect(ids(usableRoutes(entryWithRoutes(base, persisted)))).toEqual(["relay"]);
  });

  it("trusts a tailnet label only on a tailnet address", () => {
    const publicOrigin = "http://203.0.113.7:3773";
    const routes = mergeLearnedRoutes({
      entry: entryWithRoutes(base, [PUBLIC]),
      activeRoute: PUBLIC,
      reported: [{ kind: "tailnet", httpBaseUrl: `${publicOrigin}/` }],
      allowInsecure: true,
    });
    expect(routes).toBeNull();
    const labelled = withTailscaleLabel(
      learnedRoute(`learned:${environmentId}:${publicOrigin}@public`, `${publicOrigin}/`),
    );
    expect(connectionRouteKind(labelled)).toBe("public");
    expect(sendsTokenInClear([labelled, PUBLIC], labelled)).toBe(true);
    expect(ids(usableRoutes(entryWithRoutes(base, [labelled, PUBLIC])))).toEqual(["public"]);
  });

  it("refuses an HTTPS route whose WebSocket is unencrypted, even with its own token", () => {
    const mixed = route("https://desk.example.com/", "mixed");
    const profile = Option.getOrThrow(mixed.profile);
    if (profile._tag !== "BearerConnectionProfile") throw new Error("Expected bearer profile");
    const downgraded: ConnectionRoute = {
      target: mixed.target,
      profile: Option.some(
        new BearerConnectionProfile({ ...profile, wsBaseUrl: "ws://desk.example.com/" }),
      ),
    };
    const entry = entryWithRoutes(base, [downgraded, LAN]);
    expect(ids(usableRoutes(entry))).toEqual(["lan"]);
  });

  it("lets a moved route carry its token in the clear only where it was paired that way", () => {
    expect(credentialAllowsAddress(LAN, "http://10.0.0.42:3773/")).toBe(true);
    expect(credentialAllowsAddress(PUBLIC, "http://10.0.0.42:3773/")).toBe(false);
    expect(credentialAllowsAddress(PUBLIC, "http://100.101.102.103:3773/")).toBe(true);
    expect(credentialAllowsAddress(RELAY, "http://10.0.0.42:3773/")).toBe(false);
    expect(credentialAllowsAddress(RELAY, "http://100.101.102.103:3773/")).toBe(false);
    expect(credentialAllowsAddress(RELAY, "http://127.0.0.1:44000/")).toBe(true);
  });

  it("keeps a relay-paired route on relay addresses so a second edit can't reach plain HTTP", () => {
    expect(credentialAllowsAddress(RELAY, "https://desk.example.com/")).toBe(false);
    expect(credentialAllowsAddress(RELAY, routeHttpBaseUrl(RELAY)!)).toBe(true);
    expect(credentialAllowsAddress(PUBLIC, "https://desk.example.com/")).toBe(true);
  });
});

describe("direct tunnel candidates", () => {
  const RELAY = route(relayEndpoint, "relay");
  const entry = { target: RELAY.target, profile: RELAY.profile, enabled: true };
  const urls = ["ws://192.168.1.10:3773", "ws://100.101.102.103:3773"];
  const tunnelUrls = (routes: ReadonlyArray<ConnectionRoute> | null) =>
    routes?.map((item) => {
      const profile = Option.getOrThrow(item.profile);
      return profile._tag === "BearerConnectionProfile" ? profile.directTunnelUrls : undefined;
    }) ?? null;
  const merge = (
    saved: ConnectionCatalogEntry,
    tunnelEndpoints: Parameters<typeof mergeLearnedRoutes>[0]["tunnelEndpoints"],
  ) =>
    mergeLearnedRoutes({
      entry: saved,
      activeRoute: RELAY,
      allowInsecure: true,
      allowRelay: true,
      tunnelEndpoints,
    });

  it("saves the host's tunnel candidates on the relay route it advertises them for", () => {
    const routes = merge(entry, { address: relayEndpoint.replace(/\/$/, ""), urls });
    expect(routes?.map((item) => item.target)).toEqual([RELAY.target]);
    expect(tunnelUrls(routes)).toEqual([urls]);
    expect(merge(entryWithRoutes(entry, routes!), { address: relayEndpoint, urls })).toBeNull();
  });

  it("ignores candidates advertised for another relay address", () => {
    const other = `https://${"33".repeat(16)}.${"44".repeat(16)}.relay.supaterm.alt/`;
    expect(merge(entry, { address: other, urls })).toBeNull();
    expect(merge(entry, { address: "https://desk.example.com", urls })).toBeNull();
  });

  it("clears saved candidates when the host stops advertising them", () => {
    const saved = entryWithRoutes(entry, merge(entry, { address: relayEndpoint, urls })!);
    expect(merge(saved, undefined)).toBeNull();
    expect(tunnelUrls(merge(saved, null))).toEqual([undefined]);
  });

  it("reads an omitted tunnel advertisement as none", () => {
    expect(advertisedConnectionRoutes({ environment }).tunnelEndpoints).toBeNull();
    expect(
      advertisedConnectionRoutes({ environment, tunnelEndpoints: { address: relayEndpoint, urls } })
        .tunnelEndpoints,
    ).toEqual({ address: relayEndpoint, urls });
  });

  it("offers the candidates when pairing falls back to the relay route", () => {
    const saved = entryWithRoutes(entry, merge(entry, { address: relayEndpoint, urls })!);
    expect(
      pairingFallbackRoutes(
        new Map([[environmentId, saved]]),
        "http://10.0.0.9:3773/",
        environmentId,
      ),
    ).toEqual({
      environmentId,
      routes: [{ httpBaseUrl: relayEndpoint, directTunnelUrls: urls }],
    });
  });
});

describe("new transport marker", () => {
  const PAIRED = route(relayEndpoint, "relay");
  const entry = entryWithRoutes(baseEntry, [active, PAIRED]);
  const otherHost = `https://${"33".repeat(16)}.${"44".repeat(16)}.relay.supaterm.alt/`;
  const speaksIroh = { ...relayAdvertisement, irohRelayUrls: DEFAULT_IROH_RELAY_URLS };
  const addrs = ["192.168.1.20:3773", "100.101.102.103:3773"];
  const iroh = (routes: ReadonlyArray<ConnectionRoute> | null) =>
    routes?.map((item) => {
      const profile = Option.getOrThrow(item.profile);
      return profile._tag === "BearerConnectionProfile" ? (profile.iroh ?? null) : null;
    }) ?? null;
  const marked = (overrides: Parameters<typeof learnRelay>[0] = {}) =>
    entryWithRoutes(
      baseEntry,
      learnRelay({ entry, relayAdvertisement: speaksIroh, ...overrides })!,
    );

  it("marks the paired and the learned relay route alike, changing nothing else about them", () => {
    const routes = learnRelay({ entry, relayAdvertisement: speaksIroh })!;
    expect(iroh(routes)).toEqual([null, { relayUrls: DEFAULT_IROH_RELAY_URLS }]);
    expect(routes.map((item) => item.target)).toEqual([active.target, PAIRED.target]);
    expect(routes.map((item) => Option.getOrThrow(item.profile))).toMatchObject(
      [active, PAIRED].map((item) => ({ ...Option.getOrThrow(item.profile) })),
    );
    expect(iroh(learnRelay({ relayAdvertisement: speaksIroh }))).toEqual([
      null,
      { relayUrls: DEFAULT_IROH_RELAY_URLS },
    ]);
    expect(learnRelay({ entry: marked(), relayAdvertisement: speaksIroh })).toBeNull();
  });

  it("keeps newly learned HTTPS addresses behind their Iroh pairing and respects reordering", () => {
    const input = {
      entry: entryWithRoutes(baseEntry, [PAIRED]),
      activeRoute: PAIRED,
      reported: [{ httpBaseUrl: "https://desk.tail1234.ts.net/", kind: "tailnet" }],
    };
    const routes = learnRelay({ ...input, relayAdvertisement: speaksIroh })!;
    expect(routes.map(connectionRouteKind)).toEqual(["relay", "tailnet"]);
    const saved = entryWithRoutes(baseEntry, [routes[0]!]);
    expect(learnRelay({ ...input, entry: saved, relayAdvertisement: undefined })).toEqual(routes);
    const fallback = route("https://backup.example.test/", "backup");
    const multi = entryWithRoutes(baseEntry, [PAIRED, fallback]);
    for (const activeRoute of [PAIRED, fallback]) {
      const learned = learnRelay({
        ...input,
        entry: multi,
        activeRoute,
        relayAdvertisement: speaksIroh,
      })!;
      expect(learned.map(connectionRouteKind)).toEqual(["relay", "public", "tailnet"]);
      expect(credentialConnectionId(connectionRouteId(learned[2]!.target))).toBe(
        connectionRouteId(activeRoute.target),
      );
    }
    const reordered = entryWithRoutes(baseEntry, routes.toReversed());
    expect(learnRelay({ ...input, entry: reordered, relayAdvertisement: speaksIroh })).toBeNull();
    expect(learnRelay(input)!.map(connectionRouteKind)).toEqual(["tailnet", "relay"]);
  });

  it("follows the host to other relays for the new transport", () => {
    const relays = [...DEFAULT_IROH_RELAY_URLS, "https://iroh.example.test/"] as const;
    const more = learnRelay({
      entry: marked(),
      relayAdvertisement: { ...speaksIroh, irohRelayUrls: relays },
    })!;
    expect(iroh(more)).toEqual([null, { relayUrls: relays }]);
    const moved = learnRelay({
      entry: entryWithRoutes(baseEntry, more),
      relayAdvertisement: { ...speaksIroh, irohRelayUrls: ["https://iroh.example.test/"] },
    });
    expect(iroh(moved)).toEqual([null, { relayUrls: ["https://iroh.example.test/"] }]);
  });

  it.each([
    ["no longer advertises the new transport", relayAdvertisement],
    ["turned its relay off", null],
  ])("clears the marker once the connected host %s", (_case, advertisement) => {
    expect(iroh(learnRelay({ entry: marked(), relayAdvertisement: advertisement }))).toEqual([
      null,
      null,
    ]);
  });

  it("moves the marker to the relay identity the host now advertises", () => {
    const moved = learnRelay({
      entry: marked(),
      relayAdvertisement: { ...speaksIroh, relayEndpoint: otherHost },
    })!;
    expect(moved.map(routeHttpBaseUrl)).toEqual([
      "http://192.168.1.20:4389/",
      relayEndpoint,
      otherHost,
    ]);
    expect(iroh(moved)).toEqual([null, null, { relayUrls: DEFAULT_IROH_RELAY_URLS }]);
  });

  it.each([
    ["sent no readable relay advertisement", { relayAdvertisement: undefined }],
    ["is reached from a client that cannot use the relay", { allowRelay: false }],
  ])("keeps the marker when the host %s", (_case, overrides) => {
    expect(learnRelay({ entry: marked(), ...overrides })).toBeNull();
  });

  it("saves the host's direct addresses beside the marker and drops them with it", () => {
    const endpoints = { address: relayEndpoint.replace(/\/$/, ""), addrs };
    const saved = marked({ irohEndpoints: endpoints });
    expect(iroh(connectionRoutes(saved))).toEqual([
      null,
      { relayUrls: DEFAULT_IROH_RELAY_URLS, directAddrs: addrs },
    ]);
    const again = { entry: saved, relayAdvertisement: speaksIroh };
    expect(learnRelay({ ...again, irohEndpoints: endpoints })).toBeNull();
    expect(learnRelay({ ...again, irohEndpoints: undefined })).toBeNull();
    for (const irohEndpoints of [null, { address: otherHost, addrs }]) {
      expect(iroh(learnRelay({ ...again, irohEndpoints }))).toEqual([
        null,
        { relayUrls: DEFAULT_IROH_RELAY_URLS },
      ]);
    }
    expect(
      iroh(learnRelay({ entry: saved, relayAdvertisement, irohEndpoints: endpoints })),
    ).toEqual([null, null]);
    expect(learnRelay({ entry, relayAdvertisement, irohEndpoints: endpoints })).toBeNull();
  });

  it("keeps no more direct addresses than a doorway request may carry", () => {
    const many = Array.from({ length: MAX_IROH_DIRECT_ADDRS + 4 }, (_, n) => `10.0.0.${n}:3773`);
    const saved = marked({ irohEndpoints: { address: relayEndpoint, addrs: many } });
    expect(iroh(connectionRoutes(saved))?.[1]?.directAddrs).toEqual(
      many.slice(0, MAX_IROH_DIRECT_ADDRS),
    );
  });

  it("reads the marker and the direct addresses out of a server config", () => {
    const irohEndpoints = { address: relayEndpoint, addrs };
    expect(
      advertisedConnectionRoutes({ environment: { ...environment, ...speaksIroh }, irohEndpoints }),
    ).toMatchObject({ relayAdvertisement: speaksIroh, irohEndpoints });
    expect(advertisedConnectionRoutes({ environment }).irohEndpoints).toBeNull();
  });

  it("starts a route paired at a relay address with the marker its host just reported", () => {
    expect(advertisedIrohRelayUrls(relayEndpoint, speaksIroh)).toEqual(DEFAULT_IROH_RELAY_URLS);
    expect(advertisedIrohRelayUrls(relayEndpoint, relayAdvertisement)).toBeUndefined();
    expect(advertisedIrohRelayUrls(otherHost, speaksIroh)).toBeUndefined();
    expect(advertisedIrohRelayUrls("https://desk.example.com/", speaksIroh)).toBeUndefined();
  });

  it("offers the new transport when pairing falls back to a marked route", () => {
    expect(
      pairingFallbackRoutes(
        new Map([[environmentId, marked()]]),
        "http://10.0.0.9:3773/",
        environmentId,
      )?.routes,
    ).toEqual([
      { httpBaseUrl: "http://192.168.1.20:4389/" },
      { httpBaseUrl: relayEndpoint, iroh: { relayUrls: DEFAULT_IROH_RELAY_URLS } },
    ]);
  });
});
