import { expect, it } from "@effect/vitest";
import { MAX_IROH_RELAY_URLS } from "@supaterm/contracts/relay";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { DesktopRelayGateway } from "../../relay/DesktopRelayGateway.ts";
import { startRelay } from "./relay.ts";

const address = `https://${"11".repeat(16)}.${"22".repeat(16)}.relay.supaterm.alt/`;

it.effect("starts a relay only with a well-formed route", () => {
  const started: Array<unknown> = [];
  const gateway = Layer.mock(DesktopRelayGateway, {
    start: (_address, iroh) =>
      Effect.sync(() => {
        started.push(iroh);
        return "http://127.0.0.1:4321";
      }),
  });
  const relays = ["https://iroh.example/", "https://other.example/"] as const;
  const iroh = { relayUrls: relays, directAddrs: ["192.168.1.20:3773"], homeRelayUrl: relays[1] };
  return Effect.gen(function* () {
    expect(yield* startRelay.handler({ address })).toBe("http://127.0.0.1:4321");
    yield* startRelay.handler({ address, iroh });
    for (const malformed of [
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
      { iroh: { ...iroh, homeRelayUrl: "https://user:secret@iroh.example/" } },
    ]) {
      const result = yield* startRelay.handler({ address, ...malformed }).pipe(Effect.result);
      expect(result._tag).toBe("Failure");
    }
    expect(started).toEqual([undefined, iroh]);
  }).pipe(Effect.provide(gateway));
});
