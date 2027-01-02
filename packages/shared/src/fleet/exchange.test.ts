import { describe, expect, it } from "@effect/vitest";
import {
  FLEET_PAGE_MAX_BYTES,
  FleetId,
  FleetSignature,
  type FleetExchangeRequest,
  type FleetExchangeResponse,
  type FleetItem,
} from "@supaterm/contracts/fleet";
import * as Effect from "effect/Effect";

import { exchangeFleetItems, fleetIdsSize, fleetPage } from "./exchange.ts";
import { fleetDigest, fleetItemId } from "./records.ts";

const fleetId = FleetId.make("f".repeat(43));
const signature = FleetSignature.make("s".repeat(86));
const itemsNamed = (prefix: string, count: number, size = 400) =>
  Array.from({ length: count }, (_, index): FleetItem => ({
    body: `"${prefix}${index}"`.padEnd(size, '"'),
    signature,
  }));
const bytes = (value: unknown) => new TextEncoder().encode(JSON.stringify(value)).length;

/** One computer's items in arrival order, answering as the server does. */
function side(initial: ReadonlyArray<FleetItem>, store = "store") {
  const items = new Map(initial.map((item) => [fleetItemId(item), item]));
  const requests: Array<FleetExchangeRequest> = [];
  const responses: Array<FleetExchangeResponse> = [];
  const keep = (page: ReadonlyArray<FleetItem>) => {
    for (const item of page) items.set(fleetItemId(item), item);
  };
  return {
    items,
    keep,
    requests,
    responses,
    local: Effect.sync(() => ({ digest: fleetDigest(items.keys()), items: new Map(items) })),
    answer: (request: FleetExchangeRequest) =>
      Effect.sync(() => {
        requests.push(request);
        keep(request.items);
        const digest = fleetDigest(items.keys());
        const after = request.cursor?.store === store ? request.cursor.sequence : 0;
        const want = request.offer.filter((id) => !items.has(id));
        const rest = [...items.values()].slice(after);
        const page = digest === request.digest ? [] : fleetPage(rest, fleetIdsSize(want));
        const response = {
          digest,
          items: page,
          want,
          more: digest !== request.digest && page.length < rest.length,
          cursor: { store, sequence: after + page.length },
        };
        responses.push(response);
        return response;
      }),
  };
}
type Side = ReturnType<typeof side>;

const exchange = (caller: Side, host: Side, cursor: FleetExchangeRequest["cursor"] = null) =>
  exchangeFleetItems({
    fleetId,
    cursor,
    local: caller.local,
    send: host.answer,
    receive: (page) => Effect.sync(() => caller.keep(page)),
    idOf: fleetItemId,
  });

describe("exchangeFleetItems", () => {
  it.effect("gives both sides everything in pages no larger than the limit", () =>
    Effect.gen(function* () {
      const shared = itemsNamed("shared", 40);
      const caller = side([...shared, ...itemsNamed("caller", 700, 900)]);
      const host = side([...shared, ...itemsNamed("host", 300, 900)]);
      expect((yield* exchange(caller, host)).complete).toBe(true);
      expect(caller.items.size).toBe(1_040);
      expect(new Set(caller.items.keys())).toEqual(new Set(host.items.keys()));
      for (const page of [...host.requests, ...host.responses]) {
        expect(bytes(page)).toBeLessThanOrEqual(FLEET_PAGE_MAX_BYTES);
      }
      const sent = host.requests.flatMap(({ items }) => items.map(fleetItemId));
      expect(sent).toHaveLength(700);
      expect(new Set(sent).size).toBe(700);
    }),
  );

  it.effect("asks once and sends nothing when both sides match", () =>
    Effect.gen(function* () {
      const host = side(itemsNamed("shared", 200));
      expect((yield* exchange(side(itemsNamed("shared", 200)), host)).complete).toBe(true);
      expect(host.requests).toHaveLength(1);
      expect(bytes(host.requests[0])).toBeLessThan(300);
      expect(host.responses[0]).toMatchObject({ items: [], want: [], more: false });
    }),
  );

  it.effect("reads from the start when a cursor skipped something", () =>
    Effect.gen(function* () {
      const caller = side([]);
      const host = side(itemsNamed("host", 5));
      const result = yield* exchange(caller, host, { store: "store", sequence: 4 });
      expect(result.complete).toBe(true);
      expect(caller.items.size).toBe(5);
    }),
  );

  it.effect("resumes an interrupted exchange without losing the pages it kept", () =>
    Effect.gen(function* () {
      const caller = side([]);
      const host = side(itemsNamed("host", 300, 900));
      let pages = 0;
      const failed = yield* exchangeFleetItems({
        fleetId,
        cursor: null,
        local: caller.local,
        send: (request) => {
          pages += 1;
          return pages === 3 ? Effect.fail("dropped") : host.answer(request);
        },
        receive: (page) => Effect.sync(() => caller.keep(page)),
        idOf: fleetItemId,
      }).pipe(Effect.flip);
      expect(failed).toBe("dropped");
      const kept = caller.items.size;
      expect(kept).toBeGreaterThan(0);
      expect((yield* exchange(caller, host)).complete).toBe(true);
      expect(caller.items.size).toBe(300);
    }),
  );

  it.effect("ends when the other side keeps an item this one refuses", () =>
    Effect.gen(function* () {
      const host = side(itemsNamed("host", 3));
      const caller = side(itemsNamed("caller", 2));
      const result = yield* exchangeFleetItems({
        fleetId,
        cursor: null,
        local: caller.local,
        send: host.answer,
        receive: () => Effect.void,
        idOf: fleetItemId,
      });
      expect(result.complete).toBe(false);
      expect(host.items.size).toBe(5);
      expect(host.requests.length).toBeLessThan(6);
    }),
  );
});
