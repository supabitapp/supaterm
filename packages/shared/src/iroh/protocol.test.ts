import { expect, it } from "vite-plus/test";
import {
  irohEndpointIdOfRelayAddress,
  looksLikePairingWords,
  relayStableLoopbackPort,
} from "./protocol.ts";
import { relayHttpBaseUrl, relayPublicKey } from "../relay/protocol.ts";

const address =
  "https://79b5562e8fe654f94078b112e8a98ba7.901f853ae695bed7e0e3910bad049664.relay.supaterm.alt/";

it("reads the host's endpoint id straight out of a relay address", () => {
  expect(irohEndpointIdOfRelayAddress(address)).toBe(
    "79b5562e8fe654f94078b112e8a98ba7901f853ae695bed7e0e3910bad049664",
  );
  expect(
    irohEndpointIdOfRelayAddress(address.replace(".relay.supaterm.alt", ".relay.supaterm.invalid")),
  ).toBe("79b5562e8fe654f94078b112e8a98ba7901f853ae695bed7e0e3910bad049664");
  expect(irohEndpointIdOfRelayAddress("https://host.example/")).toBeNull();
  expect(irohEndpointIdOfRelayAddress("https://zz.relay.supaterm.alt/")).toBeNull();
});

// native/iroh/src/node.rs pins the same seed to the same ID, so the two languages cannot drift.
it("derives the endpoint ID the helper derives from the same seed", () => {
  const seed = Uint8Array.from({ length: 32 }, (_, index) => index);
  expect(irohEndpointIdOfRelayAddress(relayHttpBaseUrl(relayPublicKey(seed)))).toBe(
    "03a107bff3ce10be1d70dd18e74bc09967e4d6309ba50d5f1ddc8664125531b8",
  );
});

it("asks for the loopback port the legacy phone tunnel uses for the same host", () => {
  const port = relayStableLoopbackPort(address);
  expect(port).toBeGreaterThanOrEqual(40000);
  expect(port).toBeLessThan(60000);
  expect(relayStableLoopbackPort(address)).toBe(port);
  expect(relayStableLoopbackPort("https://host.example/")).toBeUndefined();
});

it.each([
  ["violin garden tiger lamp", true],
  ["  Violin-garden  TIGER\tlamp ", true],
  ["violin garden tiger", false],
  ["violin garden tiger lamp zoo", false],
  ["3FQYDZX6DL98", false],
  ["https://host.example/pair#token=abc", false],
])("tells pairing words from a link or a code: %j", (text, expected) => {
  expect(looksLikePairingWords(text)).toBe(expected);
});
