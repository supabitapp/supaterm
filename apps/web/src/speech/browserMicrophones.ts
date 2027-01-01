import {
  getClientSettings,
  isClientSettingsHydrated,
  updateClientSettings,
} from "../hooks/useSettings";
import {
  type MicrophoneEntry,
  bluetoothStandIn,
  microphoneName,
  microphoneOrder,
  recordingMicrophoneId,
  rememberMicrophones,
} from "./microphoneOrder";
import { getMessages, msg } from "gt-react";

export type BrowserMicrophone = Pick<MediaDeviceInfo, "deviceId" | "label"> & {
  /** Dictation records from this input while the system default is Bluetooth. */
  readonly standsIn?: boolean;
};

/** Audio inputs as the browser reports them. Labels stay empty until microphone permission. */
export async function listAudioInputs(): Promise<BrowserMicrophone[]> {
  const devices = await navigator.mediaDevices.enumerateDevices();
  const inputs = devices
    .filter((device) => device.kind === "audioinput")
    .map(({ deviceId, label }) => ({ deviceId, label }));
  // Only the desktop app can tell whether a MacBook's lid, and so its microphone, is open.
  const desktop = window.desktopBridge;
  if (desktop?.getClientPlatform() !== "darwin" || !desktop.hasBuiltInDisplay) return inputs;
  const standIn = bluetoothStandIn(inputs, await desktop.hasBuiltInDisplay().catch(() => false));
  return inputs.map((input) => (input === standIn ? { ...input, standsIn: true } : input));
}

export async function listBrowserMicrophones(): Promise<BrowserMicrophone[]> {
  const m = await getMessages();
  return (await listAudioInputs()).map(({ label, ...input }, index) => ({
    ...input,
    label: label || m(msg`Microphone ${{ number: index + 1 }}`),
  }));
}

export async function recordingMicrophoneName(stream: MediaStream): Promise<string | null> {
  const label = stream.getAudioTracks()[0]?.label;
  return label ? microphoneName(label, await listAudioInputs().catch(() => [])) : null;
}

/** Applies a change to the saved order. Skipped before hydration so defaults never replace a saved order. */
export function updateMicrophoneOrder(
  change: (order: ReadonlyArray<MicrophoneEntry>) => ReadonlyArray<MicrophoneEntry>,
): ReadonlyArray<MicrophoneEntry> {
  const known = microphoneOrder(getClientSettings());
  if (!isClientSettingsHydrated()) return known;
  const next = change(known);
  if (next !== known) void updateClientSettings({ voiceMicrophones: [...next] });
  return next;
}

/** Remembers newly seen microphones and returns the device id to record from, empty for System default. */
export async function chooseRecordingMicrophone(): Promise<string> {
  // Rejects where the browser has no media devices, such as plain HTTP.
  const devices = await listAudioInputs().catch(() => []);
  return recordingMicrophoneId(
    updateMicrophoneOrder((order) => rememberMicrophones(order, devices)),
    devices,
  );
}
