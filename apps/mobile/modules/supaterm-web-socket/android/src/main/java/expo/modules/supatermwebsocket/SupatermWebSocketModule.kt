package expo.modules.supatermwebsocket

import com.facebook.react.modules.websocket.WebSocketModule
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import java.io.IOException
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.TimeUnit
import okhttp3.Dispatcher

private const val HANDSHAKE_TIMEOUT_SECONDS = 20L

class SupatermWebSocketModule : Module() {
  private val dispatcher = Dispatcher()
  private val cancelled = ConcurrentHashMap.newKeySet<Any>()

  override fun definition() = ModuleDefinition {
    Name("SupatermWebSocket")

    OnCreate {
      WebSocketModule.setCustomClientBuilder { builder ->
        builder
          .dispatcher(dispatcher)
          .callTimeout(HANDSHAKE_TIMEOUT_SECONDS, TimeUnit.SECONDS)
          .addInterceptor { chain ->
            val request = chain.request()
            if (request.tag()?.let(cancelled::remove) == true) throw IOException("Canceled")
            chain.proceed(request)
          }
      }
    }

    OnDestroy { dispatcher.cancelAll() }

    Function("cancelConnecting") { socketId: Int ->
      cancelled.add(socketId)
      for (call in dispatcher.queuedCalls() + dispatcher.runningCalls()) {
        if (call.request().tag() != socketId) continue
        call.cancel()
        cancelled.remove(socketId)
      }
    }
  }
}
