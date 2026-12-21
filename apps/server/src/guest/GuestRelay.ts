import {
  GUEST_PAGE_ORIGIN,
  type GuestShareId,
  GuestShareCreateError,
  type ThreadId,
  type ServerSettings,
} from "@supaterm/contracts";
import * as DateTime from "effect/DateTime";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";
import * as Stream from "effect/Stream";
import * as ServerConfig from "../config.ts";
import { IrohHelper } from "../iroh/IrohHelper.ts";
import { openIrohListener } from "../iroh/IrohIngress.ts";
import { OrchestratorV2 } from "../orchestration-v2/Orchestrator.ts";
import { ServerSettingsService } from "../serverSettings.ts";
import { serveGuestStream } from "./guestRelayWire.ts";
import type { GuestShareService } from "./GuestShareService.ts";

import { endsShareFor } from "./guestView.ts";

export type GuestOperations = Omit<GuestShareService["Service"], "create" | "redeem" | "render">;

const END_DELIVERY_MS = 1000;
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
    expiresAt: string,
    savedUrl?: string,
  ) {
    if (Option.isNone(helper)) return yield* unavailable;
    const client = helper.value;
    const urls = allowed(yield* settings.getSettings.pipe(Effect.mapError(() => unavailable)));
    const relayUrl = savedUrl ?? urls[0];
    if (!relayUrl || !urls.includes(relayUrl) || active.has(shareId)) return yield* unavailable;
    const ready = yield* Deferred.make<string, GuestShareCreateError>();
    const secretKey = yield* keyFor(shareId);
    const lifetime = Date.parse(expiresAt) - DateTime.toEpochMillis(yield* DateTime.now);
    if (lifetime <= 0) return yield* unavailable;
    const once = Effect.gen(function* () {
      const process = yield* client.client;
      const ingress = yield* openIrohListener((socket, endpointId) => {
        socket.pause();
        socket.on("error", () => socket.destroy());
        const job = run(serveGuestStream(service, socket, { threadId, shareId, endpointId }));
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
        const refusedNewLink = yield* Deferred.fail(
          ready,
          new GuestShareCreateError({ reason: "relay_limit" }),
        );
        return !refusedNewLink;
      }
      yield* Deferred.succeed(ready, endpoint);
      yield* Effect.promise(() => process.exited);
      return true;
    }).pipe(Effect.scoped);
    const supervise = Effect.gen(function* () {
      while (true) {
        const retry = yield* once.pipe(
          Effect.catch(() => Deferred.fail(ready, unavailable).pipe(Effect.as(true))),
        );
        if (!retry) return;
        yield* Effect.sleep("5 seconds");
      }
    });
    const fiber = yield* supervise.pipe(
      Effect.timeoutOption(lifetime + END_DELIVERY_MS),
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
    expiresAt: string,
  ) {
    const { relayUrl, online, close, page } = yield* start(threadId, shareId, expiresAt);
    return { relayUrl, endpoint: yield* online, close, page };
  });
  const restore = Effect.fn("GuestRelay.restore")(
    function* (threadId: ThreadId) {
      const { thread } = yield* orchestrator.getThreadRecords(threadId, []);
      const share = thread.guestShare;
      if (share?.relayUrl && !active.has(share.id) && !thread.archivedAt && !thread.deletedAt) {
        yield* start(threadId, share.id, share.expiresAt, share.relayUrl);
      }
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
