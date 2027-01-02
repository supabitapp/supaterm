package expo.modules.supatermwebsocket

import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition

/**
 * A WebSocket client with the interface of the iOS module. React Native's own reads the cookies of
 * every address it dials, which loads WebView first, and cannot cancel a socket that is connecting.
 */
class SupatermWebSocketModule : Module() {
  private val sockets = Sockets { event, body -> sendEvent(event, body) }

  override fun definition() = ModuleDefinition {
    Name("SupatermWebSocket")
    Events("open", "message", "close", "error")

    OnDestroy { sockets.destroy() }

    Function("connect") { url: String, protocols: List<String> -> sockets.connect(url, protocols) }

    Function("sendText") { id: Int, text: String -> sockets.send(id, text) }

    Function("sendBinary") { id: Int, bytes: ByteArray -> sockets.send(id, bytes) }

    Function("close") { id: Int, code: Int, reason: String -> sockets.close(id, code, reason) }
  }
}
