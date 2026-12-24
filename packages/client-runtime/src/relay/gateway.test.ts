import { expect, it } from "@effect/vitest";
import type { IrohRoute } from "@supaterm/contracts/relay";
import * as Effect from "effect/Effect";
import { relayHttpBaseUrl, relayPublicKey } from "@supaterm/shared/relay/protocol";
import { layer, RelayGateway, type RelayReport } from "./gateway.ts";

const address = relayHttpBaseUrl(relayPublicKey(new Uint8Array(32).fill(19)));
it.effect("reuses one endpoint, refreshes preparation and closes on runtime disposal", () =>
  Effect.gen(function* () {
    let opens = 0;
    let closes = 0;
    let port = 1000;
    const requests: string[] = [];
    const fetcher: typeof fetch = async (input) => {
      requests.push(String(input));
      return new Response("okay");
    };
    yield* Effect.scoped(
      Effect.gen(function* () {
        const gateway = yield* RelayGateway;
        const values = yield* Effect.promise(() =>
          Promise.all([gateway.resolve(address), gateway.resolve(address)]),
        );
        expect(values).toEqual(["http://127.0.0.1:1000", "http://127.0.0.1:1000"]);
        expect(opens).toBe(1);
        port = 2000;
        expect(yield* Effect.promise(() => gateway.resolve(address))).toBe("http://127.0.0.1:2000");
        yield* Effect.promise(() => gateway.fetch(address + "api/test?range=2"));
        expect(requests).toEqual(["http://127.0.0.1:2000/api/test?range=2"]);
      }).pipe(
        Effect.provide(
          layer({
            fetch: fetcher,
            open: async () => {
              opens++;
              return {
                prepare: async () => `http://127.0.0.1:${port}`,
                close: async () => {
                  closes++;
                },
              };
            },
          }),
        ),
      ),
    );
    expect(closes).toBe(1);
  }),
);

it.effect("waits for an old endpoint to close before opening its replacement", () =>
  Effect.gen(function* () {
    let closeStarted!: () => void;
    let finishClose!: () => void;
    const closing = new Promise<void>((resolve) => {
      closeStarted = resolve;
    });
    const closed = new Promise<void>((resolve) => {
      finishClose = resolve;
    });
    let opens = 0;
    yield* Effect.scoped(
      Effect.gen(function* () {
        const gateway = yield* RelayGateway;
        yield* Effect.promise(() => gateway.resolve(address));
        const released = gateway.release(address);
        yield* Effect.promise(() => closing);
        const prepared = gateway.resolve(address);
        expect(opens).toBe(1);
        finishClose();
        yield* Effect.promise(() => released);
        expect(yield* Effect.promise(() => prepared)).toBe("http://127.0.0.1:1002");
      }).pipe(
        Effect.provide(
          layer({
            fetch,
            open: async () => {
              const generation = ++opens;
              return {
                prepare: async () => `http://127.0.0.1:${1000 + generation}`,
                close: async () => {
                  if (generation === 1) {
                    closeStarted();
                    await closed;
                  }
                },
              };
            },
          }),
        ),
      ),
    );
  }),
);

it.effect("reopens after an endpoint fails to close", () => {
  let opens = 0;
  return Effect.gen(function* () {
    const gateway = yield* RelayGateway;
    yield* Effect.promise(() => gateway.resolve(address));
    yield* Effect.promise(() => gateway.release(address));
    expect(yield* Effect.promise(() => gateway.resolve(address))).toBe("http://127.0.0.1:1002");
  }).pipe(
    Effect.provide(
      layer({
        fetch,
        open: async () => {
          const generation = ++opens;
          return {
            prepare: async () => `http://127.0.0.1:${1000 + generation}`,
            close: async () => {
              throw new Error("Companion offline");
            },
          };
        },
      }),
    ),
  );
});

