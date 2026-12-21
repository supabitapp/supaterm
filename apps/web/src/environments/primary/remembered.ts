import { EnvironmentId } from "@supaterm/contracts";
import * as Schema from "effect/Schema";

import { APP_VERSION } from "../../branding";
import { readLocalStorageValue, writeLocalStorageValue } from "../../hooks/useLocalStorage";

const STORAGE_KEY = "supaterm:desktop-primary-environment:v1";
const RememberedPrimaryEnvironment = Schema.Struct({
  environmentId: EnvironmentId,
  label: Schema.String,
  serverVersion: Schema.String,
});
export type RememberedPrimaryEnvironment = typeof RememberedPrimaryEnvironment.Type;
const StoredPrimaryEnvironment = Schema.NullOr(RememberedPrimaryEnvironment);

let remembered: Promise<RememberedPrimaryEnvironment | null> | undefined;

export function rememberPrimaryEnvironment(environment: RememberedPrimaryEnvironment | null): void {
  writeLocalStorageValue(STORAGE_KEY, environment, null, StoredPrimaryEnvironment);
}

/**
 * The environment this desktop's own server had last time, so its cached threads can open while
 * that server starts. Null after an app update, when the server may first migrate its database
 * and the boot screen shows that work.
 */
export function readRememberedPrimaryEnvironment(): Promise<RememberedPrimaryEnvironment | null> {
  remembered ??= (async () => {
    const environment = readLocalStorageValue(STORAGE_KEY, null, StoredPrimaryEnvironment);
    if (environment === null || environment.serverVersion !== APP_VERSION) return null;
    const hostEnvironmentId = await window.desktopBridge?.getHostEnvironmentId?.();
    return hostEnvironmentId === environment.environmentId ? environment : null;
  })().catch(() => null);
  return remembered;
}

export function __resetRememberedPrimaryEnvironmentForTests(): void {
  remembered = undefined;
}
