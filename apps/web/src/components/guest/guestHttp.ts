import { guestTransport, type GuestPost } from "./guestTransport";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { getMessages, msg } from "gt-react";

const decodeErrorBody = Schema.decodeUnknownOption(Schema.Struct({ message: Schema.String }));

/** The message a guest route gave for a refusal, or `fallback` when it gave none. */
export const guestRefusal = (json: unknown, fallback: string) =>
  Option.match(decodeErrorBody(json), { onNone: () => fallback, onSome: ({ message }) => message });

/**
 * What came of a POST to a guest route. `unanswered` means no answer arrived, so the host may
 * have acted on it; `refused` means the host answered and did nothing.
 */
type GuestPostOutcome =
  | { readonly status: "done"; readonly response: Response }
  | { readonly status: "refused" | "unanswered"; readonly message: string };

export async function postGuestRoute(
  request: GuestPost,
  signal?: AbortSignal,
): Promise<GuestPostOutcome> {
  const m = await getMessages();
  let response: Response;
  try {
    response = await guestTransport.request(request, signal);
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
export async function postGuest(request: GuestPost): Promise<string | null> {
  const outcome = await postGuestRoute(request);
  return outcome.status === "done" ? null : outcome.message;
}
