package expo.modules.supatermvoicetranscription

import java.io.File
import kotlinx.coroutines.runBlocking
import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.annotation.Config

@RunWith(RobolectricTestRunner::class)
@Config(manifest = Config.NONE, sdk = [31])
class RecordedPcmTest {
  @Test fun readsALiveRecordingQueuedAsAVoiceMessageWithoutDecodingIt() = runBlocking {
    val context = RuntimeEnvironment.getApplication()
    val samples = ByteArray(3200) { (it % 251).toByte() }
    val queued = File(context.filesDir, "thread-outbox-audio/message-1.pcm").apply {
      parentFile!!.mkdirs()
      writeBytes(samples)
    }

    val read = withRecordedPcm(context, queued.toURI().toString()) { it.readBytes() }

    assertArrayEquals(samples, read)
    assertTrue(queued.exists())
  }
}
