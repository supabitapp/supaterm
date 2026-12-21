import { expect, it } from "vite-plus/test";

import {
  canonicalRelayAddress,
  isRelayAddress,
  parseRelayAddress,
  relayHttpBaseUrl,
  relayPublicKey,
} from "./protocol.ts";

it("reads the host's key back out of its relay address", () => {
  const publicKey = relayPublicKey(new Uint8Array(32).fill(7));
  const address = relayHttpBaseUrl(publicKey);
  expect(address).toMatch(/^https:\/\/[0-9a-f]{32}\.[0-9a-f]{32}\.relay\.supaterm\.alt\/$/);
  expect(parseRelayAddress(`${address}pair#token=code`)).toEqual(publicKey);
  expect(canonicalRelayAddress(address.replace("https:", "wss:"))).toBe(address.slice(0, -1));
  expect(canonicalRelayAddress("https://host.test/")).toBeNull();
  expect(isRelayAddress("https://bad.relay.supaterm.alt")).toBe(false);
  expect(isRelayAddress("https://host.test/")).toBe(false);
});
