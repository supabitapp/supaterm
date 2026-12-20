import { expect, it } from "vite-plus/test";
import {
  DEFAULT_IROH_RELAY_URLS,
  DEFAULT_PUBLIC_RELAY_URL,
  effectiveIrohRelayUrls,
  MAX_IROH_RELAY_URLS,
  normalizeIrohRelayUrl,
  normalizeIrohRelayUrls,
  relayAdvertisementFrom,
  usesSupatermIrohRelays,
  withRelayAdvertisement,
} from "./relay.ts";

it.each([
  ["https://iroh.supaterm.com", "https://iroh.supaterm.com/"],
  [" https://relay.example/base// ", "https://relay.example/base/"],
  ["http://127.0.0.1:3340/", "http://127.0.0.1:3340/"],
  ["wss://relay.example/", null],
  ["https://user:pass@relay.example/", null],
  ["https://relay.example/?a=1", null],
  ["https://relay.example/#x", null],
  ["relay.example", null],
  [`https://relay.example/${"p".repeat(57)}`, `https://relay.example/${"p".repeat(57)}/`],
  [`https://relay.example/${"p".repeat(58)}`, null],
])("normalizes the relay URL %s", (input, expected) => {
  expect(normalizeIrohRelayUrl(input)).toBe(expected);
});

it.each([
  [
    ["https://a.example", "https://b.example/"],
    ["https://a.example/", "https://b.example/"],
  ],
  [["https://a.example", "https://a.example/"], ["https://a.example/"]],
  [[], null],
  [["https://a.example", "nope"], null],
  [Array.from({ length: MAX_IROH_RELAY_URLS + 1 }, (_, n) => `https://r${n}.example`), null],
])("normalizes the relay list %j", (input, expected) => {
  expect(normalizeIrohRelayUrls(input)).toEqual(expected);
});

it.each([
  {
    name: "a host on the default legacy relay uses the default new relays",
    settings: { publicRelayUrl: DEFAULT_PUBLIC_RELAY_URL },
    expected: DEFAULT_IROH_RELAY_URLS,
  },
  {
    name: "a host that names its own legacy relay is not moved",
    settings: { publicRelayUrl: "wss://relay.example" },
    expected: null,
  },
  {
    name: "a host that names its own new relays uses them, whatever its legacy relay",
    settings: {
      publicRelayUrl: "wss://relay.example",
      irohRelayUrls: ["https://iroh.example", "https://other.example"],
    },
    expected: ["https://iroh.example/", "https://other.example/"],
  },
  {
    name: "an empty list of new relays means the host has not named any",
    settings: { publicRelayUrl: "wss://relay.example", irohRelayUrls: [] },
    expected: null,
  },
  {
    name: "a new relay URL that does not parse turns the transport off",
    settings: { publicRelayUrl: DEFAULT_PUBLIC_RELAY_URL, irohRelayUrls: ["nope"] },
    expected: null,
  },
])("$name", ({ settings, expected }) => {
  expect(effectiveIrohRelayUrls(settings)).toEqual(expected);
});

it.each([
  [DEFAULT_IROH_RELAY_URLS, true],
  [[DEFAULT_IROH_RELAY_URLS[0]], true],
  [[...DEFAULT_IROH_RELAY_URLS, "https://iroh.example/"], false],
  [["https://iroh.example/"], false],
])("a route on %j uses Supaterm's relays: %s", (relayUrls, expected) => {
  expect(usesSupatermIrohRelays(relayUrls)).toBe(expected);
});

it("carries the new relay in an advertisement only while the host answers on it", () => {
  const legacy = { relayEndpoint: "https://a.b.relay.supaterm.alt/", relayUrl: "wss://r" };
  expect(relayAdvertisementFrom(legacy)).toEqual(legacy);
  const both = { ...legacy, irohRelayUrls: DEFAULT_IROH_RELAY_URLS };
  expect(relayAdvertisementFrom(both)).toEqual(both);
  expect(withRelayAdvertisement({ id: "env", ...both }, legacy)).toEqual({ id: "env", ...legacy });
  expect(withRelayAdvertisement({ id: "env", ...both }, null)).toEqual({ id: "env" });
});
