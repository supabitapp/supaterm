import { expect, it } from "vite-plus/test";
import {
  DEFAULT_IROH_RELAY_URL,
  DEFAULT_PUBLIC_RELAY_URL,
  effectiveIrohRelayUrl,
  normalizeIrohRelayUrl,
  relayAdvertisementFrom,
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
])("normalizes the relay URL %s", (input, expected) => {
  expect(normalizeIrohRelayUrl(input)).toBe(expected);
});

it.each([
  {
    name: "a host on the default legacy relay uses the default new relay",
    settings: { publicRelayUrl: DEFAULT_PUBLIC_RELAY_URL },
    expected: DEFAULT_IROH_RELAY_URL,
  },
  {
    name: "a host that names its own legacy relay is not moved",
    settings: { publicRelayUrl: "wss://relay.example" },
    expected: null,
  },
  {
    name: "a host that names its own new relay uses it, whatever its legacy relay",
    settings: { publicRelayUrl: "wss://relay.example", irohRelayUrl: "https://iroh.example" },
    expected: "https://iroh.example/",
  },
  {
    name: "an empty new relay URL means the host has not named one",
    settings: { publicRelayUrl: "wss://relay.example", irohRelayUrl: "" },
    expected: null,
  },
  {
    name: "a new relay URL that does not parse turns the transport off",
    settings: { publicRelayUrl: DEFAULT_PUBLIC_RELAY_URL, irohRelayUrl: "nope" },
    expected: null,
  },
])("$name", ({ settings, expected }) => {
  expect(effectiveIrohRelayUrl(settings)).toBe(expected);
});

it("carries the new relay in an advertisement only while the host answers on it", () => {
  const legacy = { relayEndpoint: "https://a.b.relay.supaterm.alt/", relayUrl: "wss://r" };
  expect(relayAdvertisementFrom(legacy)).toEqual(legacy);
  const both = { ...legacy, irohRelayUrl: DEFAULT_IROH_RELAY_URL };
  expect(relayAdvertisementFrom(both)).toEqual(both);
  expect(withRelayAdvertisement({ id: "env", ...both }, legacy)).toEqual({ id: "env", ...legacy });
  expect(withRelayAdvertisement({ id: "env", ...both }, null)).toEqual({ id: "env" });
});
