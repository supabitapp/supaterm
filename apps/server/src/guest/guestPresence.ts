import type { GuestId, GuestShareGuest, GuestShareId } from "@supaterm/contracts";
import * as Effect from "effect/Effect";
import * as Stream from "effect/Stream";
import * as SubscriptionRef from "effect/SubscriptionRef";

interface Present {
  readonly guest: GuestShareGuest;
  readonly tabs: number;
}
type PresentGuests = ReadonlyMap<GuestId, Present>;

const nobody: PresentGuests = new Map();

/** Who has each shared thread open. Kept in memory: an open stream is what being here means. */
export const makeGuestPresence = Effect.gen(function* () {
  const shares = yield* SubscriptionRef.make<ReadonlyMap<GuestShareId, PresentGuests>>(new Map());

  const change = (shareId: GuestShareId, guest: GuestShareGuest, by: 1 | -1) =>
    SubscriptionRef.update(shares, (current) => {
      const present = new Map(current.get(shareId));
      const tabs = (present.get(guest.id)?.tabs ?? 0) + by;
      if (tabs > 0) present.set(guest.id, { guest, tabs });
      else present.delete(guest.id);
      const next = new Map(current);
      if (present.size > 0) next.set(shareId, present);
      else next.delete(shareId);
      return next;
    });

  return {
    /** Counts the guest as here until the scope closes. */
    enter: (shareId: GuestShareId, guest: GuestShareGuest) =>
      Effect.acquireRelease(change(shareId, guest, 1), () => change(shareId, guest, -1)),
    here: (shareId: GuestShareId): Stream.Stream<ReadonlyArray<GuestShareGuest>> =>
      SubscriptionRef.changes(shares).pipe(
        Stream.map((current) => current.get(shareId) ?? nobody),
        Stream.changesWith(
          (before, after) =>
            before.size === after.size && [...after.keys()].every((id) => before.has(id)),
        ),
        Stream.map((present) => [...present.values()].map(({ guest }) => guest)),
      ),
  };
});
