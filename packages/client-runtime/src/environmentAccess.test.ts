import { EnvironmentId } from "@supaterm/contracts/baseSchemas";
import { buildPairingUrl, resolveRemotePairingTarget } from "@supaterm/shared/remote";
import * as DateTime from "effect/DateTime";
import * as Option from "effect/Option";
import { describe, expect, it } from "vite-plus/test";

import { BearerConnectionProfile, type ConnectionRoute } from "./connection/catalog.ts";
import { BearerConnectionTarget } from "./connection/model.ts";
import {
  connectedPairingEndpoints,
  invitationFromWords,
  pairingShareOptions,
  resolveCurrentOriginPairingUrl,
  resolvePairingLinkRoutes,
  resolvePairingShareValue,
  savedRelayConnection,
  selectPairingShareOption,
  togglePairingScopeSelection,
} from "./environmentAccess.ts";

const relayEndpoint = `https://${"11".repeat(16)}.${"22".repeat(16)}.relay.supaterm.alt/`;

it("shares the confirmed relay route before its status subscription arrives", () => {
  const relay = {
    relayEndpoint,
    irohRelayUrls: ["https://iroh.invalid/", "https://b.invalid/"],
  } as const;
  const settings = { publicRelayEnabled: true };
  const { endpoints, pairingHints } = resolvePairingLinkRoutes([], {}, relay, settings);
  const endpoint = endpoints[0];
  if (!endpoint) throw new Error("The prepared relay must be shareable.");
  const pairingUrl = buildPairingUrl(endpoint.httpBaseUrl, "test-credential", pairingHints);
  expect(new URL(pairingUrl).origin).toBe(new URL(relay.relayEndpoint).origin);
  expect(resolveRemotePairingTarget({ pairingUrl }).irohRelayUrls).toEqual(relay.irohRelayUrls);
  expect(resolvePairingLinkRoutes(endpoints, {}, relay, settings).endpoints).toHaveLength(1);
  expect(resolvePairingLinkRoutes([], {}, undefined, settings).endpoints).toEqual([]);
  expect(resolvePairingLinkRoutes([], {}, relay, { publicRelayEnabled: false }).endpoints).toEqual(
    [],
  );
});

describe("resolvePairingShareValue", () => {
  it.each(["supaterm://app", "file:///Applications/Supaterm/index.html"])(
    "shows the code instead of creating a remote link from %s",
    (origin) => {
      expect(resolvePairingShareValue("PAIRCODE", origin)).toEqual({
        value: "PAIRCODE",
        kind: "code",
        qrShareable: false,
      });
    },
  );
  it("links HTTPS endpoints to their own pairing route", () => {
    const result = resolvePairingShareValue("PAIRCODE", "https://private-host.invalid");
    expect(result.value).toBe("https://private-host.invalid/pair#token=PAIRCODE");
    expect(result.qrShareable).toBe(true);
  });
  it("keeps a relay address inside the QR and out of the visible link field", () => {
    const irohRelayUrls = ["https://custom-relay.invalid/"] as const;
    const result = resolvePairingShareValue("PAIRCODE", relayEndpoint, {
      environmentId: EnvironmentId.make("machine"),
      irohRelayUrls,
    });
    const offer = { id: "offer", expiresAt: DateTime.makeUnsafe(0), words: "amber-lake-fern-moss" };
    expect(invitationFromWords(offer)).toBeNull();
    expect(invitationFromWords({ ...offer, pairingUrl: result.value })).toMatchObject({
      kind: "words",
      credential: "PAIRCODE",
      qrUrl: result.value,
    });
    expect(result.kind).toBe("relay");
    expect(result.qrShareable).toBe(true);
    expect(resolveRemotePairingTarget({ pairingUrl: result.value })).toMatchObject({
      credential: "PAIRCODE",
      httpBaseUrl: relayEndpoint,
      irohRelayUrls,
      environmentId: "machine",
    });
  });

  it("shows the creation credential when no reachable URL is available", () => {
    expect(resolvePairingShareValue("PAIRCODE", null)).toEqual({
      value: "PAIRCODE",
      kind: "code",
      qrShareable: false,
    });
  });

  it.each(["http://localhost:3773", "http://127.0.0.1:3773", "http://[::1]:3773"])(
    "keeps %s copyable without offering a QR that would dial the scanning device",
    (origin) => {
      const result = resolvePairingShareValue("PAIRCODE", origin);
      expect(result.kind).toBe("link");
      expect(result.qrShareable).toBe(false);
      expect(result.value).toContain("#token=PAIRCODE");
    },
  );
});

