import { contextBridge, ipcRenderer } from "electron";

import {
  PASSKEY_BRIDGE_ARGUMENT,
  PASSKEY_CANCEL_CHANNEL,
  PASSKEY_CREATE_CHANNEL,
  PASSKEY_GET_CHANNEL,
} from "./GuestProtocol.ts";
import { installPageWorld, type PageWorldHost } from "./PageWorld.ts";

const host: PageWorldHost = process.argv.includes(PASSKEY_BRIDGE_ARGUMENT)
  ? {
      passkeys: {
        cancel: (id) => ipcRenderer.send(PASSKEY_CANCEL_CHANNEL, id),
        invoke: (channel, publicKey, id) =>
          channel === PASSKEY_CREATE_CHANNEL || channel === PASSKEY_GET_CHANNEL
            ? ipcRenderer.invoke(channel, publicKey, id)
            : Promise.reject(new Error("Unsupported passkey channel.")),
      },
    }
  : {};

export const pageWorld: ReturnType<typeof installPageWorld> = contextBridge.executeInMainWorld({
  func: installPageWorld,
  args: [host],
});
