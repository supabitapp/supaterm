import {
  type CommandId,
  guestShareAccess,
  GuestShareCreateError,
  type GuestShareCreateInput,
  GuestShareId,
  type GuestShareSetAccessInput,
  type GuestShareTarget,
  type ThreadGuestShare,
} from "@supaterm/contracts";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";

import type * as Orchestrator from "../orchestration-v2/Orchestrator.ts";
import type { makeGuestRelay } from "./GuestRelay.ts";

type GuestRelay = Effect.Success<ReturnType<typeof makeGuestRelay>>;

/** What a thread's owner does with its link. What guests do through it is GuestShareService's. */
export function makeGuestLinks({
  orchestrator,
  commandId,
  newId,
  signInvite,
  forNewLink,
  openRelay,
  devUrl,
  refusal,
}: {
  readonly orchestrator: Orchestrator.OrchestratorV2["Service"];
  readonly commandId: (label: string) => Effect.Effect<CommandId>;
  readonly newId: Effect.Effect<string>;
  readonly signInvite: (shareId: GuestShareId) => Effect.Effect<string>;
  readonly forNewLink: Effect.Effect<string | null>;
  readonly openRelay: GuestRelay["open"];
  readonly devUrl: URL | undefined;
  /** Why this host makes no links right now, or null when it does. */
  readonly refusal: Effect.Effect<"disabled" | "policy" | null>;
}) {
  /** The thread's link, while it is still the one the caller means. */
  const sharedLink = Effect.fn("GuestShareService.sharedLink")(function* ({
    threadId,
    shareId,
  }: GuestShareTarget) {
    const { thread } = yield* orchestrator.getThreadRecords(threadId, []).pipe(
      // oxlint-disable-next-line supaterm/require-error-cause -- RPC wire error that carries only a reason code clients match on
      Effect.mapError(() => new GuestShareCreateError({ reason: "read_failed" })),
    );
    return thread.guestShare?.permission && thread.guestShare.id === shareId
      ? thread.guestShare
      : yield* new GuestShareCreateError({ reason: "changed" });
  });
  const linkUrl = Effect.fn("GuestShareService.linkUrl")(function* (share: ThreadGuestShare) {
    const credential = yield* signInvite(share.id);
    const origin = devUrl?.host === share.host ? devUrl.origin : `https://${share.host}`;
    return share.relayUrl && share.relayEndpointId
      ? `${origin}/v1/#${new URLSearchParams({ relay: share.relayUrl, host: share.relayEndpointId, invite: credential })}`
      : `${origin}/guest#${credential}`;
  });
  const create = Effect.fn("GuestShareService.create")(function* (input: GuestShareCreateInput) {
    const reason = yield* refusal;
    if (reason !== null) return yield* new GuestShareCreateError({ reason });
    const shareId = GuestShareId.make(yield* newId);
    const relayed = input.viaRelay ? yield* openRelay(input.threadId, shareId) : undefined;
    const origin = relayed?.page ?? (yield* forNewLink);
    if (!origin) return yield* new GuestShareCreateError({ reason: "connect_unavailable" });
    yield* orchestrator
      .dispatch({
        type: "thread.guest-share.open",
        commandId: yield* commandId("open"),
        threadId: input.threadId,
        shareId,
        host: new URL(origin).host,
        ...(relayed ? { relay: { url: relayed.relayUrl, endpointId: relayed.endpoint } } : {}),
        access: input.access ?? "suggest",
      })
      .pipe(
        // oxlint-disable-next-line supaterm/require-error-cause -- RPC wire error that carries only a reason code clients match on
        Effect.mapError(() => new GuestShareCreateError({ reason: "thread_unavailable" })),
        Effect.onError(() => relayed?.close ?? Effect.void),
      );
    const share = yield* sharedLink({ threadId: input.threadId, shareId });
    return { url: yield* linkUrl(share), share };
  });
  const link = Effect.fn("GuestShareService.link")(function* (target: GuestShareTarget) {
    const share = yield* sharedLink(target);
    return {
      url: yield* linkUrl(share),
      access: guestShareAccess(share, DateTime.toEpochMillis(yield* DateTime.now)),
    };
  });
  const setAccess = Effect.fn("GuestShareService.setAccess")(function* ({
    threadId,
    shareId,
    access,
  }: GuestShareSetAccessInput) {
    yield* orchestrator
      .dispatch({
        type: "thread.guest-share.access.set",
        commandId: yield* commandId("access"),
        threadId,
        shareId,
        access,
      })
      .pipe(
        // oxlint-disable-next-line supaterm/require-error-cause -- RPC wire error that carries only a reason code clients match on
        Effect.mapError(() => new GuestShareCreateError({ reason: "changed" })),
      );
  });

  return { create, link, setAccess };
}
