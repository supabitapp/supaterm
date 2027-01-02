import * as Layer from "effect/Layer";
import * as Socket from "effect/socket/Socket";
import { requireOptionalNativeModule } from "expo";

import { holdSocketForLaunch } from "../lib/launchPaintGate";
import { layerFromModule, type NativeModule } from "./nativeWebSocketClient";

/** Android builds before the full module: it only cancels a socket of React Native's that is still connecting. */
interface LegacyAndroidModule {
  readonly connect?: undefined;
  cancelConnecting(socketId: number): void;
}

type ReactNativeWebSocket = Socket.WebSocketLike & {
  readonly _socketId: number;
  dispatchEvent(event: { readonly type: string }): boolean;
};

function layerFromLegacyAndroidModule(native: LegacyAndroidModule) {
  return Layer.succeed(Socket.WebSocketConstructor, (url, options) => {
    if (options !== undefined && typeof options !== "string" && !Array.isArray(options)) {
      throw new TypeError("WebSocket client options are not supported by the native WebSocket");
    }
    const socket = new globalThis.WebSocket(url, options) as unknown as ReactNativeWebSocket;
    const close = socket.close.bind(socket);
    // React Native ignores a close before the socket opens, and still opens it.
    socket.close = (code, reason) => {
      if (socket.readyState === 0) native.cancelConnecting(socket._socketId);
      close(code, reason);
    };
    holdSocketForLaunch(socket);
    return socket;
  });
}

const native = requireOptionalNativeModule<NativeModule | LegacyAndroidModule>("SupatermWebSocket");

// A dev client built before this module shipped still has React Native's own socket.
export const layer: Layer.Layer<Socket.WebSocketConstructor> =
  native === null
    ? Socket.layerWebSocketConstructorGlobal
    : native.connect === undefined
      ? layerFromLegacyAndroidModule(native)
      : layerFromModule(native);
