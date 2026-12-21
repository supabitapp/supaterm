import {
  applyCommandOutputFrame,
  EMPTY_COMMAND_OUTPUT,
} from "@supaterm/client-runtime/state/command-output";
import {
  OrchestrationV2CommandOutputFrame,
  OrchestrationV2GetTurnItemResult,
} from "@supaterm/contracts";
import * as Cause from "effect/Cause";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Queue from "effect/Queue";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import { Atom } from "effect/reactivity";
import { msg } from "gt-react";

import { guestTransport } from "./guestTransport";
import { MarkedText, translatableMessage } from "@supaterm/client-runtime/errors";

import type { TurnItemSource } from "../chat/timelineRowContext";

/** What an expanded guest row says when it cannot read the item. */
class GuestItemReadError extends Schema.TaggedError<GuestItemReadError>()("GuestItemReadError", {
  message: Schema.String,
  i18nMessage: MarkedText,
}) {}

const decodeDetail = Schema.decodeUnknownSync(Schema.toCodecJson(OrchestrationV2GetTurnItemResult));
const decodeFrame = Schema.decodeUnknownOption(
  Schema.fromJsonString(OrchestrationV2CommandOutputFrame),
);

/** `item` is null when the thread no longer has the item, or the share ended. */
async function fetchGuestItemDetail(
  shareId: string,
  itemId: string,
): Promise<OrchestrationV2GetTurnItemResult> {
  const response = await guestTransport.request({ op: "item", shareId, id: itemId });
  if (response.status === 403) return { item: null };
  if (!response.ok) throw new Error(`Guest item request failed with ${response.status}.`);
  return decodeDetail(await response.json());
}

// Keys are JSON so a share id or item id can never run into the next part.
const guestItemDetailAtom = Atom.family((key: string) => {
  const [shareId, itemId] = JSON.parse(key) as [string, string, string];
  return Atom.make(
    Effect.tryPromise({
      try: () => fetchGuestItemDetail(shareId, itemId),
      catch: () => new GuestItemReadError(translatableMessage(msg("Could not load this item."))),
    }),
  );
});

/** Ends after the frame of a settled command, so the browser does not reconnect to it. */
const guestCommandOutputAtom = Atom.family((key: string) => {
  const [shareId, itemId] = JSON.parse(key) as [string, string];
  const frames = Stream.callback<OrchestrationV2CommandOutputFrame, GuestItemReadError>((queue) =>
    Effect.acquireRelease(
      Effect.sync(() => {
        const close = guestTransport.subscribe(
          shareId,
          { op: "command-output", id: itemId },
          {
            message: (message) => {
              const frame = decodeFrame(message);
              if (Option.isNone(frame)) return;
              Queue.offerUnsafe(queue, frame.value);
              if (!frame.value.running) {
                close();
                Queue.endUnsafe(queue);
              }
            },
            closed: () => {
              Queue.failCauseUnsafe(
                queue,
                Cause.fail(
                  new GuestItemReadError(
                    translatableMessage(msg("Output is no longer available.")),
                  ),
                ),
              );
            },
          },
        );
        return close;
      }),
      (close) => Effect.sync(close),
    ),
  );
  // `scan` emits its seed first; skipping it keeps the row "loading" until the first frame.
  return Atom.make(
    frames.pipe(
      Stream.scan(() => EMPTY_COMMAND_OUTPUT, applyCommandOutputFrame),
      Stream.filter((view) => view !== EMPTY_COMMAND_OUTPUT),
    ),
  );
});

/** Expanded rows on the guest page read through the guest routes, with the page's share cookie. */
export const guestTurnItemSource = (shareId: string): TurnItemSource => ({
  detail: ({ itemId, revision }) =>
    guestItemDetailAtom(JSON.stringify([shareId, itemId, revision])),
  commandOutput: ({ itemId }) => guestCommandOutputAtom(JSON.stringify([shareId, itemId])),
});
