import {
  createHourlyCheck,
  fetchAppStoreUpdate,
  STORE_APP_ID,
  storePageUrl,
} from "@supaterm/client-runtime/app-store";
import * as Atom from "effect/reactivity/Atom";
import { requireNativeModule } from "expo";
import * as Application from "expo-application";
import { Platform } from "react-native";

import { subscribeAppActive } from "../../lib/appState";
import { whenLaunchSettled } from "../../lib/launchSettled";
import { tryOpenExternalUrl } from "../../lib/openExternalUrl";
import { appAtomRegistry } from "../../state/atom-registry";

export const storePlatform = Platform.OS === "ios" ? "ios" : "android";

export interface StoreUpdate {
  readonly id: string;
  /** Null on Android: Google Play reports a version code, not the version people see. */
  readonly version: string | null;
}

/** The newer store release this device can install, or null. */
export const storeUpdateAtom = Atom.make<StoreUpdate | null>(null).pipe(
  Atom.keepAlive,
  Atom.withLabel("mobile:store-update"),
);

async function readStoreUpdate(): Promise<StoreUpdate | null> {
  if (Platform.OS === "android") {
    const playStore = requireNativeModule<{ readVersionCode: () => Promise<number | null> }>(
      "SupatermStoreUpdate",
    );
    const versionCode = await playStore.readVersionCode();
    return versionCode === null ? null : { id: String(versionCode), version: null };
  }
  // The binary's own version: an over-the-air update can change the one in the Expo config.
  const { applicationId, nativeApplicationVersion } = Application;
  if (applicationId === null || nativeApplicationVersion === null) return null;
  const version = await fetchAppStoreUpdate({
    bundleId: applicationId,
    appVersion: nativeApplicationVersion,
    osVersion: String(Platform.Version),
  });
  return version === null ? null : { id: version, version };
}

export const isStoreBuild = !__DEV__ && Application.applicationId === STORE_APP_ID;

export function installStoreUpdateChecks(): () => void {
  if (!isStoreBuild) return () => undefined;
  const check = createHourlyCheck(async () => {
    appAtomRegistry.set(storeUpdateAtom, await readStoreUpdate());
  });
  const checkAfterLaunch = () => void whenLaunchSettled().then(check);
  checkAfterLaunch();
  return subscribeAppActive(checkAfterLaunch);
}

export function openStorePage(): void {
  void tryOpenExternalUrl(storePageUrl(storePlatform));
}
