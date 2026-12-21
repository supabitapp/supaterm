import { expect, it } from "vite-plus/test";
import {
  DEFAULT_IROH_RELAY_URLS,
  effectiveIrohRelayUrls,
  MAX_IROH_RELAY_URLS,
  normalizeIrohRelayUrl,
  normalizeIrohRelayUrls,
  relayAdvertisementFrom,
  publishesIrohHomeRelay,
  RETIRED_RELAY_URL,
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
  [[], DEFAULT_IROH_RELAY_URLS],
  [
    ["https://iroh.example", "https://other.example"],
    ["https://iroh.example/", "https://other.example/"],
  ],
  [["nope"], null],
])("a host whose settings name the relays %j uses %j", (irohRelayUrls, expected) => {
  expect(effectiveIrohRelayUrls({ irohRelayUrls })).toEqual(expected);
});

it.each([
  [[DEFAULT_IROH_RELAY_URLS[0]], true],
  [[DEFAULT_IROH_RELAY_URLS[0], "https://iroh.example/"], false],
] as const)("a host on %j publishes its home relay: %s", (relayUrls, expected) => {
  expect(publishesIrohHomeRelay(relayUrls)).toBe(expected);
});

it("replaces the whole relay advertisement, or drops it", () => {
  const before = { relayEndpoint: "https://a.b.relay.supaterm.alt/", relayUrl: RETIRED_RELAY_URL };
  const after = { ...before, irohRelayUrls: DEFAULT_IROH_RELAY_URLS };
  expect(relayAdvertisementFrom(after)).toEqual(after);
  expect(withRelayAdvertisement({ id: "env", ...after }, before)).toEqual({ id: "env", ...before });
  expect(withRelayAdvertisement({ id: "env", ...after }, null)).toEqual({ id: "env" });
});
