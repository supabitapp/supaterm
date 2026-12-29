import { DEFAULT_IROH_LOOKUP_URL, IrohJoinFailure } from "@supaterm/contracts/relay";
import * as Schema from "effect/Schema";
import {
  IROH_HELPER_PROTOCOL_VERSION,
  type IrohCommand,
  type IrohEvent,
  type IrohOfferOutcome,
  type IrohVia,
} from "./protocol.ts";

export interface IrohHelperTransport {
  readonly send: (command: IrohCommand) => void;
  readonly close: () => void;
}

export type IrohHelperConnect = (handlers: {
  readonly onEvent: (event: IrohEvent) => void;
  readonly onExit: () => void;
}) => IrohHelperTransport;

export class IrohHelperError extends Schema.TaggedError<IrohHelperError>()("IrohHelperError", {
  detail: Schema.String,
}) {
  override get message(): string {
    return this.detail;
  }
}

export class IrohJoinError extends Schema.TaggedError<IrohJoinError>()("IrohJoinError", {
  reason: IrohJoinFailure,
}) {
  override get message(): string {
    return `Pairing words failed: ${this.reason}`;
  }
}

const isJoinError = Schema.is(IrohJoinError);

/** Why joining with pairing words failed. Anything the helper did not name is this app failing to run it. */
export const irohJoinFailureOf = (cause: unknown): IrohJoinFailure | "unavailable" =>
  isJoinError(cause) ? cause.reason : "unavailable";

export interface IrohDialTarget {
  readonly endpointId: string;
  readonly relayUrls: ReadonlyArray<string>;
  readonly directAddrs?: ReadonlyArray<string>;
  readonly byId?: boolean;
  readonly homeRelayUrl?: string;
  readonly port?: number;
}

type DialListener = (via?: IrohVia, peerIp?: string, recordUpdated?: true) => void;

export interface IrohDial {
  readonly origin: string;
  readonly close: () => void;
}

export interface IrohHostHandlers {
  readonly onRelay?: (state: "connecting" | "connected", url: string) => void;
  readonly onPath?: (id: number, via: IrohVia | null) => void;
  readonly onAddrs?: (direct: ReadonlyArray<string>) => void;
  readonly onDuplicate?: () => void;
}

export interface IrohOffer {
  readonly words: string;
  readonly outcome: Promise<IrohOfferOutcome>;
  readonly cancel: () => void;
}

export interface IrohJoin {
  readonly payload: Promise<string>;
  readonly cancel: () => void;
}

interface Pending<T> {
  readonly resolve: (value: T) => void;
  readonly reject: (error: Error) => void;
}

const deferred = <T>() => {
  let resolve!: (value: T) => void;
  let reject!: (error: Error) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
};

/**
 * Speaks the helper's command and event protocol and pairs each answer with
 * the call that asked for it. Once the helper exits, every open call fails and
 * the client stays dead: the owner makes a new one.
 */
