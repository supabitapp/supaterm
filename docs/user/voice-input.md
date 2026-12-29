# Voice input

Dictate into the composer, citation comments, diff/file annotations, PR comments, and desktop browser annotations, or send a recording from the composer as a voice message. Transcripts land in your draft for review unless you choose to send.

## Choose where audio goes

In the desktop app or a browser on localhost, press the microphone or use the dictation shortcut to start local transcription. If a model is installed, recording starts on the first press. Otherwise, Supaterm downloads a model for your language. Choose **Start dictating** when it's ready.

If you forward localhost to another computer through a tunnel, that computer receives and transcribes your audio.

- **Web and desktop** users can change the destination in **Settings → Voice → Transcribe with**. In a remote browser, choose one of these destinations before recording.
  - **On this Mac** (Apple Speech, macOS 26+ desktop): Transcribes locally on your Mac (silence filtering and filler removal unavailable; dictionary applies only with cleanup enabled).
  - **On an environment**: Sends audio over your authenticated connection to transcribe locally on that host and discards the audio. Never silently fails over to another host.
  - **Cloud providers (OpenAI, Grok Voice Transcribe, ElevenLabs, OpenRouter)**: Configure an API key (or [secret reference](./secrets.md)) on an environment to forward recordings to that provider. ElevenLabs uses Scribe v3 and [charges extra for vocabulary hints](https://elevenlabs.io/docs/api-reference/speech-to-text/convert). OpenRouter lets each user pick a model from its live speech-to-text catalog and requests zero data retention.
- **Mobile (iOS and Android)**: Transcribes on-device by default (iOS 26+ or Android 12+ with compatible Google speech services; first use may download a speech model, then works offline). To transcribe on a paired environment or cloud provider instead, configure **Settings → Voice → Transcribe on**. Keep Supaterm open while dictating on Android.

When a client sends an M4A recording for local transcription, the host needs FFmpeg on its PATH to decode it. Cloud dictation can forward M4A without FFmpeg.

For OpenRouter, you can also choose **Sign in with OpenRouter**. Authorize in your browser, then return to Supaterm. If the browser shows a code, paste it into Supaterm and choose **Finish**. Signing in creates or replaces the environment’s API key. Anyone with dictation access to that environment can use the key. Your choice of provider and model applies only to this device.

To turn off dictation on this device, open **Settings → Voice**. On web and desktop, choose **Off** under **Transcribe with**. On mobile, turn off **Enable dictation**. This hides the microphone and disables the shortcut.

## Set up a local transcription model

In **Settings → Voice → Transcription**, filter models by language, download one, and select **Use model**. Supaterm reuses matching files from Handy or the Hugging Face cache, or you can link an existing file with **Use existing** (Core ML, ONNX, and MLX builds aren't supported).

- **Advanced**: Configure the hardware (**Auto** falls back to CPU once on a GPU error), the idle unload timeout, and, where the model supports it, **Transcribe while recording**, so the text is ready sooner. Turn it off if your machine falls behind.
- **Unload now** (on mobile, **Settings → Voice → Model memory**) frees the loaded model from memory while the engine is idle. The model stays downloaded and selected. Hovering over or focusing the microphone, or returning to the mobile composer, can load it again before you record. Choose **Immediately** for the idle timeout to prevent automatic preloading.

## Dictate and send

- Press the microphone button or `ctrl+m` to start (`Esc` or the **X** discards; maximum recording length is **5 minutes**). A sound marks each start, stop, discard, and error; mobile adds a haptic.
- **Stop and review**, or `ctrl+m` again, puts the transcript in your draft where your cursor was, without sending.
- **Send**, or your send shortcut, sends the recording as your next message:
  - In an existing thread or a new thread on mobile, a recording on its own or with just photos joins the [queue](./composer.md#queue-messages-offline) right away. You can write your next message while the photos upload and the recording is transcribed. Supaterm transcribes it with your chosen destination and sends the text like a typed message, following your [follow-up behavior](./composer.md#send-while-the-agent-is-working). Recorded offline, it waits until the destination is reachable.
  - With typed text, other files, or added context in the draft, Send transcribes the recording into the draft and sends everything together.
  - A voice message that can't be sent, because no speech was heard or its destination is unavailable, stays in the queue as **Not sent** so you can retry or discard it.
- In comment and annotation fields, Save, Comment, or Submit while recording transcribes into the field and submits.
- Configure tap vs. hold behavior in **Settings → Voice → Dictation shortcut** (**Tap or hold**, **Hold to talk**, or **Tap to toggle**), or remap the chord in [Keybindings](./keybindings.md). On a [Codex Micro](./codex-micro.md), the microphone key starts and finishes dictation.

## Improve recognition and cleanup

- **Language and translation**: Pick a language or **Auto**, plus **Translate to English** where supported.
- **Personal and project dictionaries**: Add custom terms and common misspelling aliases in **Settings → Voice → Your dictionary** (per device), or in a project dictionary scoped to a project or environment (up to 100 combined entries; project entries take priority).
- **Skip silence** (on by default) and **Remove filler words**. For English dictation on an environment, filler removal downloads a 27 MB cleanup model on first use. It runs on that environment and falls back to a word list while loading or if unavailable. With the language set to **Auto**, this needs a model that reports the language it heard, such as Whisper or Qwen3-ASR. With others, such as Cohere Transcribe 2, pick your language.
- **Transcript cleanup** (off by default): Sends the finished transcript and surrounding draft text (never audio) to your [text generation model](./text-generation.md) or a **Separate cleanup model** to fix punctuation, numbers, and spoken self-corrections, optionally using a **Correction phrase** like "scratch that". Press **Skip** during cleanup to insert the raw text.

## Microphones and testing

On iPhone and Android, choose **Settings → Voice → While dictating** to control audio from other apps. **Keep media playing** is the default. **Lower volume** and **Pause media** ask your phone to quiet or pause playback until you finish or cancel dictation. Your media app decides whether to resume automatically.

- **Microphone priority**: Rank built-in, wired, Bluetooth, and CarPlay (iOS) devices in **Settings → Voice**. Supaterm uses the first connected device in the list. On iPhone, the default order is wired or USB, CarPlay, built-in, then Bluetooth. This keeps Bluetooth headphones playing at full quality while you dictate. To use the headset microphone, move **Bluetooth** above the built-in microphone. On Android, Bluetooth comes first, followed by wired or USB and then the built-in microphone. In the Mac desktop app, when **System default** is first in the list and is a Bluetooth microphone, dictation uses the built-in microphone instead, or a USB one when there is no built-in one or the lid is closed. With neither, it uses the Bluetooth microphone. To always use the Bluetooth microphone, move it to the top. In a browser, or on Windows and Linux, move a built-in or wired microphone above **System default** if a Bluetooth one misses your first words.
- **Keep the microphone warm** (web and desktop, off by default): Opening a microphone can take a second or more, especially a Bluetooth headset. In **Settings → Voice**, choose **For 90 seconds after dictating** to keep it open briefly so back-to-back dictations start faster, or **Always** to keep it open while dictation is available, so even your first dictation starts faster and your first words aren't cut off. Supaterm doesn't record or send audio between dictations. Your system shows the microphone as in use while it's open, and some Bluetooth headsets switch to call-quality audio.
- **Test**: Use **Test microphone** (a local 10-second loopback, no transcription) to check input, and **Test model** to preview raw transcription without cleanup.
- Browser recording requires **HTTPS** or `localhost`. For plain-HTTP remote servers, use the desktop app.
