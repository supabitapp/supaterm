package expo.modules.supatermiroh

import java.util.concurrent.Executor

internal fun interface IrohListener {
  fun onEvent(json: String)
}

internal interface IrohLibrary {
  fun start(listener: IrohListener): Long

  fun send(handle: Long, command: String): Boolean

  fun stop(handle: Long)
}

/**
 * Runs at most one transport at a time and tags everything it reports with that run's session,
 * so a listener can tell a new run's events from the tail of the one it replaced.
 *
 * [onExit] reports a session this pipe ended on its own: replaced by a newer one, or suspended.
 */
internal class IrohPipe(
  private val library: IrohLibrary,
  private val teardown: Executor,
  private val onEvent: (session: Int, json: String) -> Unit,
  private val onExit: (session: Int) -> Unit
) {
  private sealed interface State {
    data object Idle : State

    class Running(val session: Int, val handle: Long) : State {
      var downloads = 0
      var suspendWhenIdle = false
    }

    data object Released : State
  }

  private var state: State = State.Idle
  private var sessions = 0

  /**
   * Starts a fresh transport in place of the running one. Returns its session, or 0 when the pipe
   * is suspended or the library cannot start.
   */
  fun start(): Int {
    val previous: State
    val started: State
    synchronized(this) {
      previous = state
      if (previous == State.Released) return 0
      val session = ++sessions
      val handle = library.start { json -> onEvent(session, json) }
      started = if (handle == 0L) State.Idle else State.Running(session, handle)
      state = started
    }
    if (previous is State.Running) end(previous)
    return (started as? State.Running)?.session ?: 0
  }

  fun send(session: Int, command: String): Boolean =
    synchronized(this) {
      val running = state as? State.Running
      running?.session == session && library.send(running.handle, command)
    }

  fun stop(session: Int) {
    val running =
      synchronized(this) {
        (state as? State.Running)?.takeIf { it.session == session }?.also { state = State.Idle }
      } ?: return
    teardown.execute { library.stop(running.handle) }
  }

  fun downloadChanged(session: Int, started: Boolean) {
    val finished = synchronized(this) {
      val running = state as? State.Running ?: return
      if (running.session != session) return
      running.downloads += if (started) 1 else -1
      if (!running.suspendWhenIdle || running.downloads != 0) return
      state = State.Released
      running
    }
    end(finished)
  }

  fun suspend(afterDownloads: Boolean = false) {
    val previous = synchronized(this) {
      val running = state as? State.Running
      if (afterDownloads && running != null && running.downloads > 0) {
        running.suspendWhenIdle = true
        return
      }
      state.also { state = State.Released }
    }
    if (previous is State.Running) end(previous)
  }

  fun resume() {
    synchronized(this) {
      (state as? State.Running)?.suspendWhenIdle = false
      if (state == State.Released) state = State.Idle
    }
    networkChanged()
  }

  fun networkChanged() {
    synchronized(this) {
      (state as? State.Running)?.let { library.send(it.handle, NETWORK_CHANGE) }
    }
  }

  private fun end(running: State.Running) {
    onExit(running.session)
    teardown.execute { library.stop(running.handle) }
  }

  private companion object {
    const val NETWORK_CHANGE = """{"type":"network.change"}"""
  }
}
