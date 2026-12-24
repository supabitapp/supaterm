import {
  applyCommandOutputFrame,
  EMPTY_COMMAND_OUTPUT,
} from "@supaterm/client-runtime/state/command-output";
import { GUEST_COMMAND_OUTPUT_ROUTE, GUEST_ITEM_ROUTE } from "@supaterm/contracts/guestShare";
import {
  OrchestrationV2CommandOutputFrame,
  OrchestrationV2GetTurnItemResult,
} from "@supaterm/contracts/orchestrationV2";
import * as Cause from "effect/Cause";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Queue from "effect/Queue";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import * as Atom from "effect/reactivity/Atom";
import { msg } from "gt-react";

import { MarkedText, translatableMessage } from "@supaterm/client-runtime/errors";

import type { TurnItemSource } from "../chat/timelineRowContext";
import { followGuestEvents, type GuestConnection } from "./guestConnection";

/** What an expanded guest row says when it cannot read the item. */
class GuestItemReadError extends Schema.TaggedError<GuestItemReadError>()("GuestItemReadError", {
  message: Schema.String,
  i18nMessage: MarkedText,
}) {}

const decodeDetail = Schema.decodeUnknownSync(Schema.toCodecJson(OrchestrationV2GetTurnItemResult));
const decodeFrame = Schema.decodeUnknownOption(
  Schema.fromJsonString(OrchestrationV2CommandOutputFrame),
);

const itemPath = (route: string, itemId: string) => `${route}?item=${encodeURIComponent(itemId)}`;

/** `item` is null when the thread no longer has the item, or the share ended. */
async function fetchGuestItemDetail(
  connection: GuestConnection,
  itemId: string,
): Promise<OrchestrationV2GetTurnItemResult> {
  const response = await connection.request(itemPath(GUEST_ITEM_ROUTE, itemId));
  if (response.status === 403) return { item: null };
  if (!response.ok) throw new Error(`Guest item request failed with ${response.status}.`);
  return decodeDetail(await response.json());
}

/** Ends after the frame of a settled command. */
const commandOutput = (connection: GuestConnection, itemId: string) =>
  Stream.callback<OrchestrationV2CommandOutputFrame, GuestItemReadError>((queue) =>
    Effect.acquireRelease(
      Effect.sync(() => {
        const stop = followGuestEvents(connection, itemPath(GUEST_COMMAND_OUTPUT_ROUTE, itemId), {
          data: (data) => {
            const frame = decodeFrame(data);
            if (Option.isNone(frame)) return;
            Queue.offerUnsafe(queue, frame.value);
            if (!frame.value.running) {
              stop();
              Queue.endUnsafe(queue);
            }
          },
          status: (status) => {
            if (status !== "refused") return;
            Queue.failCauseUnsafe(
              queue,
              Cause.fail(
                new GuestItemReadError(translatableMessage(msg("Output is no longer available."))),
              ),
            );
          },
        });
        return stop;
      }),
      (stop) => Effect.sync(stop),
    ),
  ).pipe(
    // `scan` emits its seed first; skipping it keeps the row "loading" until the first frame.
    Stream.scan(() => EMPTY_COMMAND_OUTPUT, applyCommandOutputFrame),
    Stream.filter((view) => view !== EMPTY_COMMAND_OUTPUT),
  );

/** Expanded rows on the guest page read through the page's connection to the host. */
export function guestTurnItemSource(connection: GuestConnection): TurnItemSource {
  // Keyed by JSON so an item id can never run into its revision.
  const details = Atom.family((key: string) => {
    const [itemId] = JSON.parse(key) as [string, string];
    return Atom.make(
      Effect.tryPromise({
        try: () => fetchGuestItemDetail(connection, itemId),
        catch: () => new GuestItemReadError(translatableMessage(msg("Could not load this item."))),
      }),
    );
  });
  const outputs = Atom.family((itemId: string) => Atom.make(commandOutput(connection, itemId)));
  return {
    detail: ({ itemId, revision }) => details(JSON.stringify([itemId, revision])),
    commandOutput: ({ itemId }) => outputs(itemId),
  };
}
