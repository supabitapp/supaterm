import { contextBridge, ipcRenderer } from "electron";

import {
  PASSKEY_BRIDGE_ARGUMENT,
  PASSKEY_CANCEL_CHANNEL,
  PASSKEY_CREATE_CHANNEL,
  PASSKEY_GET_CHANNEL,
} from "./GuestProtocol.ts";
import { installPageWorld, type PageWorldHost } from "./PageWorld.ts";

const allowsCredential = (feature: string) => {
  const { featurePolicy } = document as Document & {
    readonly featurePolicy?: { allowsFeature(name: string): boolean };
  };
  return featurePolicy?.allowsFeature(feature) === true;
};

const host: PageWorldHost = process.argv.includes(PASSKEY_BRIDGE_ARGUMENT)
  ? {
      passkeys: {
        cancel: (id) => ipcRenderer.send(PASSKEY_CANCEL_CHANNEL, id),
        invoke: async (channel, publicKey, id) => {
          const allowed =
            (channel === PASSKEY_CREATE_CHANNEL &&
              allowsCredential("publickey-credentials-create")) ||
            (channel === PASSKEY_GET_CHANNEL && allowsCredential("publickey-credentials-get"));
          if (!allowed) return { success: false, error: "NotAllowedError" };
          return ipcRenderer.invoke(channel, publicKey, id);
        },
      },
    }
  : {};

export const pageWorld: ReturnType<typeof installPageWorld> = contextBridge.executeInMainWorld({
  func: installPageWorld,
  args: [host],
});
