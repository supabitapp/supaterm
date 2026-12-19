import {
  GUEST_ROUTE_PREFIX,
  GUEST_SHARE_PARAM,
  type GuestHoldRequest,
  type GuestRedeemRequest,
  type GuestRespondRequest,
  type GuestStopRequest,
  type GuestWithdrawRequest,
} from "@supaterm/contracts";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { getMessages, msg } from "gt-react";

const decodeErrorBody = Schema.decodeUnknownOption(Schema.Struct({ message: Schema.String }));

/** The message a guest route gave for a refusal, or `fallback` when it gave none. */
export const guestRefusal = (json: unknown, fallback: string) =>
  Option.match(decodeErrorBody(json), { onNone: () => fallback, onSome: ({ message }) => message });

type GuestAction = "messages" | "stop" | "respond" | "hold" | "withdraw" | "transcribe";

export const guestActionPath = (action: GuestAction, shareId: string) =>
  `${action}?${GUEST_SHARE_PARAM}=${encodeURIComponent(shareId)}` as const;

/**
 * What came of a POST to a guest route. `unanswered` means no answer arrived, so the host may
 * have acted on it; `refused` means the host answered and did nothing.
 */
export type GuestPostOutcome =
  | { readonly status: "done"; readonly response: Response }
  | { readonly status: "refused" | "unanswered"; readonly message: string };

export async function postGuestRoute(
  path: "redeem" | `${GuestAction}?${string}`,
  init: Pick<RequestInit, "body" | "headers" | "signal">,
): Promise<GuestPostOutcome> {
  const m = await getMessages();
  let response: Response;
  try {
    response = await fetch(`${GUEST_ROUTE_PREFIX}/${path}`, { ...init, method: "POST" });
  } catch {
    return { status: "unanswered", message: m(msg("Could not reach the server.")) };
  }
  if (response.ok) return { status: "done", response };
  const json: unknown = await response.json().catch(() => null);
  return {
    // A guest route's own refusals are 4xx; anything else came from in between.
    status: response.status >= 500 ? "unanswered" : "refused",
    message: guestRefusal(json, m(msg("Something went wrong. Try again."))),
  };
}

/** Resolves to null on success, or to a message the guest can read. */
export async function postGuest(
  path: "redeem" | `${GuestAction}?${string}`,
  body:
    | typeof GuestRedeemRequest.Encoded
    | typeof GuestStopRequest.Encoded
    | typeof GuestRespondRequest.Encoded
    | typeof GuestHoldRequest.Encoded
    | typeof GuestWithdrawRequest.Encoded,
): Promise<string | null> {
  const outcome = await postGuestRoute(path, {
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
  return outcome.status === "done" ? null : outcome.message;
}