it.effect("opens another doorway only when the host's relays change", () =>
  Effect.gen(function* () {
    const A = "https://iroh-a.example/";
    const B = "https://iroh-b.example/";
    const opened: Array<ReadonlyArray<string> | undefined> = [];
    const prepared: Array<readonly [connecting: boolean, homeRelayUrl: string | undefined]> = [];
    let closes = 0;
    yield* Effect.scoped(
      Effect.gen(function* () {
        const gateway = yield* RelayGateway;
        const connect = (iroh?: IrohRoute) => Effect.promise(() => gateway.resolve(address, iroh));
        yield* Effect.promise(() => gateway.fetch(address + "api/one"));
        yield* connect({ relayUrls: [A] });
        yield* connect({ relayUrls: [A], homeRelayUrl: A });
        yield* connect();
        yield* Effect.promise(() => gateway.fetch(address + "api/two"));
        // A check never moves the doorway a connection is using.
        const check = gateway.lease(address, { relayUrls: [B] });
        yield* Effect.promise(() => check.prepare());
        yield* connect({ relayUrls: [A, B] });
        expect(closes).toBe(2);
      }).pipe(
        Effect.provide(
          layer({
            fetch: async () => new Response("okay"),
            open: async (_address, _report, iroh) => {
              opened.push(iroh()?.relayUrls);
              return {
                prepare: async (connecting) => {
                  prepared.push([connecting ?? false, iroh()?.homeRelayUrl]);
                  return "http://127.0.0.1:3000";
                },
                close: async () => {
                  closes++;
                },
              };
            },
          }),
        ),
      ),
    );
    expect(closes).toBe(3);
    expect(opened).toEqual([undefined, [A], [A, B]]);
    expect(prepared).toEqual([
      [false, undefined],
      [true, undefined],
      [true, A],
      [true, A],
      [false, A],
      [false, A],
      [true, undefined],
    ]);
  }),
);

it.effect("closes an abandoned lease even when its endpoint opens late", () =>
  Effect.gen(function* () {
    const opened = Promise.withResolvers<void>();
    const endpoint = Promise.withResolvers<import("./gateway.ts").RelayClientEndpoint>();
    let closes = 0;
    yield* Effect.gen(function* () {
      const gateway = yield* RelayGateway;
      const lease = gateway.lease(address);
      const pending = lease.prepare().catch(() => "abandoned");
      yield* Effect.promise(() => opened.promise);
      const closing = lease.close();
      endpoint.resolve({
        prepare: async () => "http://127.0.0.1:3000",
        close: async () => {
          closes++;
        },
      });
      expect(yield* Effect.promise(() => pending)).toBe("abandoned");
      yield* Effect.promise(() => closing);
      expect(closes).toBe(1);
    }).pipe(
      Effect.provide(
        layer({
          fetch,
          open: () => {
            opened.resolve();
            return endpoint.promise;
          },
        }),
      ),
      Effect.scoped,
    );
    expect(closes).toBe(1);
  }),
);

it.effect("preserves a tunnel shared with another lease or an existing connection", () =>
  Effect.gen(function* () {
    let opens = 0;
    let closes = 0;
    yield* Effect.gen(function* () {
      const gateway = yield* RelayGateway;
      const first = gateway.lease(address);
      const second = gateway.lease(address);
      yield* Effect.promise(() => first.prepare());
      yield* Effect.promise(() => first.close());
      expect(closes).toBe(0);
      expect(yield* Effect.promise(() => second.prepare())).toBe("http://127.0.0.1:3000");
      second.retain();
      yield* Effect.promise(() => second.close());
      const abandoned = gateway.lease(address);
      yield* Effect.promise(() => abandoned.close());
      expect(closes).toBe(0);
      yield* Effect.promise(() => gateway.resolve(address));
      expect(opens).toBe(1);
    }).pipe(
      Effect.provide(
        layer({
          fetch,
          open: async () => {
            opens++;
            return {
              prepare: async () => "http://127.0.0.1:3000",
              close: async () => {
                closes++;
              },
            };
          },
        }),
      ),
      Effect.scoped,
    );
    expect(closes).toBe(1);
  }),
);

