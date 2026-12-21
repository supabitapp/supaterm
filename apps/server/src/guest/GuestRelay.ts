import {
  GUEST_PAGE_ORIGIN,
  type GuestShareId,
  GuestShareCreateError,
  type ThreadId,
  type ServerSettings,
} from "@supaterm/contracts";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";
import * as Schedule from "effect/Schedule";
import * as Stream from "effect/Stream";
import * as ServerConfig from "../config.ts";
import { IrohHelper } from "../iroh/IrohHelper.ts";
import { openIrohListener } from "../iroh/IrohIngress.ts";
import { OrchestratorV2 } from "../orchestration-v2/Orchestrator.ts";
import { ServerSettingsService } from "../serverSettings.ts";
import { type GuestOperations, serveGuestStream } from "./guestRelayWire.ts";

import { endsShareFor } from "./guestView.ts";

const END_DELIVERY_MS = 1000;
/** Threads a host shares over the relay, paused ones too. The helper allows some more, for resets. */
const RELAY_LINK_LIMIT = 50;
const unavailable = new GuestShareCreateError({ reason: "relay_unavailable" });

export const makeGuestRelay = Effect.fn("GuestRelay.make")(function* (
  service: GuestOperations,
  allowed: (settings: ServerSettings) => ReadonlyArray<string>,
  keyFor: (id: GuestShareId) => Effect.Effect<string>,
) {
  const helper = yield* Effect.serviceOption(IrohHelper);
  const settings = yield* ServerSettingsService;
  const orchestrator = yield* OrchestratorV2;
  const config = yield* ServerConfig.ServerConfig;
  const parent = yield* Effect.scope;
  const run = Effect.runForkWith(yield* Effect.context<FileSystem.FileSystem>());
  const active = new Map<
    GuestShareId,
    { threadId: ThreadId; relayUrl: string; fiber: Fiber.Fiber<void>; opened: boolean }
  >();
  const start = Effect.fn("GuestRelay.start")(function* (
    threadId: ThreadId,
    shareId: GuestShareId,
    savedUrl?: string,
  ) {
    if (Option.isNone(helper)) return yield* unavailable;
    const client = helper.value;
    const urls = allowed(yield* settings.getSettings.pipe(Effect.mapError(() => unavailable)));
    const relayUrl = savedUrl ?? urls[0];
    if (!relayUrl || !urls.includes(relayUrl) || active.has(shareId)) return yield* unavailable;
    const ready = yield* Deferred.make<string, GuestShareCreateError>();
    const secretKey = yield* keyFor(shareId);
    const fiber = yield* Effect.gen(function* () {
      const process = yield* client.client;
      const ingress = yield* openIrohListener((socket) => {
        socket.pause();
        socket.on("error", () => socket.destroy());
        const job = run(serveGuestStream(service, socket, shareId));
        socket.once("close", () => job.interruptUnsafe());
      });
      const guest = process.openGuest({
        secretKey,
        relayUrl,
        ingress: { address: ingress.address, secret: ingress.secret },
      });
      yield* Effect.addFinalizer(() => Effect.sync(guest.close));
      const endpoint = yield* Effect.tryPromise({
        try: () => guest.ready,
        catch: () => unavailable,
      }).pipe(Effect.timeout("15 seconds"));
      if (endpoint === null) {
        yield* Deferred.fail(ready, new GuestShareCreateError({ reason: "relay_limit" }));
        return;
      }
      yield* Deferred.succeed(ready, endpoint);
      yield* Effect.promise(() => process.exited);
    }).pipe(
      Effect.scoped,
      Effect.catch(() => Deferred.fail(ready, unavailable)),
      Effect.repeat(Schedule.spaced("5 seconds")),
      Effect.asVoid,
      Effect.ensuring(Effect.sync(() => active.delete(shareId))),
      Effect.forkIn(parent),
    );
    active.set(shareId, { threadId, relayUrl, fiber, opened: savedUrl !== undefined });
    const close = Fiber.interrupt(fiber);
    const online = Deferred.await(ready).pipe(
      Effect.timeoutOrElse({ duration: "18 seconds", orElse: () => Effect.fail(unavailable) }),
      Effect.onError(() => close),
    );
    const page =
      config.devUrl && new URL(relayUrl).hostname === "127.0.0.1"
        ? config.devUrl.origin
        : GUEST_PAGE_ORIGIN;
    return { relayUrl, online, close, page };
  });
  const open = Effect.fn("GuestRelay.open")(function* (
    threadId: ThreadId,
    shareId: GuestShareId,
    replacing: boolean,
  ) {
    if (!replacing) {
      const shared = yield* orchestrator.relayGuestThreads.pipe(Effect.mapError(() => unavailable));
      if (shared.length >= RELAY_LINK_LIMIT) {
        return yield* new GuestShareCreateError({ reason: "relay_limit" });
      }
    }
    const { relayUrl, online, close, page } = yield* start(threadId, shareId);
    return { relayUrl, endpoint: yield* online, close, page };
  });
  const restore = Effect.fn("GuestRelay.restore")(
    function* (threadId: ThreadId) {
      const liveShare = orchestrator
        .getThreadRecords(threadId, [])
        .pipe(
          Effect.map(({ thread }) =>
            thread.guestShare?.permission && !thread.archivedAt && !thread.deletedAt
              ? thread.guestShare
              : null,
          ),
        );
      const share = yield* liveShare;
      if (!share?.relayUrl || active.has(share.id)) return;
      const { close } = yield* start(threadId, share.id, share.relayUrl);
      // One that ended before `start` registered it was missed by the event handler below.
      if ((yield* liveShare)?.id !== share.id) yield* close;
    },
    (effect) => Effect.ignore(effect),
  );
  if (Option.isSome(helper)) {
    const changes = yield* settings.subscribeChanges;
    yield* orchestrator.streamDomainEvents.pipe(
      Stream.runForEach((event) =>
        Effect.gen(function* () {
          if (!active.size) return;
          switch (event.type) {
            case "thread.guest-share-updated":
            case "thread.archived":
            case "thread.deleted":
            case "thread.runtime-mode-updated":
              for (const [id, entry] of active) {
                if (entry.threadId !== event.threadId) continue;
                if (
                  event.payload.guestShare?.id === id &&
                  !event.payload.archivedAt &&
                  !event.payload.deletedAt
                ) {
                  entry.opened = true;
                } else if (entry.opened && endsShareFor(id)(event)) {
                  yield* Fiber.interrupt(entry.fiber).pipe(
                    Effect.delay(END_DELIVERY_MS),
                    Effect.forkIn(parent),
                  );
                }
              }
          }
        }),
      ),
      Effect.forkScoped,
    );
    const reconcile = Effect.fn("GuestRelay.reconcile")(function* (value: ServerSettings) {
      const urls = allowed(value);
      for (const entry of active.values()) {
        if (!urls.includes(entry.relayUrl)) yield* Fiber.interrupt(entry.fiber);
      }
      if (urls.length)
        yield* orchestrator.relayGuestThreads.pipe(
          Effect.flatMap((threads) =>
            Effect.forEach(threads, restore, { concurrency: 4, discard: true }),
          ),
          Effect.ignore,
        );
    });
    yield* Stream.concat(Stream.fromEffect(settings.getSettings), changes).pipe(
      Stream.changesWith((a, b) => allowed(a).join() === allowed(b).join()),
      Stream.runForEach(reconcile),
      Effect.forkScoped,
    );
  }
  return { open };
});
