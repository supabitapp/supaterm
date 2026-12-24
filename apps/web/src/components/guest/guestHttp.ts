import {
  GUEST_ROUTE_PREFIX,
  type GuestCancelRequest,
  type GuestHoldRequest,
  type GuestRespondRequest,
  type GuestStopRequest,
} from "@supaterm/contracts/guestShare";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { getMessages, msg } from "gt-react";

import type { GuestConnection } from "./guestConnection";

const decodeErrorBody = Schema.decodeUnknownOption(Schema.Struct({ message: Schema.String }));

/** The message a guest route gave for a refusal, or `fallback` when it gave none. */
export const guestRefusal = (json: unknown, fallback: string) =>
  Option.match(decodeErrorBody(json), { onNone: () => fallback, onSome: ({ message }) => message });

type GuestAction = "messages" | "stop" | "respond" | "hold" | "cancel" | "transcribe";

/**
 * What came of a POST to a guest route. `unanswered` means no answer arrived, so the host may
 * have acted on it; `refused` means the host answered and did nothing.
 */
type GuestPostOutcome =
  | { readonly status: "done"; readonly response: Response }
  | { readonly status: "refused" | "unanswered"; readonly message: string };

export async function postGuestRoute(
  connection: GuestConnection,
  action: GuestAction,
  init: Pick<RequestInit, "body" | "headers" | "signal">,
): Promise<GuestPostOutcome> {
  const m = await getMessages();
  let response: Response;
  try {
    response = await connection.request(`${GUEST_ROUTE_PREFIX}/${action}`, {
      ...init,
      method: "POST",
    });
  } catch {
    return { status: "unanswered", message: m(msg("Could not reach your computer.")) };
  }
  if (response.ok) return { status: "done", response };
  const json: unknown = await response.json().catch(() => null);
  return {
    // A guest route's own refusals are 4xx; anything else came from in between. Going too fast says
    // nothing about an earlier copy of this post, so a retry must stay the same one.
    status: response.status >= 500 || response.status === 429 ? "unanswered" : "refused",
    message: guestRefusal(json, m(msg("Something went wrong. Try again."))),
  };
}

/** Resolves to null on success, or to a message the guest can read. */
export async function postGuest(
  connection: GuestConnection,
  action: Exclude<GuestAction, "messages" | "transcribe">,
  body:
    | typeof GuestStopRequest.Encoded
    | typeof GuestRespondRequest.Encoded
    | typeof GuestHoldRequest.Encoded
    | typeof GuestCancelRequest.Encoded,
): Promise<string | null> {
  const outcome = await postGuestRoute(connection, action, {
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
  return outcome.status === "done" ? null : outcome.message;
}
