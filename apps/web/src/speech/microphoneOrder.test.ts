import { DEFAULT_CLIENT_SETTINGS, type VoiceMicrophoneEntry } from "@supaterm/contracts/settings";
import { expect, it, vi } from "vite-plus/test";

import {
  __resetClientSettingsPersistenceForTests,
  __setClientSettingsForTests,
} from "../hooks/useSettings";
import { chooseRecordingMicrophone } from "./browserMicrophones";
import { microphoneName } from "./microphoneOrder";

const input = (deviceId: string, label: string) => ({ kind: "audioinput", deviceId, label });
const bluetoothDefault = input("default", "Default - AirPods Pro (Bluetooth)");
const airpods = input("airpods", "AirPods Pro (Bluetooth)");
const builtIn = input("mac", "MacBook Pro Microphone (Built-in)");
const usb = input("yeti", "Yeti Stereo Microphone (046d:0ab7)");
const virtual = input("loopback", "BlackHole 2ch (Virtual)");
const iphone = input("phone", "iPhone Microphone");
const SYSTEM_DEFAULT = "";

async function recordsFrom(setup: {
  readonly devices: ReadonlyArray<ReturnType<typeof input>>;
  readonly lidOpen?: boolean;
  readonly order?: ReadonlyArray<VoiceMicrophoneEntry>;
}) {
  using cleanup = new DisposableStack();
  cleanup.defer(__resetClientSettingsPersistenceForTests);
  __setClientSettingsForTests({ ...DEFAULT_CLIENT_SETTINGS, voiceMicrophones: setup.order ?? [] });
  const navigator = vi.spyOn(globalThis, "navigator", "get").mockReturnValue({
    mediaDevices: { enumerateDevices: async () => setup.devices },
  } as unknown as Navigator);
  cleanup.defer(() => navigator.mockRestore());
  const { lidOpen } = setup;
  vi.stubGlobal(
    "window",
    lidOpen === undefined
      ? {}
      : {
          desktopBridge: {
            getClientPlatform: () => "darwin",
            hasBuiltInDisplay: async () => lidOpen,
          },
        },
  );
  cleanup.defer(() => vi.unstubAllGlobals());
  return await chooseRecordingMicrophone();
}

// Supaterm-only guard. An upstream port already deleted this rule once by replacing our voice code
// with upstream's, which records from any system default. A Bluetooth headset drops to call-quality
// audio and clips the first words. When a port conflicts, keep our rule and adapt the port.
it("REGRESSION GUARD: a Mac records from its own microphone when the default is Bluetooth", async () => {
  const devices = [bluetoothDefault, airpods, virtual, iphone, usb, builtIn];
  expect(await recordsFrom({ devices, lidOpen: true })).toBe("mac");
});

it("REGRESSION GUARD: a closed MacBook lid switches its microphone off, so it never stands in", async () => {
  const docked = [bluetoothDefault, airpods, builtIn];
  expect(await recordsFrom({ devices: [...docked, usb], lidOpen: false })).toBe("yeti");
  expect(await recordsFrom({ devices: docked, lidOpen: false })).toBe(SYSTEM_DEFAULT);
  // A browser cannot see the lid, so only the desktop app replaces the default.
  expect(await recordsFrom({ devices: docked })).toBe(SYSTEM_DEFAULT);
});

it("REGRESSION GUARD: virtual and iPhone microphones can record silence, so they never stand in", async () => {
  const devices = [bluetoothDefault, airpods, virtual, iphone];
  expect(await recordsFrom({ devices, lidOpen: true })).toBe(SYSTEM_DEFAULT);
});

it("REGRESSION GUARD: a Bluetooth microphone someone ranked first is still used", async () => {
  const order = [
    { kind: "device" as const, deviceId: airpods.deviceId, label: airpods.label },
    { kind: "default" as const },
  ];
  const devices = [bluetoothDefault, airpods, builtIn];
  expect(await recordsFrom({ devices, order, lidOpen: true })).toBe("airpods");
});

it("names the microphone behind the system default in any browser language", () => {
  const devices = [bluetoothDefault, airpods, builtIn, usb];
  expect(microphoneName(builtIn.label, devices)).toBe("MacBook Pro Microphone");
  expect(microphoneName("Standard - AirPods Pro (Bluetooth)", devices)).toBe("AirPods Pro");
  expect(microphoneName("Default - Yeti Stereo Microphone (046d:0ab7)", devices)).toBe(
    "Yeti Stereo Microphone",
  );
  expect(
    microphoneName("Default - Sam’s AirPods Pro (Bluetooth)", [
      airpods,
      input("sam", "Sam’s AirPods Pro (Bluetooth)"),
    ]),
  ).toBe("Sam’s AirPods Pro");
});
