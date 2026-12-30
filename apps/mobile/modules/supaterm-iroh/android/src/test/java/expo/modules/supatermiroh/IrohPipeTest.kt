package expo.modules.supatermiroh

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

private const val NETWORK_CHANGE = """{"type":"network.change"}"""

private class FakeLibrary : IrohLibrary {
  val listeners = LinkedHashMap<Long, IrohListener>()
  val sent = mutableListOf<Pair<Long, String>>()
  val stopped = mutableListOf<Long>()
  var refuses = false

  override fun start(listener: IrohListener): Long {
    if (refuses) return 0
    val handle = 100L + listeners.size
    listeners[handle] = listener
    return handle
  }

  override fun send(handle: Long, command: String): Boolean {
    sent += handle to command
    return true
  }

  override fun stop(handle: Long) {
    stopped += handle
  }
}

class IrohPipeTest {
  private val library = FakeLibrary()
  private val events = mutableListOf<Pair<Int, String>>()
  private val exits = mutableListOf<Int>()
  private val pipe =
    IrohPipe(
      library,
      teardown = { it.run() },
      onEvent = { session, json -> events += session to json },
      onExit = { exits += it },
    )

  @Test
  fun `commands reach the running transport and its events carry the session`() {
    val session = pipe.start()
    val handle = library.listeners.keys.single()
    library.listeners.getValue(handle).onEvent("hello")
    assertEquals(listOf(session to "hello"), events)

    assertTrue(pipe.send(session, "command"))
    assertFalse(pipe.send(session + 1, "stale"))
    pipe.networkChanged()
    assertEquals(listOf(handle to "command", handle to NETWORK_CHANGE), library.sent)

    pipe.stop(session)
    assertFalse(pipe.send(session, "late"))
    pipe.networkChanged()
    assertEquals(listOf(handle), library.stopped)
    assertEquals(2, library.sent.size)
    assertEquals(emptyList<Int>(), exits)
  }

  @Test
  fun `starting again replaces the running transport`() {
    val first = pipe.start()
    val second = pipe.start()
    val (firstHandle, secondHandle) = library.listeners.keys.toList()
    assertEquals(listOf(first), exits)
    assertEquals(listOf(firstHandle), library.stopped)

    library.listeners.getValue(firstHandle).onEvent("tail")
    library.listeners.getValue(secondHandle).onEvent("hello")
    assertEquals(listOf(first to "tail", second to "hello"), events)
    assertFalse(pipe.send(first, "old"))
    assertTrue(pipe.send(second, "new"))
    assertEquals(listOf(secondHandle to "new"), library.sent)
  }

  @Test
  fun `suspending ends the transport and refuses a new one until resumed`() {
    val session = pipe.start()
    pipe.suspend()
    assertEquals(listOf(session), exits)
    assertEquals(library.listeners.keys.toList(), library.stopped)
    assertEquals(0, pipe.start())
    assertEquals(1, library.listeners.size)

    pipe.resume()
    val resumed = pipe.start()
    assertTrue(resumed > session)
    pipe.resume()
    assertEquals(listOf(library.listeners.keys.last() to NETWORK_CHANGE), library.sent)
  }

  @Test
  fun `background suspension waits for the last download on this transport`() {
    val session = pipe.start()
    pipe.downloadChanged(session, true)
    pipe.downloadChanged(session, true)
    pipe.suspend(afterDownloads = true)
    pipe.downloadChanged(session, false)
    assertTrue(pipe.send(session, "still downloading"))
    pipe.downloadChanged(session, false)
    assertEquals(listOf(session), exits)
    assertEquals(0, pipe.start())
  }

  @Test
  fun `returning to the foreground cancels pending suspension but teardown is unconditional`() {
    val session = pipe.start()
    pipe.downloadChanged(session, true)
    pipe.suspend(afterDownloads = true)
    pipe.resume()
    pipe.downloadChanged(session, false)
    assertTrue(pipe.send(session, "foreground"))
    pipe.downloadChanged(session, true)
    pipe.suspend()
    assertEquals(listOf(session), exits)
  }

  @Test
  fun `a library that cannot start leaves the pipe ready for the next attempt`() {
    library.refuses = true
    assertEquals(0, pipe.start())
    library.refuses = false
    val session = pipe.start()
    assertTrue(session > 0)
    assertTrue(pipe.send(session, "command"))
    assertEquals(emptyList<Int>(), exits)
  }
}
