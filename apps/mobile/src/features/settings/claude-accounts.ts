import {
  deriveAvailableInstanceId,
  deriveInstanceId,
} from "@supaterm/client-runtime/provider-instance-ids";
import {
  defaultInstanceIdForDriver,
  ProviderDriverKind,
  ProviderInstanceId,
  type ProviderInstanceConfig,
  type ProviderInstanceMutation,
  type ServerSettings,
} from "@supaterm/contracts";
import { msg, type M, mSource } from "gt-react-native";

export const CLAUDE_DRIVER = ProviderDriverKind.make("claudeAgent");
export const DEFAULT_CLAUDE_INSTANCE_ID = defaultInstanceIdForDriver(CLAUDE_DRIVER);

export interface ClaudeAccountDraft {
  readonly name: string;
  readonly configDir: string;
  readonly pluginCachePath: string;
}

function configRecord(instance: ProviderInstanceConfig | undefined): Record<string, unknown> {
  const config = instance?.config;
  return config !== null && typeof config === "object" ? (config as Record<string, unknown>) : {};
}

export function claudeAccountDraft(instance?: ProviderInstanceConfig): ClaudeAccountDraft {
  const { homePath, pluginCachePath } = configRecord(instance);
  return {
    name: instance?.displayName ?? "",
    configDir: typeof homePath === "string" ? homePath : "",
    pluginCachePath: typeof pluginCachePath === "string" ? pluginCachePath : "",
  };
}

/** Adds a Claude instance (`instanceId` null) or edits one, keeping every field the form doesn't show. */
export function planClaudeAccountSave(
  input: {
    readonly providerInstances: ServerSettings["providerInstances"];
    readonly instanceId: ProviderInstanceId | null;
    readonly draft: ClaudeAccountDraft;
  },
  m: M = mSource,
): { readonly mutation: ProviderInstanceMutation } | { readonly error: string } {
  const name = input.draft.name.trim();
  const configDir = input.draft.configDir.trim();
  const pluginCachePath = input.draft.pluginCachePath.trim();
  const adding = input.instanceId === null;
  if (adding && name.length === 0) return { error: m(msg("Enter a name for this account.")) };
  if (adding && configDir.length === 0) {
    return {
      error: m(
        msg`Enter the ${{ provider: "Claude" }} config folder this account is signed in with.`,
      ),
    };
  }
  const instanceId =
    input.instanceId ??
    ProviderInstanceId.make(
      deriveAvailableInstanceId(
        (label) => deriveInstanceId(CLAUDE_DRIVER, label) || CLAUDE_DRIVER,
        name,
        new Set([DEFAULT_CLAUDE_INSTANCE_ID, ...Object.keys(input.providerInstances)]),
      ),
    );
  const current: ProviderInstanceConfig = Object.hasOwn(input.providerInstances, instanceId)
    ? input.providerInstances[instanceId]!
    : { driver: CLAUDE_DRIVER };
  const { displayName: _displayName, config: _config, ...rest } = current;
  const {
    homePath: _homePath,
    pluginCachePath: _pluginCachePath,
    ...nextConfig
  } = configRecord(current);
  if (configDir) nextConfig.homePath = configDir;
  if (pluginCachePath) nextConfig.pluginCachePath = pluginCachePath;
  const instance: ProviderInstanceConfig = {
    ...rest,
    ...(adding ? { enabled: true } : {}),
    ...(name ? { displayName: name } : {}),
    ...(Object.keys(nextConfig).length > 0 ? { config: nextConfig } : {}),
  };
  return {
    mutation: { operation: adding ? "create" : "upsert", instanceId, instance },
  };
}
