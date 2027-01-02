import {
  FLEET_OFFER_MAX_IDS,
  FLEET_PAGE_MAX_BYTES,
  FLEET_PAGE_MAX_ITEMS,
  type FleetCursor,
  type FleetExchangeRequest,
  type FleetExchangeResponse,
  type FleetId,
  type FleetItem,
  type FleetItemId,
} from "@supaterm/contracts/fleet";
import * as Effect from "effect/Effect";

const ENVELOPE_BYTES = 1_024;
const PAGE_BUDGET = FLEET_PAGE_MAX_BYTES - ENVELOPE_BYTES;
// Enough for every record of a full fleet both ways, so a peer that never settles still ends.
const MAX_ROUNDS = 256;

const utf8Length = (text: string) => new TextEncoder().encode(text).length;
const wireSize = (value: unknown) => utf8Length(JSON.stringify(value)) + 1;

/** The items that fit one page after `reserved` bytes, in order. */
export const fleetPage = <Item extends FleetItem>(items: Iterable<Item>, reserved = 0) => {
  const page: Array<Item> = [];
  let size = reserved;
  for (const item of items) {
    size += wireSize({ body: item.body, signature: item.signature });
    if (size > PAGE_BUDGET || page.length === FLEET_PAGE_MAX_ITEMS) break;
    page.push(item);
  }
  return page;
};

export const fleetIdsSize = (ids: ReadonlyArray<FleetItemId>) => wireSize(ids);

interface FleetExchangeSide {
  readonly digest: string;
  readonly items: ReadonlyMap<FleetItemId, FleetItem>;
}

/** Exchanges items with one computer until each side has what the other held at the start. */
export const exchangeFleetItems = Effect.fn("fleet.exchange")(function* <E, R, E2, R2>(input: {
  readonly fleetId: FleetId;
  readonly cursor: FleetCursor | null;
  /** Read again each round, because received items change it. */
  readonly local: Effect.Effect<FleetExchangeSide, E2, R2>;
  readonly send: (request: FleetExchangeRequest) => Effect.Effect<FleetExchangeResponse, E, R>;
  /** Checks and keeps a page. A page is whole, so stopping after any of them loses nothing. */
  readonly receive: (items: ReadonlyArray<FleetItem>) => Effect.Effect<void, E2, R2>;
  readonly idOf: (item: FleetItem) => FleetItemId;
}) {
  const settled = new Set<FleetItemId>();
  let cursor = input.cursor;
  let restarted = cursor === null;
  let wanted: ReadonlyArray<FleetItemId> = [];
  for (let round = 0; round < MAX_ROUNDS; round += 1) {
    const local = yield* input.local;
    const items = fleetPage(
      wanted.flatMap((id) => {
        const item = local.items.get(id);
        return item === undefined ? [] : [item];
      }),
    );
    for (const item of items) settled.add(input.idOf(item));
    wanted = wanted.filter((id) => !settled.has(id) && local.items.has(id));
    // The first request asks only whether anything differs. Most of the time nothing does.
    const offer =
      round === 0 || items.length > 0 || wanted.length > 0
        ? []
        : [...local.items.keys()].filter((id) => !settled.has(id)).slice(0, FLEET_OFFER_MAX_IDS);
    const response: FleetExchangeResponse = yield* input.send({
      fleetId: input.fleetId,
      digest: local.digest,
      cursor,
      offer,
      items,
    });
    const want = new Set(response.want);
    for (const id of offer) if (!want.has(id)) settled.add(id);
    wanted = [...wanted, ...want];
    for (const item of response.items) settled.add(input.idOf(item));
    if (response.items.length > 0) yield* input.receive(response.items);
    cursor = response.cursor;
    const now = yield* input.local;
    if (response.digest === now.digest) return { cursor, complete: true };
    const unsettled = wanted.length > 0 || [...now.items.keys()].some((id) => !settled.has(id));
    if (response.more || unsettled) continue;
    // A cursor can outlive what it was for, so a difference left at the end reads from the start.
    if (restarted) return { cursor, complete: false };
    restarted = true;
    cursor = null;
  }
  return { cursor, complete: false };
});
