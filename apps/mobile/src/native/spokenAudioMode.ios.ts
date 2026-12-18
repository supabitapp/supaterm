import { requireOptionalNativeModule } from "expo";

const native = requireOptionalNativeModule<{
  setSpokenAudioMode: (enabled: boolean) => Promise<void>;
}>("SupatermVoiceTranscription");

export async function setSpokenAudioMode(enabled: boolean): Promise<void> {
  await native?.setSpokenAudioMode(enabled);
}
