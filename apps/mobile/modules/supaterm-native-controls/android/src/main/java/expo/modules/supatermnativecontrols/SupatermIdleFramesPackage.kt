package expo.modules.supatermnativecontrols

import android.app.Application
import android.content.Context
import com.facebook.react.modules.core.ReactChoreographer
import expo.modules.core.interfaces.ApplicationLifecycleListener
import expo.modules.core.interfaces.Package

/** Installs [IdleFrames] before React Native starts. Expo finds this class by its file name. */
class SupatermIdleFramesPackage : Package {
  override fun createApplicationLifecycleListeners(context: Context) = listOf(
    object : ApplicationLifecycleListener {
      override fun onCreate(application: Application) {
        ReactChoreographer.initialize(IdleFrames.shared)
      }
    }
  )
}
