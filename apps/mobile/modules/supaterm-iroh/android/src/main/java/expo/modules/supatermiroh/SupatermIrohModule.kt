package expo.modules.supatermiroh

import android.net.ConnectivityManager
import android.net.LinkProperties
import android.net.Network
import android.os.Handler
import android.os.Looper
import android.os.SystemClock
import expo.modules.kotlin.exception.Exceptions
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import java.util.concurrent.Executors

class SupatermIrohModule : Module() {
  private val teardown = Executors.newSingleThreadExecutor()
  private val main = Handler(Looper.getMainLooper())
  private var pipe: IrohPipe? = null
  private var connectivity: ConnectivityManager? = null
  private var backgroundDeadline: Long? = null
  private val release = Runnable { pipe?.suspend(afterDownloads = true) }

  // Native code cannot watch the network on Android, so the transport hears of every change here.
  private val networkCallback =
    object : ConnectivityManager.NetworkCallback() {
      override fun onAvailable(network: Network) {
        pipe?.networkChanged()
      }

      override fun onLost(network: Network) {
        pipe?.networkChanged()
      }

      override fun onLinkPropertiesChanged(network: Network, linkProperties: LinkProperties) {
        pipe?.networkChanged()
      }
    }

  override fun definition() = ModuleDefinition {
    Name("SupatermIroh")
    Events("onEvent", "onExit")
    OnCreate {
      val context =
        appContext.reactContext?.applicationContext ?: throw Exceptions.ReactContextLost()
      pipe =
        IrohPipe(
          NativeIrohLibrary(context),
          teardown,
          onEvent = { session, json ->
            sendEvent("onEvent", mapOf("session" to session, "json" to json))
          },
          onExit = { session -> sendEvent("onExit", mapOf("session" to session)) },
        )
      connectivity =
        context.getSystemService(ConnectivityManager::class.java)?.also {
          it.registerDefaultNetworkCallback(networkCallback)
        }
    }
    Function("start") { pipe?.start() ?: 0 }
    Function("send") { session: Int, command: String -> pipe?.send(session, command) ?: false }
    Function("stop") { session: Int -> pipe?.stop(session) }
    Function("downloadChanged") { session: Int, started: Boolean ->
      pipe?.downloadChanged(session, started)
    }
    OnActivityEntersBackground {
      main.removeCallbacks(release)
      backgroundDeadline = SystemClock.elapsedRealtime() + BACKGROUND_GRACE_MILLIS
      main.postDelayed(release, BACKGROUND_GRACE_MILLIS)
    }
    OnActivityEntersForeground {
      main.removeCallbacks(release)
      // The timer does not advance while the device sleeps, so the deadline is checked again here.
      val expired = backgroundDeadline?.let { SystemClock.elapsedRealtime() >= it } ?: false
      backgroundDeadline = null
      if (expired) pipe?.suspend(afterDownloads = true)
      pipe?.resume()
    }
    OnDestroy {
      main.removeCallbacks(release)
      connectivity?.unregisterNetworkCallback(networkCallback)
      connectivity = null
      pipe?.suspend()
      teardown.shutdown()
    }
  }

  private companion object {
    const val BACKGROUND_GRACE_MILLIS = 5 * 60_000L
  }
}
