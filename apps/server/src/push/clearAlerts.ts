import type { AuthSessionId } from "@supaterm/contracts/baseSchemas";
import type { MobilePushError } from "@supaterm/contracts/rpc";
import { clearingPushRevision, pushKeys } from "@supaterm/shared/mobilePush";
import * as Effect from "effect/Effect";
import { type makePostPush, sealAlert } from "./delivery.ts";
import type { makeRegistrations, Registration } from "./registrations.ts";
import type { makeSentAlerts } from "./sentAlerts.ts";

const lifetime = 12 * 3_600;
const retryMs = 300_000;
const eventsPerPush = 40;
// Apple throttles background pushes past two or three an hour, so three may go at once and then
// one every 20 minutes. Each carries the recent list, so a dropped one is made up by the next.
const spacingMs = 20 * 60_000;
const burstMs = 2 * spacingMs;

/** Tells phones which of their alerts were read, and returns when to look again. */
export const makeClearAlerts = (
  registrations: Effect.Success<typeof makeRegistrations>,
  sentAlerts: Effect.Success<typeof makeSentAlerts>,
  privateKey: Effect.Effect<Uint8Array, MobilePushError>,
  authorized: (r: Registration) => Effect.Effect<boolean, MobilePushError>,
  post: ReturnType<typeof makePostPush>,
) => {
  const retryAt = new Map<AuthSessionId, number>();

  const clearPhone = Effect.fn("MobilePush.clearPhone")(function* (
    registration: Registration,
    now: number,
  ) {
    const { sessionId } = registration;
    const { read = [], cleared } = (yield* sentAlerts.all).get(sessionId) ?? {};
    const through = read.at(-1);
    if (through === undefined || through === cleared?.through) return Infinity;
    const spentUntil = cleared?.spentUntil ?? 0;
    const openAt = Math.max(retryAt.get(sessionId) ?? 0, spentUntil - burstMs);
    if (now < openAt) return openAt;
    if (!(yield* authorized(registration))) return Infinity;
    const keys = pushKeys(yield* privateKey, registration.publicKey, registration.installation);
    const envelope = sealAlert(
      keys,
      { kind: "clear", events: read.slice(-eventsPerPush) },
      Math.floor(now / 1000) + lifetime,
    );
    const { status } = yield* post("clear", registration, keys.sender, envelope);
    if (status !== 204)
      yield* Effect.logWarning("Push gateway refused to clear read alerts", {
        status,
        gateway: registration.gateway,
      });
    if (status === 410 || status === 403) {
      yield* registrations.removeIfCurrent(registration);
      return Infinity;
    }
    if ([409, 429, 503].includes(status)) {
      retryAt.set(sessionId, now + retryMs);
      return now + retryMs;
    }
    retryAt.delete(sessionId);
    yield* sentAlerts.noteCleared(sessionId, {
      through,
      spentUntil: status === 204 ? Math.max(spentUntil, now) + spacingMs : spentUntil,
    });
    return Infinity;
  });

  return Effect.fn("MobilePush.clearAlerts")(function* (
    phones: Iterable<Registration>,
    now: number,
  ) {
    const waits = yield* Effect.forEach(
      Array.from(phones).filter(
        ({ alerts, clientRevision = 1 }) =>
          alerts !== false && clientRevision >= clearingPushRevision,
      ),
      (registration) =>
        clearPhone(registration, now).pipe(
          Effect.catchCause(() =>
            Effect.as(Effect.logWarning("Clearing read alerts failed"), Infinity),
          ),
        ),
      { concurrency: 4 },
    );
    return Math.min(...waits);
  });
};