describe("togglePairingScopeSelection", () => {
  it.each([
    {
      label: "adds terminal:read when terminal:operate is selected",
      current: ["orchestration:read"],
      scope: "terminal:operate",
      checked: true,
      expected: ["orchestration:read", "terminal:operate", "terminal:read"],
    },
    {
      label: "drops terminal:operate when terminal:read is cleared",
      current: ["terminal:read", "terminal:operate", "preview:operate"],
      scope: "terminal:read",
      checked: false,
      expected: ["preview:operate"],
    },
    {
      label: "toggles unrelated scopes on their own",
      current: ["terminal:read"],
      scope: "filesystem:read",
      checked: true,
      expected: ["terminal:read", "filesystem:read"],
    },
  ] as const)("$label", ({ current, scope, checked, expected }) => {
    expect(togglePairingScopeSelection(current, scope, checked)).toEqual(expected);
  });
});

describe("resolveCurrentOriginPairingUrl", () => {
  it.each([
    ["supaterm://app/settings/connections", null],
    ["http://127.0.0.1:3774/settings", null],
    ["http://127.0.0.2:3773/settings", null],
    ["http://[::ffff:127.0.0.1]:3773/settings", null],
    ["http://0.0.0.0:3773/settings", null],
    ["http://[::]:3773/settings", null],
    ["http://[::ffff:0.0.0.0]:3773/settings", null],
    ["http://supaterm.localhost:3773/settings/connections", null],
    ["http://supaterm.localhost.:3773/settings", null],
    ["https://host.example.ts.net/settings", "https://host.example.ts.net/pair#token=abc"],
  ])("from %s", (href, expected) => {
    expect(resolveCurrentOriginPairingUrl("abc", {}, href)).toBe(expected);
  });
});

describe("selectPairingShareOption", () => {
  const options = [
    {
      id: "desktop-loopback:4780",
      preferenceKey: "desktop-core:loopback:http",
      qrShareable: false,
    },
    {
      id: "tailscale-ip:http://100.84.12.7:4780",
      preferenceKey: "tailscale:ip:http",
      qrShareable: true,
    },
    {
      id: "tailscale-ip:http://100.84.12.8:4780",
      preferenceKey: "tailscale:ip:http",
      qrShareable: true,
    },
    {
      id: "desktop-lan:http://192.168.1.42:4780",
      preferenceKey: "desktop-core:lan:http",
      qrShareable: true,
    },
  ];

  it("skips non-QR-shareable options in the fallback so the panel never opens on loopback", () => {
    expect(selectPairingShareOption(options, "tailscale-ip:gone", "nope")?.id).toBe(
      "tailscale-ip:http://100.84.12.7:4780",
    );
  });
});

