import { describe, expect, it } from "vite-plus/test";
import { EnvironmentId } from "@supaterm/contracts";
import { resolveRemotePairingTarget } from "@supaterm/shared/remote";

import * as DateTime from "effect/DateTime";
import { invitationFromWords, resolvePairingShareValue } from "./pairingUrls";

describe("settings pairing URL helpers", () => {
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
    const host = `https://${"11".repeat(16)}.${"22".repeat(16)}.relay.supaterm.alt/`;
    const result = resolvePairingShareValue("PAIRCODE", host, {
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
      httpBaseUrl: host,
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