it.effect("keeps a leased tunnel that a connection resolved before the lease closed", () =>
  Effect.gen(function* () {
    let opens = 0;
    let closes = 0;
    yield* Effect.gen(function* () {
      const gateway = yield* RelayGateway;
      const check = gateway.lease(address);
      yield* Effect.promise(() => check.prepare());
      yield* Effect.promise(() => gateway.resolve(address));
      yield* Effect.promise(() => check.close());
      expect(closes).toBe(0);
      expect(opens).toBe(1);
    }).pipe(
      Effect.provide(
        layer({
          fetch,
          open: async () => {
            opens++;
            return {
              prepare: async () => "http://127.0.0.1:3000",
              close: async () => {
                closes++;
              },
            };
          },
        }),
      ),
      Effect.scoped,
    );
    expect(closes).toBe(1);
  }),
);

it.effect("does not open an abandoned lease waiting behind an old endpoint closing", () =>
  Effect.gen(function* () {
    const finishClose = Promise.withResolvers<void>();
    const startedClose = Promise.withResolvers<void>();
    let opens = 0;
    yield* Effect.gen(function* () {
      const gateway = yield* RelayGateway;
      yield* Effect.promise(() => gateway.resolve(address));
      const releasing = gateway.release(address);
      yield* Effect.promise(() => startedClose.promise);
      const lease = gateway.lease(address);
      const preparing = lease.prepare().catch(() => "abandoned");
      const closing = lease.close();
      finishClose.resolve();
      yield* Effect.promise(() => Promise.all([releasing, closing]));
      expect(yield* Effect.promise(() => preparing)).toBe("abandoned");
      expect(opens).toBe(1);
      expect(yield* Effect.promise(() => gateway.resolve(address))).toBe("http://127.0.0.1:3000");
      expect(opens).toBe(2);
    }).pipe(
      Effect.provide(
        layer({
          fetch,
          open: async () => {
            opens++;
            return {
              prepare: async () => "http://127.0.0.1:3000",
              close: async () => {
                startedClose.resolve();
                await finishClose.promise;
              },
            };
          },
        }),
      ),
      Effect.scoped,
    );
  }),
);

it.effect("publishes each endpoint's reported transport and clears it on release", () =>
  Effect.gen(function* () {
    const reports: Array<RelayReport> = [];
    let notified = 0;
    yield* Effect.gen(function* () {
      const gateway = yield* RelayGateway;
      const unsubscribe = gateway.subscribe(() => {
        notified++;
      });
      yield* Effect.promise(() => gateway.resolve(address));
      expect(gateway.path(address)).toBeUndefined();
      const report = reports[0]!;
      report({ via: "direct" });
      report({ via: "direct" });
      expect(gateway.path(address + "/")?.via).toBe("direct");
      expect(notified).toBe(1);
      report({ via: "relay" });
      expect(gateway.path(address)?.via).toBe("relay");
      expect(notified).toBe(2);

      yield* Effect.promise(() => gateway.release(address));
      expect(gateway.path(address)).toBeUndefined();
      expect(notified).toBe(3);
      report({ via: "direct" });
      expect(gateway.path(address)).toBeUndefined();

      yield* Effect.promise(() => gateway.resolve(address));
      reports[1]!({ via: "direct" });
      expect(notified).toBe(4);
      unsubscribe();
      reports[1]!({ via: "relay" });
      expect(gateway.path(address)?.via).toBe("relay");
      expect(notified).toBe(4);
    }).pipe(
      Effect.provide(
        layer({
          fetch,
          open: async (_address, report) => {
            reports.push(report);
            return { prepare: async () => "http://127.0.0.1:3000", close: async () => {} };
          },
        }),
      ),
      Effect.scoped,
    );
  }),
);
