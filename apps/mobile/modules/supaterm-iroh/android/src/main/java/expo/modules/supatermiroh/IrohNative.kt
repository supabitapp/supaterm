package expo.modules.supatermiroh

import android.content.Context

internal object IrohNative {
  @JvmStatic external fun start(context: Any, listener: Any): Long

  @JvmStatic external fun send(handle: Long, command: String): Boolean

  @JvmStatic external fun stop(handle: Long)
}

internal class NativeIrohLibrary(private val context: Context) : IrohLibrary {
  private val loaded by lazy { runCatching { System.loadLibrary("supaterm_iroh") }.isSuccess }

  override fun start(listener: IrohListener): Long =
    if (loaded) IrohNative.start(context, listener) else 0

  override fun send(handle: Long, command: String): Boolean = IrohNative.send(handle, command)

  override fun stop(handle: Long) = IrohNative.stop(handle)
}
