package expo.modules.supatermnativecontrols

import com.google.android.play.core.appupdate.AppUpdateManagerFactory
import com.google.android.play.core.install.model.UpdateAvailability
import expo.modules.kotlin.Promise
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition

class SupatermStoreUpdateModule : Module() {
  override fun definition() = ModuleDefinition {
    Name("SupatermStoreUpdate")

    // The newer version code Google Play offers, or null. Rejects when Play did not install the app.
    AsyncFunction("readVersionCode") { promise: Promise ->
      val context = appContext.reactContext ?: error("The app is not active.")
      AppUpdateManagerFactory.create(context).appUpdateInfo
        .addOnSuccessListener { info ->
          val available = info.updateAvailability() == UpdateAvailability.UPDATE_AVAILABLE
          promise.resolve(if (available) info.availableVersionCode() else null)
        }
        .addOnFailureListener { error ->
          promise.reject("ERR_STORE_UPDATE", error.message, error)
        }
    }
  }
}
