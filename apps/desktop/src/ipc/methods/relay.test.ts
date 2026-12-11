import { expect, it } from "@effect/vitest";
import { MAX_IROH_RELAY_URLS } from "@supaterm/contracts";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { DesktopRelayGateway } from "../../relay/DesktopRelayGateway.ts";
import { startRelay } from "./relay.ts";

const address = `https://${"11".repeat(16)}.${"22".repeat(16)}.relay.supaterm.alt/`;
const relayUrl = "wss://relay.example";
const direct = Array.from({ length: 8 }, (_, index) => `ws://10.0.0.${index + 1}:3773`);

it.effect("starts a relay only with well-formed details, at most eight direct candidates", () => {
  const started: Array<unknown> = [];
  const gateway = Layer.mock(DesktopRelayGateway, {
    start: (_address, _relayUrl, directUrls, options) =>
      Effect.sync(() => {
        started.push([directUrls, options]);
        return "http://127.0.0.1:4321";
      }),
  });
  const relays = ["https://iroh.example/", "https://other.example/"] as const;
  const iroh = { relayUrls: relays, directAddrs: ["192.168.1.20:3773"] };
  return Effect.gen(function* () {
    expect(yield* startRelay.handler({ address, relayUrl, directUrls: direct })).toBe(
      "http://127.0.0.1:4321",
    );
    expect(yield* startRelay.handler({ address, relayUrl })).toBe("http://127.0.0.1:4321");
    yield* startRelay.handler({ address, relayUrl, iroh });
    yield* startRelay.handler({ address, relayUrl, iroh: { relayUrls: relays }, connecting: true });
    yield* startRelay.handler({ address, relayUrl, iroh: { relayUrls: relays }, upgrading: true });
    for (const malformed of [
      { directUrls: [...direct, "ws://10.0.0.9:3773"] },
      { directUrls: ["http://10.0.0.1:3773"] },
      { directUrls: ["ws://user:secret@10.0.0.1:3773"] },
      { directUrls: ["ws://10.0.0.1:3773/"] },
      { directUrls: ["ws://10.0.0.1:3773?token=1"] },
      { directUrls: "ws://10.0.0.1:3773" },
      { iroh: { relayUrls: ["wss://iroh.example/"] } },
      { iroh: { relayUrls: ["https://user:secret@iroh.example/"] } },
      { iroh: { relayUrls: [] } },
      {
        iroh: {
          relayUrls: Array.from(
            { length: MAX_IROH_RELAY_URLS + 1 },
            (_, n) => `https://r${n}.example/`,
          ),
        },
      },
      { iroh: { ...iroh, directAddrs: Array.from({ length: 17 }, () => "10.0.0.1:3773") } },
      { iroh: { directAddrs: iroh.directAddrs } },
    ]) {
      const result = yield* startRelay
        .handler({ address, relayUrl, ...malformed })
        .pipe(Effect.result);
      expect(result._tag).toBe("Failure");
    }
    expect(started).toEqual([
      [direct, {}],
      [undefined, {}],
      [undefined, { iroh }],
      [undefined, { iroh: { relayUrls: relays }, choosing: "connecting" }],
      [undefined, { iroh: { relayUrls: relays }, choosing: "upgrading" }],
    ]);
  }).pipe(Effect.provide(gateway));
});
