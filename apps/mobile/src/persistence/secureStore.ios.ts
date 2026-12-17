import { requireOptionalNativeModule } from "expo";
import * as SecureStore from "expo-secure-store";

import { isAppActive, subscribeAppActive } from "../lib/appState";
import { whenProtectedDataAvailable } from "../lib/protectedData";

export { WHEN_UNLOCKED_THIS_DEVICE_ONLY } from "expo-secure-store";

type CredentialGroups = Record<string, readonly string[] | undefined>;
type StoreOptions = SecureStore.SecureStoreOptions;

const native = requireOptionalNativeModule<{
  readonly usesCredentialKeychain?: boolean;
  prepareCredentialKeychain(): Promise<CredentialGroups>;
  credentialGroupsForSyncWrite(key: string): readonly string[] | null;
}>("SupatermNativeControls");
const credentialKeychain =
  native?.usesCredentialKeychain && process.env.EXPO_PUBLIC_SUPATERM_BEHAVIOR_PROBE !== "1"
    ? native
    : null;

let preparation: Promise<CredentialGroups> | undefined;

async function prepareGroups(module: NonNullable<typeof credentialKeychain>) {
  await whenProtectedDataAvailable();
  const groups = await module.prepareCredentialKeychain();
  if (isAppActive() || Object.values(groups).every((route) => route?.length)) return groups;
  await new Promise<void>((resolve) => {
    const unsubscribe = subscribeAppActive(() => {
      unsubscribe();
      resolve();
    });
  });
  return module.prepareCredentialKeychain();
}

function prepareOnce() {
  if (!credentialKeychain) return;
  return (preparation ??= prepareGroups(credentialKeychain).catch((error) => {
    preparation = undefined;
    throw error;
  }));
}

export function prepareCredentialKeychain() {
  void prepareOnce()?.catch((error) => {
    console.warn("Could not prepare the credential Keychain.", error);
  });
}

function scopedOptions(key: string, groups: readonly string[] | undefined, options?: StoreOptions) {
  if (!credentialKeychain) return options;
  const accessGroup = groups?.[0];
  if (!accessGroup) {
    preparation = undefined;
    throw new Error(`Could not resolve the credential Keychain group for ${key}.`);
  }
  return { ...options, accessGroup };
}

export async function getItemAsync(key: string, options?: StoreOptions) {
  const groups = await prepareOnce();
  return SecureStore.getItemAsync(key, scopedOptions(key, groups?.[key], options));
}

export async function setItemAsync(key: string, value: string, options?: StoreOptions) {
  const groups = await prepareOnce();
  return SecureStore.setItemAsync(key, value, scopedOptions(key, groups?.[key], options));
}

export async function deleteItemAsync(key: string, options?: StoreOptions) {
  const groups = (await prepareOnce())?.[key];
  const primary = scopedOptions(key, groups, options);
  const legacyGroup = groups?.[1];
  if (legacyGroup) await SecureStore.deleteItemAsync(key, { ...options, accessGroup: legacyGroup });
  return SecureStore.deleteItemAsync(key, primary);
}

export function setItem(key: string, value: string, options?: StoreOptions) {
  const groups = credentialKeychain?.credentialGroupsForSyncWrite(key) ?? undefined;
  return SecureStore.setItem(key, value, scopedOptions(key, groups, options));
}
