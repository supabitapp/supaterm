import * as SecureStore from "../persistence/secureStore";

export const CONNECTION_CATALOG_KEY =
  process.env.EXPO_PUBLIC_SUPATERM_BEHAVIOR_PROBE === "1"
    ? "supaterm.behavior.connection-catalog.v1"
    : "supaterm.connection-catalog.v1";

const launchReads = new Map<string, Promise<string | null>>();

/**
 * Starts the keychain read that every launch needs, so that it runs on native threads while JS
 * loads the modules that use it. Import nothing here that is slow to load.
 */
export function startLaunchReads(): void {
  for (const key of [CONNECTION_CATALOG_KEY]) {
    const read = SecureStore.getItemAsync(key);
    read.catch(() => undefined);
    launchReads.set(key, read);
  }
}

/**
 * The first read of a key takes what the launch read. That counts only when it found something:
 * iOS can start the app while the device is locked, where the keychain does not answer yet.
 */
export async function readSecureItem(key: string): Promise<string | null> {
  const launchRead = launchReads.get(key);
  launchReads.delete(key);
  const value = await launchRead?.catch(() => null);
  return value ?? SecureStore.getItemAsync(key);
}