export function createIrohHelperClient(connect: IrohHelperConnect, newId: () => string) {
  let exited = false;
  let started: Promise<string> | undefined;
  let startPending: Pending<string> | undefined;
  let hostPending: Pending<string> | undefined;
  let hostHandlers: IrohHostHandlers = {};
  let sharePending: Pending<string> | undefined;
  let share:
    | {
        endpointId?: string;
        readonly onRelay: (endpointId: string, state: "connecting" | "connected") => void;
      }
    | undefined;
  const dials = new Map<string, Pending<IrohDial> & { readonly onVia: DialListener }>();
  const openDials = new Map<string, DialListener>();
  const offers = new Map<
    string,
    {
      readonly words: Pending<IrohOffer>;
      readonly outcome: ReturnType<typeof deferred<IrohOfferOutcome>>;
    }
  >();
  const joins = new Map<string, Pending<string>>();
  const exit = deferred<void>();

  const fail = (error: Error) => {
    startPending?.reject(error);
    hostPending?.reject(error);
    sharePending?.reject(error);
    startPending = hostPending = sharePending = share = undefined;
    for (const dial of dials.values()) dial.reject(error);
    for (const report of openDials.values()) report(undefined);
    for (const offer of offers.values()) {
      offer.words.reject(error);
      offer.outcome.resolve("cancelled");
    }
    for (const join of joins.values()) join.reject(error);
    dials.clear();
    openDials.clear();
    offers.clear();
    joins.clear();
  };

  const onEvent = (event: IrohEvent) => {
    switch (event.type) {
      case "hello":
        if (event.protocol !== IROH_HELPER_PROTOCOL_VERSION) {
          fail(new IrohHelperError({ detail: `Unsupported helper protocol ${event.protocol}` }));
          transport.close();
        }
        return;
      case "ready":
        startPending?.resolve(event.endpointId);
        startPending = undefined;
        return;
      case "host.ready":
        hostPending?.resolve(event.endpointId);
        hostPending = undefined;
        return;
      case "host.relay":
        return hostHandlers.onRelay?.(event.state, event.url);
      case "host.path":
        return hostHandlers.onPath?.(event.id, event.via);
      case "host.addrs":
        return hostHandlers.onAddrs?.(event.direct);
      case "host.duplicate":
        return hostHandlers.onDuplicate?.();
      case "host.stopped":
        return;
      case "share.ready":
        if (share !== undefined) share.endpointId = event.endpointId;
        sharePending?.resolve(event.endpointId);
        sharePending = undefined;
        return;
      case "share.relay":
        if (share?.endpointId !== undefined) share.onRelay(share.endpointId, event.state);
        return;
      case "dial.ready": {
        const dial = dials.get(event.id);
        if (!dial) return;
        dials.delete(event.id);
        openDials.set(event.id, dial.onVia);
        dial.resolve({
          origin: event.origin,
          close: () => {
            if (!openDials.delete(event.id) || exited) return;
            transport.send({ type: "dial.close", id: event.id });
          },
        });
        return;
      }
      case "dial.updated":
        return openDials.get(event.id)?.(undefined, undefined, true);
      case "dial.path":
        return openDials.get(event.id)?.(event.via ?? undefined, event.peerIp);
      case "dial.closed":
        openDials.delete(event.id);
        return;
      case "pair.words": {
        const offer = offers.get(event.id);
        offer?.words.resolve({
          words: event.words,
          outcome: offer.outcome.promise,
          cancel: () => {
            if (!exited && offers.has(event.id))
              transport.send({ type: "pair.cancel", id: event.id });
          },
        });
        return;
      }
      case "pair.done": {
        const offer = offers.get(event.id);
        offers.delete(event.id);
        offer?.outcome.resolve(event.outcome);
        return;
      }
      case "pair.joined": {
        const join = joins.get(event.id);
        joins.delete(event.id);
        join?.resolve(event.payload);
        return;
      }
      case "pair.failed": {
        const join = joins.get(event.id);
        joins.delete(event.id);
        join?.reject(new IrohJoinError({ reason: event.reason }));
        return;
      }
      case "error": {
        const error = new IrohHelperError({ detail: `${event.command}: ${event.message}` });
        if (event.command === "start") {
          startPending?.reject(error);
          startPending = undefined;
          started = undefined;
        } else if (event.command === "host.start") {
          hostPending?.reject(error);
          hostPending = undefined;
        } else if (event.command === "share.start") {
          sharePending?.reject(error);
          sharePending = undefined;
        } else if (event.id !== undefined) {
          const dial = dials.get(event.id);
          dials.delete(event.id);
          dial?.reject(error);
          const offer = offers.get(event.id);
          offers.delete(event.id);
          offer?.words.reject(error);
          const join = joins.get(event.id);
          joins.delete(event.id);
          join?.reject(error);
        }
        return;
      }
    }
  };

  const transport = connect({
    onEvent,
    onExit: () => {
      if (exited) return;
      exited = true;
      fail(new IrohHelperError({ detail: "The transport helper exited" }));
      exit.resolve();
    },
  });

  const send = (command: IrohCommand) => {
    if (exited) throw new IrohHelperError({ detail: "The transport helper exited" });
    transport.send(command);
  };

  const call = <T>(register: (pending: Pending<T>) => void, command: IrohCommand): Promise<T> =>
    new Promise<T>((resolve, reject) => {
      register({ resolve, reject });
      send(command);
    });

  return {
    exited: exit.promise,
    /** Starts the dialing endpoint. Safe to call again; the first relays win. */
    start: (relayUrls: ReadonlyArray<string>): Promise<string> =>
      (started ??= call<string>(
        (pending) => {
          startPending = pending;
        },
        { type: "start", relayUrls, lookupUrl: DEFAULT_IROH_LOOKUP_URL },
      )),
    dial: (
      target: IrohDialTarget,
      onVia: DialListener = () => {},
    ): Promise<IrohDial & { readonly retarget: (target: IrohDialTarget) => void }> => {
      const id = newId();
      const open = (next: IrohDialTarget): IrohCommand => ({
        type: "dial.open",
        id,
        endpointId: next.endpointId,
        relayUrls: next.relayUrls,
        ...(next.directAddrs?.length ? { directAddrs: next.directAddrs } : {}),
        ...(next.byId ? { byId: true } : {}),
        ...(next.homeRelayUrl === undefined ? {} : { homeRelayUrl: next.homeRelayUrl }),
        ...(next.port === undefined ? {} : { port: next.port }),
      });
      return call<IrohDial>((pending) => dials.set(id, { ...pending, onVia }), open(target)).then(
        (dial) => ({
          ...dial,
          /** Changes where the next dial goes. The origin and a connection in use stay. */
          retarget: (next) => {
            if (!exited && openDials.has(id)) transport.send(open(next));
          },
        }),
      );
    },
    startHost: (
      config: {
        readonly secretKey: string;
        readonly relayUrls: ReadonlyArray<string>;
        readonly ingress: { readonly address: string; readonly secret: string };
        readonly bindPort?: number;
        readonly lookupUrl?: string;
      },
      handlers: IrohHostHandlers,
    ): Promise<string> => {
      hostHandlers = handlers;
      return call<string>(
        (pending) => {
          hostPending = pending;
        },
        { type: "host.start", ...config },
      );
    },
    stopHost: () => {
      hostHandlers = {};
      if (!exited) transport.send({ type: "host.stop" });
    },
    /** Runs the endpoint guest links name, beside the host. One at a time: a new one replaces it. */
    startShare: (
      config: Omit<Extract<IrohCommand, { readonly type: "share.start" }>, "type">,
      onRelay: (endpointId: string, state: "connecting" | "connected") => void,
    ): Promise<string> => {
      share = { onRelay };
      return call<string>(
        (pending) => {
          sharePending = pending;
        },
        { type: "share.start", ...config },
      );
    },
    stopShare: () => {
      share = undefined;
      if (!exited) transport.send({ type: "share.stop" });
    },
    offer: (input: {
      readonly payload: string;
      readonly lookupUrl: string;
      readonly ttlMs?: number;
    }): Promise<IrohOffer> => {
      const id = newId();
      return call<IrohOffer>((words) => offers.set(id, { words, outcome: deferred() }), {
        type: "pair.offer",
        id,
        ...input,
      });
    },
    join: (input: { readonly words: string; readonly lookupUrl: string }): IrohJoin => {
      const id = newId();
      return {
        payload: call<string>((pending) => joins.set(id, pending), {
          type: "pair.join",
          id,
          ...input,
        }),
        cancel: () => {
          if (!exited && joins.has(id)) transport.send({ type: "pair.cancel", id });
        },
      };
    },
    networkChanged: () => {
      if (!exited) transport.send({ type: "network.change" });
    },
    stop: () => {
      if (exited) return;
      try {
        transport.send({ type: "stop" });
      } finally {
        transport.close();
      }
    },
  };
}

export type IrohHelperClient = ReturnType<typeof createIrohHelperClient>;
