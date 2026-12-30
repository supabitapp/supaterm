import type { ProviderInstanceEnvironment } from "@supaterm/contracts/providerInstance";
import { stripAppImageRuntimeEnv } from "@supaterm/shared/appImageRuntimeEnv";
import * as HostProcess from "@supaterm/shared/HostProcess";
import { vendorCliInstallDirectories } from "@supaterm/shared/vendorCliInstall";
import * as Effect from "effect/Effect";

import { expandHomeVariable } from "./pathExpansion.ts";

/**
 * Appends the vendor CLI install folders after PATH's own entries, so a CLI Supaterm just installed
 * resolves by name without a restart and never shadows the user's copy. A PATH-less env stays so.
 * Only for envs that run those CLIs. `installEnv` locates the folders when `env` is an overlay.
 */
export const withVendorCliInstallPath = Effect.fnUntraced(function* (
  env: NodeJS.ProcessEnv,
  installEnv: NodeJS.ProcessEnv = env,
) {
  const platform = yield* HostProcess.Platform;
  const windows = platform === "win32";
  const key = windows
    ? Object.keys(env).findLast((name) => name.toUpperCase() === "PATH")
    : "PATH" in env
      ? "PATH"
      : undefined;
  const current = key === undefined ? undefined : env[key];
  if (key === undefined || current === undefined) return env;
  const delimiter = windows ? ";" : ":";
  const normalize = (entry: string) => {
    const trimmed = entry.replace(/[\\/]+$/u, "");
    return windows ? trimmed.toLowerCase() : trimmed;
  };
  const present = new Set(current.split(delimiter).map(normalize));
  const missing = vendorCliInstallDirectories({
    platform,
    home: yield* HostProcess.HomeDirectory,
    env: installEnv,
  }).filter((directory) => !present.has(normalize(directory)));
  if (missing.length === 0) return env;
  return { ...env, [key]: [current, ...missing].join(delimiter) };
});

export const mergeProviderInstanceEnvironment = Effect.fn(function* (
  environment: ProviderInstanceEnvironment | undefined,
  baseEnv: NodeJS.ProcessEnv = process.env,
) {
  const next: NodeJS.ProcessEnv = {
    ...stripAppImageRuntimeEnv(baseEnv),
    ELECTRON_RUN_AS_NODE: undefined,
  };
  const windows = (yield* HostProcess.Platform) === "win32";
  if (windows) {
    for (const key of Object.keys(next)) {
      if (key.toUpperCase() === "ELECTRON_RUN_AS_NODE") next[key] = undefined;
    }
  }
  if (!environment?.length) return next;

  const home = yield* HostProcess.HomeDirectory;
  for (const variable of environment) {
    // Windows reads names without regard to case, and a child gets the first spelling in sort
    // order. Upper case sorts first, so the configured value wins even where a spawn merges the
    // parent environment back in.
    const name = windows ? variable.name.toUpperCase() : variable.name;
    if (windows) {
      for (const inherited of Object.keys(next)) {
        if (inherited.toUpperCase() === name) delete next[inherited];
      }
    }
    // An unresolved secret reference carries no value (the registry resolves it for the
    // provider), and an inherited value of the same name must not stand in for it.
    if (typeof variable.value !== "string") delete next[name];
    else next[name] = expandHomeVariable(name, variable.value, home);
  }
  // Drivers keep this copy for the instance's lifetime, while the server re-reads its own PATH
  // when a CLI is installed. An inherited PATH stays live so the instance finds that CLI too.
  if (windows && !environment.some((variable) => variable.name.toUpperCase() === "PATH")) {
    const key = Object.keys(next).find((name) => name.toUpperCase() === "PATH");
    if (key !== undefined) {
      Object.defineProperty(next, key, {
        configurable: true,
        enumerable: true,
        get: () => hostEnv.PATH ?? hostEnv[key],
      });
    }
  }
  return next;
});
