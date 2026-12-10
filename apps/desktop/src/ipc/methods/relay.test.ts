import { expect, it } from "@effect/vitest";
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
  const irohRelayUrl = "https://iroh.example/";
  const irohDirectAddrs = ["192.168.1.20:3773"];
  return Effect.gen(function* () {
    expect(yield* startRelay.handler({ address, relayUrl, directUrls: direct })).toBe(
      "http://127.0.0.1:4321",
    );
    expect(yield* startRelay.handler({ address, relayUrl })).toBe("http://127.0.0.1:4321");
    yield* startRelay.handler({ address, relayUrl, irohRelayUrl, irohDirectAddrs });
    yield* startRelay.handler({ address, relayUrl, irohRelayUrl, connecting: true });
    for (const malformed of [
      { directUrls: [...direct, "ws://10.0.0.9:3773"] },
      { directUrls: ["http://10.0.0.1:3773"] },
      { directUrls: ["ws://user:secret@10.0.0.1:3773"] },
      { directUrls: ["ws://10.0.0.1:3773/"] },
      { directUrls: ["ws://10.0.0.1:3773?token=1"] },
      { directUrls: "ws://10.0.0.1:3773" },
      { irohRelayUrl: "wss://iroh.example/" },
      { irohRelayUrl: "https://user:secret@iroh.example/" },
      { irohRelayUrl, irohDirectAddrs: Array.from({ length: 17 }, () => "10.0.0.1:3773") },
    ]) {
      const result = yield* startRelay
        .handler({ address, relayUrl, ...malformed })
        .pipe(Effect.result);
      expect(result._tag).toBe("Failure");
    }
    expect(started).toEqual([
      [direct, {}],
      [undefined, {}],
      [undefined, { iroh: { relayUrl: irohRelayUrl, directAddrs: irohDirectAddrs } }],
      [undefined, { iroh: { relayUrl: irohRelayUrl }, connecting: true }],
    ]);
  }).pipe(Effect.provide(gateway));
});
