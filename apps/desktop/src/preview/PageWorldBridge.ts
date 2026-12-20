import { contextBridge, ipcRenderer } from "electron";

import {
  PASSKEY_BRIDGE_ARGUMENT,
  PASSKEY_CREATE_CHANNEL,
  PASSKEY_GET_CHANNEL,
} from "./GuestProtocol.ts";
import { installPageWorld, type PageWorldHost } from "./PageWorld.ts";

const host: PageWorldHost = process.argv.includes(PASSKEY_BRIDGE_ARGUMENT)
  ? {
      invokePasskey: (channel, publicKey) =>
        channel === PASSKEY_CREATE_CHANNEL || channel === PASSKEY_GET_CHANNEL
          ? ipcRenderer.invoke(channel, publicKey)
          : Promise.reject(new Error("Unsupported passkey channel.")),
    }
  : {};

export const pageWorld: ReturnType<typeof installPageWorld> = contextBridge.executeInMainWorld({
  func: installPageWorld,
  args: [host],
});
