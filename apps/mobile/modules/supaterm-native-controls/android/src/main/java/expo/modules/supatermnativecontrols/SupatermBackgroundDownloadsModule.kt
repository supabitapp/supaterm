package expo.modules.supatermnativecontrols

import android.content.Context
import com.supaterm.media.beginBackgroundDownload
import com.supaterm.media.endBackgroundDownload
import expo.modules.kotlin.exception.Exceptions
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition

class SupatermBackgroundDownloadsModule : Module() {
  override fun definition() = ModuleDefinition {
    Name("SupatermBackgroundDownloads")

    val jobs = mutableSetOf<Int>()
    var application: Context? = null

    OnCreate {
      synchronized(jobs) {
        application = appContext.reactContext?.applicationContext
      }
    }

    AsyncFunction("begin") { name: String ->
      synchronized(jobs) {
        val id = beginBackgroundDownload(application ?: throw Exceptions.ReactContextLost(), name)
        if (id != 0) jobs.add(id)
        id
      }
    }

    AsyncFunction("end") { id: Int ->
      synchronized(jobs) {
        if (jobs.remove(id)) application?.let { endBackgroundDownload(it, id) }
      }
    }

    OnDestroy {
      synchronized(jobs) {
        application?.let { context -> jobs.forEach { endBackgroundDownload(context, it) } }
        application = null
        jobs.clear()
      }
    }
  }
}
