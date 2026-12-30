import { EnvironmentId } from "@supaterm/contracts/baseSchemas";
import { ORCHESTRATION_PROTOCOL_VERSION } from "@supaterm/contracts/environment";
import { DEFAULT_IROH_RELAY_URLS, MAX_IROH_DIRECT_ADDRS } from "@supaterm/contracts/relay";
import { describe, expect, it } from "@effect/vitest";
import * as Option from "effect/Option";

import {
  BearerConnectionProfile,
  BearerConnectionTarget,
  type ConnectionRoute,
  SshConnectionTarget,
} from "./index.ts";
import {
  advertisedConnectionRoutes,
  advertisedIrohRelayUrls,
  canEditRouteAddress,
  credentialAllowsAddress,
  credentialConnectionId,
  connectionRouteAddress,
  connectionRouteId,
  connectionRouteKind,
  connectionRouteLabelText,
  connectionRoutes,
  entryWithRoutes,
  insertRoute,
  indirectUploadRoute,
  isDirectUploadConnection,
  isLearned,
  mergeLearnedRoutes,
  pairingFallbackRoutes,
  routeKeepsItsHost,
  routesAfterRemoving,
  routeHttpBaseUrl,
  savedAddressesKey,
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
    const nas = route("http://nas.lan:3773/", "nas");
    expect(insertRoute([vpnRoute], nas)).toEqual([nas, vpnRoute]);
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

  it("takes large uploads on direct loopback, LAN and Tailscale routes", () => {
    const direct = (httpBaseUrl: string, tailscalePeer?: boolean) =>
      isDirectUploadConnection({ target: route(httpBaseUrl).target, httpBaseUrl }, tailscalePeer);
    expect(direct("http://127.0.0.1:3773/")).toBe(true);
    expect(direct("https://desk.tail1234.ts.net/")).toBe(true);
    expect(direct("http://100.101.102.103:3773/")).toBe(true);
    expect(direct("http://192.168.1.10:3773/")).toBe(true);
    expect(direct("http://desk:3773/")).toBe(true);
    expect(direct("https://desk.example.com/")).toBe(false);
    expect(direct("https://desk.headscale.example.com/", true)).toBe(true);
    expect(direct(relayEndpoint, true)).toBe(false);
    // The relay gateway is on loopback; the host says whether the tunnel itself runs direct.
    const gateway = "http://127.0.0.1:41000/";
    const relayed = (tailscalePeer?: boolean) =>
      isDirectUploadConnection(
        { target: route(gateway).target, httpBaseUrl: gateway, connectionMethod: "relay" },
        tailscalePeer,
      );
    const indirect = (httpBaseUrl: string, connectionMethod?: "relay") =>
      indirectUploadRoute({
        target: route(httpBaseUrl).target,
        httpBaseUrl,
        ...(connectionMethod && { connectionMethod }),
      });
    expect(indirect(gateway, "relay")).toBe("relay");
    expect(indirect(relayEndpoint)).toBe("relay");
    expect(indirect("https://desk.example.com/")).toBe("other");
    expect(indirect(gateway)).toBeNull();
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
            iroh: { relayUrls: ["https://custom-relay.example.test/"] },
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
      expect(next.iroh?.relayUrls).toEqual(["https://custom-relay.example.test/"]);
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
const relayAdvertisement = {
  relayEndpoint,
  irohRelayUrls: ["https://relay.example.test/"] as const,
};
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

describe("saved addresses key", () => {
  const lan = route("http://192.168.1.20:4389");
  const tailnet = route("https://remote.example.ts.net", "tailnet");
  const entry = { ...lan, enabled: true };
  const both = entryWithRoutes(entry, [lan, tailnet]);

  it("changes with the saved addresses, not with their order", () => {
    expect(savedAddressesKey(entryWithRoutes(entry, [tailnet, lan]))).toBe(savedAddressesKey(both));
    expect(savedAddressesKey(both)).not.toBe(savedAddressesKey(entry));
    expect(
      savedAddressesKey(entryWithRoutes(entry, [lan, route("https://other.example", "tailnet")])),
    ).not.toBe(savedAddressesKey(both));
  });

  it("ignores learned addresses", () => {
    const learned = mergeLearnedRoutes({
      entry,
      activeRoute: lan,
      reported: [{ httpBaseUrl: "http://192.168.1.21:4389" }],
      allowInsecure: true,
    })!;
    expect(learned).toHaveLength(2);
    expect(savedAddressesKey(entryWithRoutes(entry, learned))).toBe(savedAddressesKey(entry));
  });

  it("only lets the user edit the paired direct address, even with a relay first", () => {
    const relay = route(relayEndpoint, "relay");
    const learned = mergeLearnedRoutes({
      entry,
      activeRoute: lan,
      reported: [{ httpBaseUrl: "http://192.168.1.21:4389" }],
      allowInsecure: true,
    })!.find(isLearned)!;
    const mixed = entryWithRoutes(entry, [relay, learned, lan]);
    expect(canEditRouteAddress(entry, credential)).toBe(true);
    expect(canEditRouteAddress(mixed, credential)).toBe(true);
    expect(canEditRouteAddress(mixed, connectionRouteId(learned.target))).toBe(false);
    expect(canEditRouteAddress(mixed, "relay")).toBe(false);
  });
});

describe("relay route advertisements", () => {
  it.each([undefined, "https://custom-relay.example.test/"])(
    "hides the encrypted relay server while retaining the host identity: %s",
    (relayUrl) => {
      const relay = route(relayEndpoint);
      const profile = Option.getOrThrow(relay.profile);
      if (profile._tag !== "BearerConnectionProfile") throw new Error("Expected bearer profile");
      const saved = {
        ...relay,
        profile: Option.some(
          new BearerConnectionProfile({
            ...profile,
            ...(relayUrl === undefined ? {} : { iroh: { relayUrls: [relayUrl] } }),
          }),
        ),
      };

      expect(connectionRouteKind(saved)).toBe("relay");
      expect(connectionRouteLabelText(saved)).toBe("Encrypted Relay");
      expect(connectionRouteAddress(saved)).toBeNull();
      expect(routeHttpBaseUrl(saved)).toBe(relayEndpoint);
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
      iroh: { relayUrls: relayAdvertisement.irohRelayUrls },
      learned: true,
    });
    expect(
      learnRelay({
        entry: entryWithRoutes(baseEntry, routes),
        reported: [{ httpBaseUrl: "http://100.100.10.2:4389/", kind: "tailnet" }],
      }),
    ).toBeNull();
  });

  it("updates a learned route's relays in place without resetting route preference or credential", () => {
    const learned = learnRelay()![1]!;
    const entry = entryWithRoutes(baseEntry, [learned, active]);
    const updated = learnRelay({
      entry,
      relayAdvertisement: { relayEndpoint, irohRelayUrls: ["https://next.example.test/"] },
    })!;
    expect(updated.map((route) => route.target)).toEqual([learned.target, active.target]);
    expect(Option.getOrThrow(updated[0]!.profile)).toMatchObject({
      iroh: { relayUrls: ["https://next.example.test/"] },
    });
  });

  it.each([
    undefined,
    { relayEndpoint: "https://ordinary.example.test" },
    { relayEndpoint: "https://bad.relay.supaterm.alt" },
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
    const routes = learnRelay({ entry: entryWithRoutes(baseEntry, [active, explicit]) })!;
    expect(routes.map((item) => item.target)).toEqual([active.target, explicit.target]);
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

  it("treats a missing relay address as withdrawn", () => {
    expect(advertisedConnectionRoutes({ environment }).relayAdvertisement).toBeNull();
    expect(
      advertisedConnectionRoutes({ environment: { ...environment, ...relayAdvertisement } })
        .relayAdvertisement,
    ).toEqual(relayAdvertisement);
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

describe("what a relay route knows of its host", () => {
  const PAIRED = route(relayEndpoint, "relay");
  const entry = entryWithRoutes(baseEntry, [active, PAIRED]);
  const otherHost = `https://${"33".repeat(16)}.${"44".repeat(16)}.relay.supaterm.alt/`;
  const relayUrls = DEFAULT_IROH_RELAY_URLS;
  const advertised = { relayEndpoint, irohRelayUrls: relayUrls };
  const addrs = ["192.168.1.20:3773", "100.101.102.103:3773"];
  const endpoints = {
    address: relayEndpoint.replace(/\/$/, ""),
    addrs,
    homeRelayUrl: relayUrls[1],
  };
  const iroh = (routes: ReadonlyArray<ConnectionRoute> | null) =>
    routes?.map((item) => {
      const profile = Option.getOrThrow(item.profile);
      return profile._tag === "BearerConnectionProfile" ? (profile.iroh ?? null) : null;
    }) ?? null;
  const known = (overrides: Parameters<typeof learnRelay>[0] = {}) =>
    entryWithRoutes(
      baseEntry,
      learnRelay({
        entry,
        relayAdvertisement: advertised,
        irohEndpoints: endpoints,
        ...overrides,
      })!,
    );
  const full = { relayUrls, directAddrs: addrs, homeRelayUrl: relayUrls[1] };

  it("saves it on the paired and the learned relay route alike, changing nothing else", () => {
    const routes = connectionRoutes(known());
    expect(iroh(routes)).toEqual([null, full]);
    expect(routes.map((item) => item.target)).toEqual([active.target, PAIRED.target]);
    expect(iroh(learnRelay({ relayAdvertisement: advertised, irohEndpoints: endpoints }))).toEqual([
      null,
      full,
    ]);
    expect(
      learnRelay({ entry: known(), relayAdvertisement: advertised, irohEndpoints: endpoints }),
    ).toBeNull();
  });

  it("follows the host to other relays and to another home", () => {
    const own = "https://iroh.example.test/";
    expect(
      iroh(
        learnRelay({
          entry: known(),
          relayAdvertisement: { relayEndpoint, irohRelayUrls: [own] },
          irohEndpoints: { ...endpoints, homeRelayUrl: own },
        }),
      ),
    ).toEqual([null, { ...full, relayUrls: [own], homeRelayUrl: own }]);
  });

  it.each([
    ["turned its relay off", { relayAdvertisement: null }],
    ["left its relays out", { relayAdvertisement: { relayEndpoint } }],
    ["sent no readable relay advertisement", { relayAdvertisement: undefined }],
    ["is reached from a client that cannot use the relay", { allowRelay: false }],
  ])("keeps it when the connected host %s", (_case, overrides) => {
    expect(learnRelay({ entry: known(), ...overrides })).toBeNull();
  });

  it("keeps the home relay but not the addresses of a host that lists none", () => {
    for (const irohEndpoints of [null, { address: otherHost, addrs }]) {
      expect(
        iroh(learnRelay({ entry: known(), relayAdvertisement: advertised, irohEndpoints })),
      ).toEqual([null, { relayUrls, homeRelayUrl: relayUrls[1] }]);
    }
  });

  it("learns the relay identity a host moved to beside the one it was paired at", () => {
    const moved = learnRelay({
      entry: known(),
      relayAdvertisement: { ...advertised, relayEndpoint: otherHost },
    })!;
    expect(moved.map(routeHttpBaseUrl)).toEqual([
      "http://192.168.1.20:4389/",
      relayEndpoint,
      otherHost,
    ]);
    expect(iroh(moved)).toEqual([null, full, { relayUrls }]);
  });

  it("keeps no more direct addresses than a doorway request may carry", () => {
    const many = Array.from({ length: MAX_IROH_DIRECT_ADDRS + 4 }, (_, n) => `10.0.0.${n}:3773`);
    const saved = known({ irohEndpoints: { ...endpoints, addrs: many } });
    expect(iroh(connectionRoutes(saved))?.[1]?.directAddrs).toEqual(
      many.slice(0, MAX_IROH_DIRECT_ADDRS),
    );
  });

  it("starts a route paired at a relay address with the relays its host just reported", () => {
    expect(advertisedIrohRelayUrls(relayEndpoint, advertised)).toEqual(relayUrls);
    expect(advertisedIrohRelayUrls(relayEndpoint, { relayEndpoint })).toBeUndefined();
    expect(advertisedIrohRelayUrls(otherHost, advertised)).toBeUndefined();
    expect(advertisedIrohRelayUrls("https://desk.example.com/", advertised)).toBeUndefined();
  });

  it("offers it when pairing falls back to the relay route", () => {
    expect(
      pairingFallbackRoutes(
        new Map([[environmentId, known()]]),
        "http://10.0.0.9:3773/",
        environmentId,
      )?.routes,
    ).toEqual([
      { httpBaseUrl: "http://192.168.1.20:4389/" },
      { httpBaseUrl: relayEndpoint, iroh: full },
    ]);
  });
});
