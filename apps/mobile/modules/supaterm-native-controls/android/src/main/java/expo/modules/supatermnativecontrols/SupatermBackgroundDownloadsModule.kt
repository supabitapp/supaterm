package expo.modules.supatermnativecontrols

import com.supaterm.media.beginBackgroundDownload
import com.supaterm.media.endBackgroundDownload
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition

class SupatermBackgroundDownloadsModule : Module() {
  override fun definition() = ModuleDefinition {
    Name("SupatermBackgroundDownloads")

    AsyncFunction("begin") { name: String ->
      beginBackgroundDownload(appContext.reactContext ?: error("The app is not active."), name)
    }

    AsyncFunction("end") { id: Int ->
      appContext.reactContext?.let { endBackgroundDownload(it, id) }
      Unit
    }
  }
}
