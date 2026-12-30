import {
  createIrohHelperClient,
  type IrohHelperClient,
  type IrohHelperConnect,
} from "@supaterm/shared/iroh/helperClient";
import { IrohEvent } from "@supaterm/shared/iroh/protocol";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { requireOptionalNativeModule } from "expo";
import { logDiagnostic } from "./diagnosticLog";

interface IrohNativeEvents {
  readonly onNetworkChange: (event: {
    readonly session: number;
    readonly source: "path" | "foreground";
    readonly sentAtMs: number;
  }) => void;
  readonly onEvent: (event: { readonly session: number; readonly json: string }) => void;
  /** The native side ended the session: the app stayed in the background, or a newer session replaced it. */
  readonly onExit: (event: { readonly session: number }) => void;
}

export interface IrohNativeModule {
  readonly reportsNetworkChanges?: boolean;
  addListener<Name extends keyof IrohNativeEvents>(
    event: Name,
    listener: IrohNativeEvents[Name],
  ): { remove(): void };
  /** Starts a fresh transport and returns its session, or 0 when one cannot start right now. */
  start(): number;
  send(session: number, command: string): boolean;
  stop(session: number): void;
  downloadChanged?(session: number, started: boolean): void;
}

let activeSession:
  | { id: number; native: IrohNativeModule; doorways: ReadonlyMap<string, string> | undefined }
  | undefined;
export const currentIrohSession = () => activeSession?.id;

export function beginIrohDownload(url: string) {
  const active = activeSession;
  if (!active?.doorways) return;
  for (const origin of active.doorways.values()) {
    if (!url.startsWith(`${origin}/`)) continue;
    active.native.downloadChanged?.(active.id, true);
    return () => active.native.downloadChanged?.(active.id, false);
  }
}

const decodeEvent = Schema.decodeUnknownOption(Schema.fromJsonString(IrohEvent));

/** Runs one native transport session as the helper the shared client speaks to. */
const connectIrohNative =
  (native: IrohNativeModule): IrohHelperConnect =>
  ({ onEvent, onExit }) => {
    let session = 0;
    let open = true;
    const doorways = native.downloadChanged && new Map<string, string>();
    const exit = () => {
      if (!open) return;
      open = false;
      if (session === activeSession?.id) activeSession = undefined;
      for (const subscription of subscriptions) subscription.remove();
      onExit();
    };
    const subscriptions = [
      native.addListener("onEvent", (event) => {
        // An event this build does not know is one a newer library added.
        if (event.session !== session) return;
        const message = decodeEvent(event.json);
        if (Option.isNone(message)) return;
        const data = message.value;
        if (data.type === "dial.ready") doorways?.set(data.id, data.origin);
        if (data.type === "dial.closed") doorways?.delete(data.id);
        onEvent(data);
      }),
      native.addListener("onExit", (event) => {
        if (event.session !== session) return;
        logDiagnostic("iroh.exited", { transport: session });
        exit();
      }),
    ];
    if (native.reportsNetworkChanges) {
      subscriptions.push(
        native.addListener("onNetworkChange", (event) => {
          if (event.session !== session) return;
          logDiagnostic("iroh.networkChange", {
            transport: session,
            source: event.source,
            dispatchMs: Math.max(0, Math.round(Date.now() - event.sentAtMs)),
          });
        }),
      );
    }
    session = native.start();
    if (session === 0) exit();
    else {
      activeSession = { id: session, native, doorways };
      logDiagnostic("iroh.started", { transport: session });
    }
    return {
      send: (command) => {
        if (open) native.send(session, JSON.stringify(command));
      },
      close: () => {
        if (!open) return;
        native.stop(session);
        exit();
      },
    };
  };

/**
 * Hands out one client for the whole app and makes the next one only after that one exits, since
 * every native start replaces the transport the previous client was using.
 */
export function sharedIrohClient(native: IrohNativeModule): () => IrohHelperClient {
  const connect = connectIrohNative(native);
  let live: IrohHelperClient | undefined;
  let ids = 0;
  return () => {
    if (live !== undefined) return live;
    let exited = false;
    const client = createIrohHelperClient(
      ({ onEvent, onExit }) =>
        connect({
          onEvent,
          onExit: () => {
            exited = true;
            live = undefined;
            onExit();
          },
        }),
      () => String(++ids),
    );
    if (!exited) live = client;
    return client;
  };
}

const native = requireOptionalNativeModule<IrohNativeModule>("SupatermIroh");

/** Undefined on a binary built before the module existed. */
export const irohClient = native === null ? undefined : sharedIrohClient(native);
