import {
  DEFAULT_IROH_LOOKUP_URL,
  DEFAULT_IROH_RELAY_URLS,
  type GuestLink,
  guestLinkShareId,
} from "@supaterm/contracts";

/** How the page reaches the host. Everything it shows comes through `request`. */
export interface GuestConnection {
  readonly shareId: string;
  /** Like `fetch` for a guest route. Rejects when the host gave no answer. */
  readonly request: (path: string, init?: RequestInit) => Promise<Response>;
}

/** What `native/iroh-guest` exports, built into the share site as `/tunnel`. */
interface GuestTunnelModule {
  readonly default: () => Promise<unknown>;
  readonly connect: (
    endpointId: string,
    relayUrls: ReadonlyArray<string>,
    lookupUrl: string | undefined,
  ) => Promise<GuestTunnel>;
}
interface GuestTunnel {
  readonly request: (
    method: string,
    path: string,
    headers: ReadonlyArray<string>,
    body: Uint8Array,
  ) => Promise<GuestTunnelResponse>;
  readonly closed: () => Promise<void>;
  readonly close: () => Promise<void>;
}
interface GuestTunnelResponse {
  readonly status: number;
  readonly contentType: string | undefined;
  readonly read: () => Promise<Uint8Array<ArrayBuffer> | undefined>;
  readonly free: () => void;
}

const TUNNEL_MODULE = "/tunnel/supaterm_iroh_guest.js";
// An offline host answers nothing, so an attempt only ever ends by giving up on it.
const CONNECT_TIMEOUT_MS = 15_000;

let tunnelModule: Promise<GuestTunnelModule> | null = null;
function loadTunnelModule(): Promise<GuestTunnelModule> {
  tunnelModule ??= import(/* @vite-ignore */ new URL(TUNNEL_MODULE, location.origin).href).then(
    async (module: GuestTunnelModule) => {
      await module.default();
      return module;
    },
  );
  tunnelModule.catch(() => {
    tunnelModule = null;
  });
  return tunnelModule;
}

async function dial(relay: NonNullable<GuestLink["relay"]>): Promise<GuestTunnel> {
  const { connect } = await loadTunnelModule();
  const attempt =
    relay.relayUrls.length === 0
      ? connect(relay.endpointId, DEFAULT_IROH_RELAY_URLS, DEFAULT_IROH_LOOKUP_URL)
      : connect(relay.endpointId, relay.relayUrls, undefined);
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      reject(new Error("The host did not answer."));
      attempt.then(
        (late) => late.close(),
        () => {},
      );
    }, CONNECT_TIMEOUT_MS);
  });
  return Promise.race([attempt, timeout]).finally(() => clearTimeout(timer));
}

/** The body as it arrives. Freeing the response while a read is pending would crash the module. */
function bodyOf(response: GuestTunnelResponse): ReadableStream<Uint8Array<ArrayBuffer>> {
  let reading = false;
  let cancelled = false;
  return new ReadableStream({
    pull: async (controller) => {
      reading = true;
      const chunk = await response.read();
      reading = false;
      if (chunk === undefined || cancelled) {
        response.free();
        if (!cancelled) controller.close();
      } else {
        controller.enqueue(chunk);
      }
    },
    cancel: () => {
      cancelled = true;
      if (!reading) response.free();
    },
  });
}

function relayConnection(relay: NonNullable<GuestLink["relay"]>) {
  let current: Promise<GuestTunnel> | null = null;
  const tunnel = (): Promise<GuestTunnel> => {
    if (current !== null) return current;
    const opening = dial(relay);
    current = opening;
    const drop = () => {
      if (current === opening) current = null;
    };
    opening.then((open) => open.closed().then(drop), drop);
    return opening;
  };
  return async (request: Request): Promise<Response> => {
    const [open, body] = await Promise.all([tunnel(), request.arrayBuffer()]);
    request.signal.throwIfAborted();
    const { pathname, search } = new URL(request.url);
    const response = await open.request(
      request.method,
      `${pathname}${search}`,
      [...request.headers].flat(),
      new Uint8Array(body),
    );
    const init = {
      status: response.status,
      headers: response.contentType === undefined ? {} : { "content-type": response.contentType },
    };
    if (response.status === 204) {
      response.free();
      return new Response(null, init);
    }
    return new Response(bodyOf(response), init);
  };
}

export function openGuestConnection(link: GuestLink): GuestConnection {
  const send =
    link.relay === undefined ? (request: Request) => fetch(request) : relayConnection(link.relay);
  return {
    shareId: guestLinkShareId(link.token) ?? "",
    request: (path, init) => {
      const request = new Request(new URL(path, location.origin), init);
      request.headers.set("authorization", `Bearer ${link.token}`);
      return send(request);
    },
  };
}

/** Calls `onData` with each server-sent event's data until the body ends. */
async function readEvents(
  response: Response,
  signal: AbortSignal,
  onData: (data: string) => void,
): Promise<void> {
  if (response.body === null) return;
  const reader = response.body.pipeThrough(new TextDecoderStream()).getReader();
  signal.addEventListener("abort", () => void reader.cancel().catch(() => {}), { once: true });
  let buffered = "";
  while (true) {
    const { done, value } = await reader.read();
    if (done) return;
    buffered += value;
    let end = buffered.indexOf("\n\n");
    while (end !== -1) {
      const event = buffered.slice(0, end);
      buffered = buffered.slice(end + 2);
      if (event.startsWith("data: ")) onData(event.slice("data: ".length));
      end = buffered.indexOf("\n\n");
    }
  }
}

const RETRY_MS = 1_000;
const MAX_RETRY_MS = 10_000;

export type GuestFollowStatus =
  | "open"
  /** No answer, or the stream broke off. Another attempt follows. */
  | "lost"
  /** The host refused: the link ended or the item is gone. Nothing follows. */
  | "refused";

/** Follows an event stream, reconnecting until it is refused. Returns the stop. */
export function followGuestEvents(
  connection: GuestConnection,
  path: string,
  on: {
    readonly data: (data: string) => void;
    readonly status: (status: GuestFollowStatus) => void;
  },
): () => void {
  const abort = new AbortController();
  const { signal } = abort;
  const attempt = async (failures: number): Promise<void> => {
    let failed = failures + 1;
    try {
      const response = await connection.request(path, { signal });
      if (response.status >= 400 && response.status < 500) {
        if (!signal.aborted) on.status("refused");
        return;
      }
      if (response.ok) {
        on.status("open");
        failed = 0;
        await readEvents(response, signal, (data) => {
          if (!signal.aborted) on.data(data);
        });
      }
    } catch {}
    if (signal.aborted) return;
    on.status("lost");
    const timer = setTimeout(
      () => void attempt(failed),
      Math.min(MAX_RETRY_MS, RETRY_MS * 2 ** Math.max(0, failed - 1)),
    );
    signal.addEventListener("abort", () => clearTimeout(timer), { once: true });
  };
  void attempt(0);
  return () => abort.abort();
}