describe("connectedPairingEndpoints", () => {
  const environmentId = EnvironmentId.make("env");
  const bearer = (
    httpBaseUrl: string,
    learned = false,
    relayUrls?: readonly [string, ...Array<string>],
  ): ConnectionRoute => ({
    target: new BearerConnectionTarget({
      environmentId,
      label: "Host",
      connectionId: `bearer:${httpBaseUrl}`,
    }),
    profile: Option.some(
      new BearerConnectionProfile({
        connectionId: `bearer:${httpBaseUrl}`,
        environmentId,
        label: "Host",
        httpBaseUrl,
        wsBaseUrl: httpBaseUrl.replace("http", "ws"),
        ...(learned ? { learned: true } : {}),
        ...(relayUrls === undefined ? {} : { iroh: { relayUrls } }),
      }),
    ),
  });
  const share = (input: Parameters<typeof connectedPairingEndpoints>[0]) =>
    pairingShareOptions({
      endpoints: connectedPairingEndpoints(input),
      credential: "CODE",
      pairingHints: {},
    }).map(({ url }) => url);

  it("offers the address in use first, then each other address once", () => {
    const saved = bearer("http://192.168.1.5:3773/");
    expect(
      share({
        entry: {
          ...saved,
          enabled: true,
          alternateRoutes: [bearer("http://10.9.9.9:3773/", true)],
        },
        directEndpoints: [
          { kind: "lan", httpBaseUrl: "http://192.168.1.5:3773/" },
          { kind: "tailnet", httpBaseUrl: "http://100.80.1.2:3773/" },
        ],
        prepared: { httpBaseUrl: "http://100.80.1.2:3773/" },
      }),
    ).toEqual([
      "http://100.80.1.2:3773/pair#token=CODE",
      "http://192.168.1.5:3773/pair#token=CODE",
    ]);
  });

  it("lists the Encrypted Relay address in use as the relay endpoint", () => {
    const saved = bearer(relayEndpoint);
    expect(
      connectedPairingEndpoints({
        entry: { ...saved, enabled: true },
        directEndpoints: undefined,
        prepared: { httpBaseUrl: relayEndpoint },
      }).map(({ id }) => id),
    ).toEqual(["public-relay"]);
  });

  it("keeps the host's own relays in a link made over the Encrypted Relay", () => {
    const customRelays = ["https://custom-relay.invalid/"] as const;
    const entry = { ...bearer(relayEndpoint, false, customRelays), enabled: true };
    const relayLink = (relay: ReturnType<typeof savedRelayConnection>) => {
      if (relay === null) return null;
      const { pairingHints } = resolvePairingLinkRoutes(
        connectedPairingEndpoints({
          entry,
          directEndpoints: undefined,
          prepared: { httpBaseUrl: relayEndpoint },
        }),
        { environmentId },
        relay,
        { publicRelayEnabled: true },
      );
      return resolveRemotePairingTarget({
        pairingUrl: resolvePairingShareValue("CODE", relay.relayEndpoint, pairingHints).value,
      });
    };

    expect(relayLink({ relayEndpoint, irohRelayUrls: customRelays })).toMatchObject({
      httpBaseUrl: relayEndpoint,
      irohRelayUrls: customRelays,
    });
    expect(relayLink(savedRelayConnection(entry))).toMatchObject({
      httpBaseUrl: relayEndpoint,
      irohRelayUrls: customRelays,
    });
    expect(
      savedRelayConnection({ ...bearer("http://192.168.1.5:3773/"), enabled: true }),
    ).toBeNull();
  });

  it("leaves out a WSL address only this machine can open", () => {
    const wsl = bearer("http://172.28.112.5:3774/");
    expect(
      share({
        entry: { ...wsl, enabled: true },
        directEndpoints: [
          { kind: "lan", httpBaseUrl: "http://172.28.112.5:3774" },
          { kind: "tailnet", httpBaseUrl: "http://100.64.0.10:3774/" },
        ],
        prepared: { target: wsl.target, httpBaseUrl: "http://172.28.112.5:3774/" },
        connectHttpBaseUrl: undefined,
        hostOnlyHttpBaseUrl: "http://172.28.112.5:3774/",
      }),
    ).toEqual(["http://100.64.0.10:3774/pair#token=CODE"]);
  });

  it("offers nothing when the environment is only known by a loopback address", () => {
    const saved = bearer("http://127.0.0.1:3773/");
    expect(
      share({
        entry: { ...saved, enabled: true },
        directEndpoints: undefined,
        prepared: { httpBaseUrl: "http://127.0.0.1:3773/" },
      }),
    ).toEqual([]);
  });
});
