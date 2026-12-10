# Voice input

Dictate into the composer, citation comments, diff/file annotations, PR comments, and desktop browser annotations, or send a recording straight from the composer as a voice message that Supaterm transcribes and sends for you.

## Choose where audio goes

- **Web and desktop**: Nothing is recorded or sent until you choose a destination in **Settings → Voice → Transcribe with**:
  - **On this Mac (Apple Speech)** (macOS 26+ desktop): Transcribes locally on your Mac (silence filtering and filler removal unavailable; dictionary applies only with cleanup enabled).
  - **A connected environment**: Sends audio over your authenticated connection to transcribe locally on that host and discards the audio. Never silently fails over to another host.
  - **Cloud providers (OpenAI, Grok Voice Transcribe, OpenRouter)**: Configure an API key (or [secret reference](./secrets.md)) on an environment to forward recordings to that provider. OpenRouter lets each user pick a model from its live STT catalog and requests zero data retention.
- **Mobile (iOS and Android)**: Transcribes on-device by default (iOS 26+ or Android 12+ with compatible Google speech services; first use may download a speech model, then works offline). To transcribe on a paired environment or cloud provider instead, configure **Settings → Voice → Transcribe on**. Keep Supaterm open while dictating on Android.

## Set up a local transcription model

In **Settings → Voice → Transcription**, filter by language, download a model, and select **Use model** (reuses matching files from Handy or the Hugging Face cache, or link an existing file via **Use existing**—Core ML/ONNX/MLX builds aren't supported).

- **Advanced**: Configure GPU/CPU (**Auto** falls back to CPU once on GPU error), idle unload timeout, and **Streaming transcription**, which transcribes while you speak so the text is ready sooner (disable it if transcription lags).
- **Unload now** in **Advanced** frees the loaded model from memory while the engine is idle. The model stays downloaded and selected and loads again when you next transcribe.

## Dictate and send

- Press the microphone button or `ctrl+m` to start (max recording length: **5 minutes**). A sound marks each start, stop, discard, and error; mobile adds a haptic.
- **Stop and review**, or `ctrl+m` again, transcribes the recording into your draft where your cursor was, so you can edit it before sending.
- **Send**, or your send shortcut, sends the recording as your next message:
  - With an empty draft in a thread that has started, the recording joins the [queue](./composer.md#queue-messages-offline) as a voice message right away, so you can keep working. Supaterm transcribes it with your chosen destination and sends the text like a typed message, following your [follow-up behavior](./composer.md#send-while-the-agent-is-working). Recorded offline, it waits until the destination is reachable; on mobile, on-device transcription doesn't need a connection.
  - With text or attachments in the draft, Send transcribes the recording into the draft and sends everything together.
- A voice message that can't be sent, because no speech was heard or its destination is no longer available, stays in the queue as **Not sent** so you can retry or discard it.
- `Esc` or the **X** discards the recording.
- In comment and annotation fields, Save/Comment/Submit while recording transcribes into the field and submits.
- Configure tap vs. hold behavior in **Settings → Voice → Dictation shortcut** (**Auto**, **Hold**, or **Toggle**), or remap the chord in [Keybindings](./keybindings.md).
- On a Codex Micro, the microphone key starts and finishes dictation in the focused composer.

## Improve recognition and cleanup

- **Language & translation**: Pick a language or **Auto** (plus **Translate to English** where supported).
- **Personal & project dictionaries**: Add custom terms and common misspelling aliases in **Settings → Voice** (device-level) or scoped to a project/environment (up to 100 combined entries; project entries take priority).
- **Silence filtering & filler removal**: Skip silence (on by default) and strip hesitation words. When the transcript is known to be English (an English-only model, or **English** picked as the language), filler removal uses a small model on the machine running Supaterm, downloaded once (about 27 MB). It also drops false starts and spoken corrections and fixes punctuation, capitalization, and numbers. Until it is ready, or if it takes too long, Supaterm strips hesitation words only.
- **Transcript cleanup** (off by default): Sends the finished transcript and surrounding draft text (never audio) to your text generation model (**Settings → Threads → Text generation**) or a dedicated **Cleanup model** to fix punctuation, numbers, and spoken self-corrections (optionally using a custom **Correction cue** like "scratch that"). Press **Skip** during cleanup to insert raw text.

## Microphones and testing

- **Microphone priority**: Rank built-in, wired, Bluetooth, and CarPlay (iOS) devices in **Settings → Voice**—Supaterm uses the first connected device in the list.
- **Test**: Use **Test microphone** (local 10-second loopback, no transcription) to verify input, and **Test model** to preview raw transcription without cleanup.
- Browser recording requires **HTTPS** or `localhost`—for plain-HTTP remote servers, use the desktop app.
