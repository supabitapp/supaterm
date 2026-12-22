import { T, Var } from "gt-react";

import type { BrowserMicrophone } from "../speech/browserMicrophones";
import {
  isBluetoothMicrophone,
  microphoneDevice,
  preferredMicrophone,
  recordingMicrophone,
  type MicrophoneEntry,
} from "../speech/microphoneOrder";

export function MicrophoneLabel({ name, bluetooth }: { name: string; bluetooth: boolean }) {
  if (!bluetooth || /bluetooth/i.test(name)) return name;
  return (
    <>
      {name}{" "}
      <span className="ms-1 text-xs text-muted-foreground">
        <T>Bluetooth</T>
      </span>
    </>
  );
}

/** Explains which microphone dictation records from when Bluetooth affects the choice. */
export function MicrophoneTip(props: {
  readonly order: ReadonlyArray<MicrophoneEntry>;
  readonly devices: ReadonlyArray<BrowserMicrophone>;
}) {
  const preferred = preferredMicrophone(props.order, props.devices);
  const recording = recordingMicrophone(props.order, props.devices);
  const device = microphoneDevice(recording, props.devices);
  const standsIn = preferred.kind === "default" && recording.kind === "device";
  if (!standsIn && !isBluetoothMicrophone(device?.label)) return null;
  return (
    <p className="mt-2 text-xs text-muted-foreground">
      {standsIn ? (
        <T>
          Dictation uses <Var>{recording.label}</Var> because your system default is Bluetooth. To
          use the Bluetooth microphone instead, put it first.
        </T>
      ) : (
        <T>Bluetooth microphones can miss your first words. Try a built-in or wired microphone.</T>
      )}
    </p>
  );
}
