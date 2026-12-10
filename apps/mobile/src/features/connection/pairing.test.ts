import { resolveRemotePairingTarget } from "@supaterm/shared/remote";
import { describe, expect, it } from "vite-plus/test";

import {
  buildPairingUrl,
  extractPairingUrlFromQrPayload,
  parsePairingUrl,
  pairingUrlForFields,
  pairingWordsEntered,
} from "./pairing";

describe("pairingWordsEntered", () => {
  it.each([
    ["", " Amber lake fern moss ", "Amber lake fern moss"],
    ["amber-lake-fern-moss", "", "amber-lake-fern-moss"],
    ["192.168.1.20:3773", "amber lake fern moss", null],
    ["amber lake fern moss", "PAIRCODE", null],
    ["amber lake fern", "", null],
    ["host.example", "", null],
    ["", "3FQYDZX6DL98", null],
  ])("reads address %j and code %j", (host, code, expected) => {
    expect(pairingWordsEntered(host, code)).toBe(expected);
  });
});

describe("buildPairingUrl", () => {
  it("uses HTTP for a schemeless IP address", () => {
    expect(buildPairingUrl("192.168.1.100:3773", "pairing-token")).toBe(
      "http://192.168.1.100:3773/#token=pairing-token",
    );
  });

  it("keeps HTTPS as the default for a schemeless hostname", () => {
    expect(buildPairingUrl("remote.example.com", "pairing-token")).toBe(
      "https://remote.example.com/#token=pairing-token",
    );
  });

  it("pairs with the address's own origin when the address carries a query", () => {
    const pairingUrl = buildPairingUrl(
      "https://remote.example.com/?host=https%3A%2F%2Fother.example.com",
      "pairing-token",
    );

    expect(pairingUrl).toBe("https://remote.example.com/#token=pairing-token");
    expect(resolveRemotePairingTarget({ pairingUrl })).toEqual({
      credential: "pairing-token",
      httpBaseUrl: "https://remote.example.com/",
      wsBaseUrl: "wss://remote.example.com/",
    });
  });
});

describe("extractPairingUrlFromQrPayload", () => {
  it("unwraps mobile deep links that carry an encoded pairing url", () => {
    expect(
      extractPairingUrlFromQrPayload(
        "supaterm://pair?pairingUrl=https%3A%2F%2Fremote.example.com%2Fpair%23token%3Dpairing-token",
      ),
    ).toBe("https://remote.example.com/pair#token=pairing-token");
  });
});

describe("parsePairingUrl", () => {
  it("preserves scanned or pasted route metadata until the host or token is edited", () => {
    const original =
      "http://192.168.1.10:3773/pair#token=code&env=machine&routes=https://machine.ts.net";
    const fields = parsePairingUrl(original);
    expect(pairingUrlForFields(fields.host, fields.code, original)).toBe(original);
    expect(pairingUrlForFields("https://new.test", fields.code, original)).toBe(
      "https://new.test/#token=code",
    );
    expect(pairingUrlForFields(fields.host, "new-code", original)).toBe(
      "http://192.168.1.10:3773/#token=new-code",
    );
    const wrapper = `supaterm://pair?pairingUrl=${encodeURIComponent(original)}`;
    expect(extractPairingUrlFromQrPayload(wrapper)).toBe(original);
  });
  it("reads hosted pairing links into backend host fields", () => {
    expect(
      parsePairingUrl(
        "https://app.supaterm.com/pair?host=https%3A%2F%2Fdesktop.tailnet.ts.net%2F#token=pairing-token",
      ),
    ).toEqual({
      host: "https://desktop.tailnet.ts.net",
      code: "pairing-token",
    });
  });
});
