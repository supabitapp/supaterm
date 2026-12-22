import { requireOptionalNativeModule } from "expo";
import * as SecureStore from "expo-secure-store";

import { isAppActive, subscribeAppActive } from "../lib/appState";
import { whenProtectedDataAvailable } from "../lib/protectedData";

export { WHEN_UNLOCKED_THIS_DEVICE_ONLY } from "expo-secure-store";

type CredentialRoutes = Record<
  string,
  { readonly groups: readonly string[]; readonly pending: boolean } | undefined
>;
type StoreOptions = SecureStore.SecureStoreOptions;

const native = requireOptionalNativeModule<{
  readonly usesCredentialKeychain?: boolean;
  prepareCredentialKeychain(): Promise<CredentialRoutes>;
  credentialGroupsForSyncWrite(key: string): readonly string[] | null;
  addListener(event: "protectedDataAvailable", listener: () => void): { remove(): void };
}>("SupatermNativeControls");
const credentialKeychain =
  native?.usesCredentialKeychain && process.env.EXPO_PUBLIC_SUPATERM_BEHAVIOR_PROBE !== "1"
    ? native
    : null;

let routes: CredentialRoutes | undefined;
let preparation: Promise<void> | undefined;
let stopRetrying: (() => void) | undefined;
let retryRequested = false;
let resumePreparation: (() => void) | undefined;
const pendingOperations = new Set<Promise<unknown>>();

function waitForAvailability() {
  return new Promise<void>((resolve) => {
    resumePreparation = resolve;
  });
}

async function prepareGroups(module: NonNullable<typeof credentialKeychain>) {
  if (!routes) {
    await Promise.race([whenProtectedDataAvailable(), waitForAvailability()]);
    resumePreparation = undefined;
  }
  if (pendingOperations.size) await Promise.allSettled(pendingOperations);
  let next = await module.prepareCredentialKeychain();
  if (!routes && !isAppActive() && Object.values(next).some((route) => !route?.groups.length)) {
    if (!retryRequested) await waitForAvailability();
    resumePreparation = undefined;
    retryRequested = false;
    next = await module.prepareCredentialKeychain();
  }
  routes = next;
  if (Object.values(routes).every((route) => !route?.pending)) {
    stopRetrying?.();
    stopRetrying = undefined;
  }
}

function prepare(module: NonNullable<typeof credentialKeychain>) {
  if (preparation) return preparation;
  if (!stopRetrying) {
    function retry() {
      if (resumePreparation) resumePreparation();
      else if (preparation) retryRequested = true;
      else prepareCredentialKeychain();
    }
    const unsubscribe = subscribeAppActive(retry);
    const subscription = module.addListener("protectedDataAvailable", retry);
    stopRetrying = () => {
      unsubscribe();
      subscription.remove();
    };
  }
  preparation = prepareGroups(module)
    .catch((error) => {
      routes = undefined;
      throw error;
    })
    .finally(() => {
      preparation = undefined;
      if (retryRequested) {
        retryRequested = false;
        if (stopRetrying) prepareCredentialKeychain();
      }
    });
  return preparation;
}

export function prepareCredentialKeychain() {
  if (!credentialKeychain || (routes && !stopRetrying)) return;
  void prepare(credentialKeychain).catch(() => {
    console.warn("Could not prepare the credential Keychain.");
  });
}

function scopedOptions(groups: readonly string[] | undefined, options?: StoreOptions) {
  if (!credentialKeychain) return options;
  const accessGroup = groups?.[0];
  if (!accessGroup) throw new Error("Could not resolve the credential Keychain group.");
  return { ...options, accessGroup };
}

async function withGroups<T>(
  key: string,
  operation: (groups: readonly string[] | undefined) => Promise<T>,
): Promise<T> {
  if (!credentialKeychain) return operation(undefined);
  if (!routes) await prepare(credentialKeychain);
  while (preparation && routes?.[key]?.pending) await preparation;
  const route = routes?.[key];
  if (!route?.pending) return operation(route?.groups);
  const result = operation(route.groups);
  pendingOperations.add(result);
  try {
    return await result;
  } finally {
    pendingOperations.delete(result);
  }
}

export function getItemAsync(key: string, options?: StoreOptions) {
  return withGroups(key, (groups) => SecureStore.getItemAsync(key, scopedOptions(groups, options)));
}

export function setItemAsync(key: string, value: string, options?: StoreOptions) {
  return withGroups(key, (groups) =>
    SecureStore.setItemAsync(key, value, scopedOptions(groups, options)),
  );
}

export function deleteItemAsync(key: string, options?: StoreOptions) {
  return withGroups(key, async (groups) => {
    const primary = scopedOptions(groups, options);
    const legacyGroup = groups?.[1];
    if (legacyGroup)
      await SecureStore.deleteItemAsync(key, { ...options, accessGroup: legacyGroup });
    return SecureStore.deleteItemAsync(key, primary);
  });
}

export function setItem(key: string, value: string, options?: StoreOptions) {
  const groups = credentialKeychain?.credentialGroupsForSyncWrite(key) ?? undefined;
  return SecureStore.setItem(key, value, scopedOptions(groups, options));
}
