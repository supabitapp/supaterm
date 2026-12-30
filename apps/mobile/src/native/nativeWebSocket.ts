import * as Layer from "effect/Layer";
import * as Socket from "effect/socket/Socket";
import { requireOptionalNativeModule } from "expo";

const native = requireOptionalNativeModule<{ cancelConnecting(socketId: number): void }>(
  "SupatermWebSocket",
);

type ReactNativeWebSocket = WebSocket & { readonly _socketId: number };

function layerFromModule(module: NonNullable<typeof native>) {
  return Layer.succeed(Socket.WebSocketConstructor, (url, options) => {
    if (options !== undefined && typeof options !== "string" && !Array.isArray(options)) {
      throw new TypeError("WebSocket client options are not supported by the native WebSocket");
    }
    const socket = new globalThis.WebSocket(url, options) as ReactNativeWebSocket;
    const close = socket.close.bind(socket);
    socket.close = (code, reason) => {
      if (socket.readyState === 0) module.cancelConnecting(socket._socketId);
      close(code, reason);
    };
    return socket;
  });
}

export const layer: Layer.Layer<Socket.WebSocketConstructor> =
  native === null ? Socket.layerWebSocketConstructorGlobal : layerFromModule(native);
