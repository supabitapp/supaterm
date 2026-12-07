import { loadDeviceModel } from "@supaterm/client-runtime/device/model-scene";
import { expect, it } from "vite-plus/test";
import { deviceKeyboard, deviceModel } from "./deviceModels.ts";

it.each([
  { source: deviceModel("ios", "iPhone 18 Pro"), displays: ["device-screen"] },
  { source: deviceModel("ios", "iPhone 18 Pro Max"), displays: ["device-screen"] },
  { source: deviceModel("ios", "iPad Pro 13-inch (M5)"), displays: ["device-screen"] },
  {
    source: deviceModel("ios", "iPhone Duo"),
    displays: ["cover-display", "inner-display-left", "inner-display-right"],
  },
  { source: deviceKeyboard("ios", "iPad Pro 13-inch (M5)"), displays: [] },
])("decodes the shipped 3D asset $source.id", async ({ source, displays }) => {
  const model = await loadDeviceModel(source!, new AbortController().signal);
  try {
    expect(model.asset.getObjectsByProperty("isMesh", true).length).toBeGreaterThan(0);
    for (const display of displays) {
      expect(model.asset.getObjectByName(display)).toMatchObject({ isMesh: true });
    }
  } finally {
    model.dispose();
  }
});
