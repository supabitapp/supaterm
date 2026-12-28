import type { ProviderDriverKind } from "@supaterm/contracts/providerInstance";
import type * as Effect from "effect/Effect";

export interface ProviderMaintenanceCapabilities {
  readonly provider: ProviderDriverKind;
  readonly packageName: string | null;
  readonly update: ProviderMaintenanceCommandAction | null;

  readonly latestVersion?: string | null;

  readonly lookupLatestVersion?: Effect.Effect<string | null>;
  readonly refreshLatestVersionSource?: {
    readonly key: string;
    /** The update lock of the installation `run` writes to. */
    readonly lockKey: string;
    readonly run: Effect.Effect<void>;
  };
  /** Separates installer release channels that share an update command. */
  readonly latestVersionCacheKey?: string;
  /** Fail closed when the live version lookup cannot verify what an unpinned updater would install. */
  readonly requireVerifiedLatestVersion?: boolean;
  readonly compareVersions?: (current: string, latest: string) => number;
  readonly installPath?: string;
  /** Names the installation the launched command runs, alike across Supaterm servers and versions. */
  readonly commandPath?: string;
  /** Displayed for manual updates; never executed by Supaterm. */
  readonly manualCommand?: string;
  /** Updates a runtime Supaterm installed itself, used when there is no `update` command. */
  readonly managedUpdate?: ProviderMaintenanceManagedAction;
}

export interface ProviderMaintenanceManagedAction {
  readonly lockKey: string;
  /** Completes once the new runtime is installed. `onProgress` takes each step's status line. */
  readonly run: (
    onProgress: (message: string) => Effect.Effect<void>,
  ) => Effect.Effect<void, Error>;
}

export interface ProviderMaintenanceCommandAction {
  readonly command: string;
  readonly executable: string;
  readonly args: ReadonlyArray<string>;
  readonly lockKey: string;

  /** The provider's environment, including its PATH and custom home. */
  readonly env?: NodeJS.ProcessEnv;
}
