package expo.modules.supatermpush

import android.app.NotificationManager
import android.content.Context
import android.content.Intent
import android.os.Build
import android.provider.Settings
import android.security.keystore.KeyProperties
import android.security.keystore.KeyProtection
import android.util.Base64
import com.google.firebase.FirebaseApp
import com.google.firebase.messaging.FirebaseMessaging
import expo.modules.kotlin.Promise
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import java.lang.ref.WeakReference
import java.security.KeyStore
import java.util.concurrent.ConcurrentHashMap
import javax.crypto.spec.SecretKeySpec

internal fun Context.pushPrefs() = getSharedPreferences("supaterm.push.v1", Context.MODE_PRIVATE)
internal fun keyStore() = KeyStore.getInstance("AndroidKeyStore").apply { load(null) }
internal const val ENCODING = Base64.URL_SAFE or Base64.NO_PADDING or Base64.NO_WRAP

class SupatermPushModule : Module() {
  companion object {
    internal val visibleThreads = ConcurrentHashMap<Pair<String, String>, Int>()

    @Volatile internal var foreground = false
    internal var current = WeakReference<SupatermPushModule>(null)
  }

  override fun definition() = ModuleDefinition {
    Name("SupatermPush")
    Events("onChallenge", "onToken")
    OnCreate { current = WeakReference(this@SupatermPushModule) }

    OnActivityEntersForeground { foreground = true }
    OnActivityEntersBackground { foreground = false }
    OnDestroy { visibleThreads.clear() }
    Function("setThreadVisible") { environment: String, thread: String, visible: Boolean ->
      val views = visibleThreads.compute(environment to thread) { _, old ->
        val count = (old ?: 0) + if (visible) 1 else -1
        count.takeIf { it > 0 }
      }
      if (visible && views == 1) {
        val manager = appContext.reactContext?.getSystemService(NotificationManager::class.java)
        manager?.cancel(threadAlertTag(environment, thread), 0)
      }
      Unit
    }
    AsyncFunction("notificationsAllowed") {
      requireNotNull(
        appContext.reactContext
      ).getSystemService(NotificationManager::class.java).areNotificationsEnabled()
    }
    AsyncFunction("openLiveUpdateSettings") {
      val context = requireNotNull(appContext.reactContext)
      check(Build.VERSION.SDK_INT >= 36)
      context.startActivity(
        Intent(Settings.ACTION_APP_NOTIFICATION_PROMOTION_SETTINGS)
          .putExtra(Settings.EXTRA_APP_PACKAGE, context.packageName)
          .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
      )
    }
    AsyncFunction("activitiesAllowed") {
      val manager = requireNotNull(
        appContext.reactContext
      ).getSystemService(NotificationManager::class.java)
      Build.VERSION.SDK_INT >= 26 &&
        manager.getNotificationChannel("thread-activity")?.importance !=
        NotificationManager.IMPORTANCE_NONE
    }
    Function("isConfigured") {
      FirebaseApp.getApps(requireNotNull(appContext.reactContext)).any {
        it.name == FirebaseApp.DEFAULT_APP_NAME
      }
    }

    AsyncFunction("token") { promise: Promise ->
      FirebaseMessaging.getInstance().token.addOnCompleteListener { task ->
        if (task.isSuccessful) {
          promise.resolve(task.result)
        } else {
          promise.reject("ERR_PUSH", "Registration failed", null)
        }
      }
    }

    AsyncFunction("saveKey") { id: String, encoded: String, metadata: String ->
      val key = SecretKeySpec(Base64.decode(encoded, ENCODING), "AES")
      val protection = KeyProtection.Builder(KeyProperties.PURPOSE_DECRYPT)
        .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
        .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE).build()
      keyStore().setEntry("push.$id", KeyStore.SecretKeyEntry(key), protection)
      check(
        requireNotNull(appContext.reactContext).pushPrefs().edit().putString(id, metadata).commit()
      )
    }

    AsyncFunction("setActivity") { id: String, channel: String? ->
      requireNotNull(appContext.reactContext).setActivityChannel(id, channel)
    }
    AsyncFunction("forgetKey") { id: String ->
      requireNotNull(appContext.reactContext).setActivityChannel(id, null)
      keyStore().deleteEntry("push.$id")
      check(requireNotNull(appContext.reactContext).pushPrefs().edit().remove(id).commit())
    }
  }
}
