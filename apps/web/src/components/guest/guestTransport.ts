import {
  GUEST_ROUTE_PREFIX,
  GUEST_SHARE_PARAM,
  type GuestRelayRequest,
  type GuestSubmitRequest,
} from "@supaterm/contracts";
import { guestAttachmentUrl, guestMediaUrl, inviteShareId } from "./guestStream.logic";

type Wire = typeof GuestRelayRequest.Encoded;
export type GuestPost =
  | Extract<Wire, { op: "redeem" | "respond" | "hold" | "stop" }>
  | { op: "messages"; body: typeof GuestSubmitRequest.Encoded; files: readonly File[] }
  | { op: "transcribe"; shareId: string; audio: Uint8Array<ArrayBuffer> };

type GuestRead =
  | { op: "session"; shareId: string }
  | { op: "history"; shareId: string; cursor: string }
  | { op: "item" | "attachment"; shareId: string; id: string }
  | { op: "media"; shareId: string; path: string };

export interface GuestTransport {
  readonly entry: GuestEntry;
  readonly directUrls: boolean;
  readonly request: (request: GuestPost | GuestRead, signal?: AbortSignal) => Promise<Response>;
  readonly subscribe: (
    shareId: string,
    request: { op: "stream" } | { op: "command-output"; id: string },
    callbacks: GuestSubscription,
  ) => () => void;
}

interface GuestSubscription {
  readonly message: (line: string) => void;
  readonly closed: () => void;
  readonly disconnected?: () => void;
}

interface GuestEntry {
  /** Unspent invite from the URL hash, if this load came from a link. */
  credential: string | null;
  readonly shareId: string | null;
}

let capturedEntry: GuestEntry | null = null;

/**
 * The invite credential travels in the URL hash so it never reaches a server log. It is read
 * once and removed from history, so it lives only in memory. Opening the page never redeems it:
 * only submitting a name does, so a reload before that leaves the link usable.
 */
function takeGuestEntry(): GuestEntry {
  if (capturedEntry === null) {
    // A malformed fragment is an invalid link, not a crash.
    let credential = "";
    try {
      credential = decodeURIComponent(window.location.hash.slice(1)).trim();
    } catch {}
    const shareId =
      credential !== ""
        ? inviteShareId(credential)
        : new URLSearchParams(window.location.search).get(GUEST_SHARE_PARAM);
    // The share stays in the URL, so a reload or bookmark finds this browser's session for it.
    window.history.replaceState(
      window.history.state,
      "",
      shareId === null
        ? window.location.pathname
        : `${window.location.pathname}?${GUEST_SHARE_PARAM}=${encodeURIComponent(shareId)}`,
    );
    capturedEntry = { credential: credential === "" ? null : credential, shareId };
  }
  return capturedEntry;
}

const route = (op: string, shareId: string) =>
  `${GUEST_ROUTE_PREFIX}/${op}?${GUEST_SHARE_PARAM}=${encodeURIComponent(shareId)}`;

export let guestTransport: GuestTransport = {
  get entry() {
    return takeGuestEntry();
  },
  directUrls: true,
  request(request, signal) {
    switch (request.op) {
      case "session":
        return fetch(route("session", request.shareId));
      case "history":
        return fetch(
          `${route("history", request.shareId)}&cursor=${encodeURIComponent(request.cursor)}&compactIds=1&compactItemBodies=1`,
        );
      case "item":
        return fetch(`${route("item", request.shareId)}&item=${encodeURIComponent(request.id)}`);
      case "attachment":
        return fetch(guestAttachmentUrl(request.shareId, request.id), { signal: signal ?? null });
      case "media":
        return fetch(guestMediaUrl(request.shareId, request.path), { signal: signal ?? null });
      case "messages": {
        const form = new FormData();
        const { shareId, submissionId, text } = request.body;
        form.append("shareId", shareId);
        if (submissionId) form.append("submissionId", submissionId);
        form.append("text", text);
        for (const file of request.files) form.append("file", file, file.name);
        return fetch(route(request.op, shareId), { method: "POST", body: form });
      }
      case "transcribe":
        return fetch(route(request.op, request.shareId), {
          method: "POST",
          headers: { "content-type": "application/octet-stream" },
          body: request.audio,
          signal: signal ?? null,
        });
      default: {
        const url =
          request.op === "redeem"
            ? `${GUEST_ROUTE_PREFIX}/redeem`
            : route(request.op, request.body.shareId);
        return fetch(url, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify(request.body),
        });
      }
    }
  },
  subscribe(shareId, request, callbacks) {
    const options =
      request.op === "stream"
        ? "compactTurnItems=1&dedupeBodies=1&compactIds=1&textDeltas=1&compactItemBodies=1&pruneOffWindowMessages=1"
        : `item=${encodeURIComponent(request.id)}`;
    const url = `${route(request.op, shareId)}&${options}`;
    const source = new EventSource(url);
    source.addEventListener("message", (event) => callbacks.message(event.data));
    source.addEventListener("error", () => {
      if (source.readyState === EventSource.CLOSED) callbacks.closed();
    });
    return () => source.close();
  },
};

export function installGuestTransport(transport: GuestTransport) {
  guestTransport = transport;
}
