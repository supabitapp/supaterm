import type { ModelPreferences } from "@supaterm/contracts/settings";
import type { McpServerName, McpServerProjectOverride } from "@supaterm/contracts/agentTools";
import type { ProjectId } from "@supaterm/contracts/baseSchemas";
import {
  DEFAULT_MODEL_BY_PROVIDER,
  DEFAULT_TEXT_GENERATION_MODEL,
  DEFAULT_TEXT_GENERATION_MODEL_BY_PROVIDER,
} from "@supaterm/contracts/model";
import type { ModelSelection } from "@supaterm/contracts/modelSelection";
import {
  defaultInstanceIdForDriver,
  ProviderDriverKind,
  ProviderInstanceId,
} from "@supaterm/contracts/providerInstance";
import {
  isProviderAvailable,
  isProviderTextGenerationCapable,
  isProviderReviewGuideCapable,
  type ServerProvider,
} from "@supaterm/contracts/server";
import {
  codexMcpToolApprovalKey,
  resolveProjectProviderInstanceEnabled,
  resolveReportedProviderEnabled,
  ProjectSettingsOverrides,
  ServerSettings,
  ServerSettingsPatch,
  type ProjectScopedServerSettingKey,
  type ProjectSettingsOverridesPatchEntry,
} from "@supaterm/contracts/settings";
import * as Option from "effect/Option";
import * as Predicate from "effect/Predicate";
import * as Schema from "effect/Schema";
import * as Struct from "effect/Struct";
import { deepMerge } from "./Struct.ts";
import { fromLenientJson } from "./schemaJson.ts";
import { createModelSelection, readCustomModelEntries } from "./model.ts";
import {
  getBackgroundActivityBaseProfile,
  normalizeBackgroundActivitySettings,
} from "./backgroundActivitySettings.ts";

// Only observability: a value the server migrates on load elsewhere in the file must not drop it.
const ServerObservabilitySettingsJson = fromLenientJson(
  Schema.Struct({ observability: ServerSettings.fields.observability }),
);
const decodeServerObservabilitySettingsJson = Schema.decodeUnknownOption(
  ServerObservabilitySettingsJson,
);

export function isModelSelectionProviderEnabled(
  settings: ServerSettings,
  selection: ModelSelection,
): boolean {
  return resolveProjectProviderInstanceEnabled(settings, null, selection.instanceId);
}

/** What the server reports outranks this version's settings rules, when it reports the provider. */
export function isInstanceEnabled(
  settings: ServerSettings,
  providers: ReadonlyArray<ServerProvider> | undefined,
  projectId: ProjectId | null,
  instanceId: ProviderInstanceId,
): boolean {
  const provider = providers?.find((candidate) => candidate.instanceId === instanceId);
  return provider
    ? resolveReportedProviderEnabled(settings, projectId, provider)
    : resolveProjectProviderInstanceEnabled(settings, projectId, instanceId);
}

const TEXT_GENERATION_FALLBACK_DRIVERS = [
  "codex",
  "claudeAgent",
  "cursor",
  "muse",
  "pi",
  "opencode",
  "githubCopilot",
  "antigravity",
].map((driver) => ProviderDriverKind.make(driver));

/** Configured instances come after every default instance, so they only win when no default qualifies. */
export function fallbackTextGenerationModelSelection(
  providerInstances: ServerSettings["providerInstances"],
  isEnabled: (instanceId: ProviderInstanceId, driver: ProviderDriverKind, model: string) => boolean,
  options?: { readonly defaultModelSelection?: ModelSelection | null },
): ModelSelection | null {
  const threadDefault = options?.defaultModelSelection;
  // The thread default's custom model wins on its instance; the driver default still serves when that model is unusable.
  const selectionsFor = (instanceId: ProviderInstanceId, driver: ProviderDriverKind) => {
    const instance = providerInstances[instanceId];
    if (instance && instance.driver !== driver) return [];
    const config = instance?.config as { customModels?: unknown } | undefined;
    const driverDefault = { instanceId, model: defaultTextGenerationModel(driver) };
    return threadDefault?.instanceId === instanceId &&
      readCustomModelEntries(config?.customModels).some(
        (entry) => entry.slug === threadDefault.model,
      )
      ? [threadDefault, driverDefault]
      : [driverDefault];
  };
  const candidates = [
    ...TEXT_GENERATION_FALLBACK_DRIVERS.map(
      (driver) => [defaultInstanceIdForDriver(driver), driver] as const,
    ),
    ...Object.entries(providerInstances).flatMap(([instanceId, instance]) =>
      TEXT_GENERATION_FALLBACK_DRIVERS.includes(instance.driver)
        ? [[ProviderInstanceId.make(instanceId), instance.driver] as const]
        : [],
    ),
  ];
  for (const [instanceId, driver] of candidates) {
    for (const selection of selectionsFor(instanceId, driver)) {
      if (isEnabled(instanceId, driver, selection.model)) return selection;
    }
  }
  return null;
}

function defaultTextGenerationModel(driver: ProviderDriverKind): string {
  return (
    DEFAULT_TEXT_GENERATION_MODEL_BY_PROVIDER[driver] ??
    DEFAULT_MODEL_BY_PROVIDER[driver] ??
    DEFAULT_TEXT_GENERATION_MODEL
  );
}

function isTextGenerationTargetUsable(
  providers: ReadonlyArray<ServerProvider> | undefined,
  instanceId: ProviderInstanceId,
): boolean {
  if (providers === undefined) return true;
  const provider = providers.find((candidate) => candidate.instanceId === instanceId);
  return (
    provider?.enabled === true &&
    isProviderAvailable(provider) &&
    isProviderTextGenerationCapable(provider)
  );
}

export function resolveSourceControlWriterModelSelection(
  settings: ServerSettings,
  providers: ReadonlyArray<ServerProvider> | undefined,
  projectId: ProjectId | null,
): ModelSelection {
  const selection = settings.sourceControlWriterModelSelection;
  return selection &&
    isInstanceEnabled(settings, providers, projectId, selection.instanceId) &&
    isTextGenerationTargetUsable(providers, selection.instanceId)
    ? selection
    : settings.textGenerationModelSelection;
}

export function resolveReviewGuideModelSelection(
  settings: ServerSettings,
  providers: ReadonlyArray<ServerProvider> | undefined,
  projectId: ProjectId | null,
): ModelSelection {
  const preferences = [
    settings.reviewGuideModelSelection,
    resolveSourceControlWriterModelSelection(settings, providers, projectId),
    settings.textGenerationModelSelection,
  ];
  for (const selection of preferences) {
    if (!selection || !isInstanceEnabled(settings, providers, projectId, selection.instanceId))
      continue;
    const provider = providers?.find((candidate) => candidate.instanceId === selection.instanceId);
    if (
      providers === undefined ||
      (provider && isProviderAvailable(provider) && isProviderReviewGuideCapable(provider))
    )
      return selection;
  }
  const fallback = providers?.find(
    (provider) =>
      resolveReportedProviderEnabled(settings, projectId, provider) &&
      isProviderAvailable(provider) &&
      isProviderReviewGuideCapable(provider) &&
      provider.models.length > 0,
  );
  if (fallback) {
    const model = fallback.models.find((candidate) => candidate.isDefault) ?? fallback.models[0]!;
    return createModelSelection(fallback.instanceId, model.slug);
  }
  return resolveSourceControlWriterModelSelection(settings, providers, projectId);
}

/** Transcript cleanup follows the text generation model unless its own usable model is set. */
export function resolveSpeechPostProcessingModelSelection(
  settings: ServerSettings,
  providers?: ReadonlyArray<ServerProvider>,
): ModelSelection {
  const selection = settings.speechPostProcessingModelSelection;
  return selection &&
    isInstanceEnabled(settings, providers, null, selection.instanceId) &&
    isTextGenerationTargetUsable(providers, selection.instanceId)
    ? selection
    : settings.textGenerationModelSelection;
}

export interface PersistedServerObservabilitySettings {
  readonly otlpTracesUrl: string | undefined;
  readonly otlpMetricsUrl: string | undefined;
  readonly otlpLogsUrl: string | undefined;
}

function normalizePersistedServerSettingString(
  value: string | null | undefined,
): string | undefined {
  const trimmed = value?.trim();
  return trimmed && trimmed.length > 0 ? trimmed : undefined;
}

function extractPersistedServerObservabilitySettings(input: {
  readonly observability?: {
    readonly otlpTracesUrl?: string;
    readonly otlpMetricsUrl?: string;
    readonly otlpLogsUrl?: string;
  };
}): PersistedServerObservabilitySettings {
  return {
    otlpTracesUrl: normalizePersistedServerSettingString(input.observability?.otlpTracesUrl),
    otlpMetricsUrl: normalizePersistedServerSettingString(input.observability?.otlpMetricsUrl),
    otlpLogsUrl: normalizePersistedServerSettingString(input.observability?.otlpLogsUrl),
  };
}

export function parsePersistedServerObservabilitySettings(
  raw: string,
): PersistedServerObservabilitySettings {
  const decoded = decodeServerObservabilitySettingsJson(raw);
  if (Option.isSome(decoded)) {
    return extractPersistedServerObservabilitySettings(decoded.value);
  }
  return { otlpTracesUrl: undefined, otlpMetricsUrl: undefined, otlpLogsUrl: undefined };
}

function shouldReplaceTextGenerationModelSelection(
  patch: ServerSettingsPatch["textGenerationModelSelection"] | undefined,
): boolean {
  return Boolean(patch && (patch.instanceId !== undefined || patch.model !== undefined));
}

function mergeModelSelectionOptionsById(input: {
  current: ReadonlyArray<{ readonly id: string; readonly value: string | boolean }> | undefined;
  patch: ReadonlyArray<{ readonly id: string; readonly value: string | boolean }> | undefined;
}): Array<{ id: string; value: string | boolean }> | undefined {
  if (input.patch === undefined) {
    return input.current ? [...input.current] : undefined;
  }
  if (input.patch.length === 0) {
    return undefined;
  }

  const merged = new Map((input.current ?? []).map((selection) => [selection.id, selection.value]));
  for (const selection of input.patch) {
    merged.set(selection.id, selection.value);
  }
  return [...merged.entries()].map(([id, value]) => ({ id, value }));
}

const normalizedEntries = (record: unknown): Record<string, unknown> =>
  Object.fromEntries(
    Object.entries(Predicate.isObject(record) ? record : {}).map(([key, value]) => [
      key.trim().toLowerCase(),
      value,
    ]),
  );

function mergeSettingsEntries<Value>(
  current: Readonly<Record<string, Value>>,
  patch: Readonly<Record<string, Value | null>>,
): Record<string, Value> {
  const next = new Map(Object.entries(current));
  for (const [id, config] of Object.entries(patch)) {
    if (config === null) {
      next.delete(id);
    } else {
      next.set(id, config);
    }
  }
  return Object.fromEntries(next);
}

function mergeLegacyGitHubHosts(saved: unknown, incoming: unknown) {
  const hosts = new Map<string, Record<string, unknown>>();
  for (const [host, choice] of Object.entries(normalizedEntries(incoming))) {
    if (!Predicate.isObject(choice)) continue;
    const defaults = Struct.omit(choice, ["owners", "repositories"]);
    if (Object.keys(defaults).length > 0) hosts.set(host, defaults);
  }
  for (const [host, choice] of Object.entries(normalizedEntries(saved))) {
    if (!Predicate.isObject(choice)) continue;
    const rules = Struct.pick(choice, ["owners", "repositories"]);
    if (Object.keys(rules).length > 0) hosts.set(host, { ...hosts.get(host), ...rules });
  }
  return Object.fromEntries(hosts);
}

function updateGitHubHostAccountSettings(
  sourceControlHosts: ServerSettings["sourceControlHosts"],
  { host, enabled, account, rule }: NonNullable<ServerSettingsPatch["updateGitHubHostAccount"]>,
): ServerSettings["sourceControlHosts"] {
  const github = sourceControlHosts.github;
  const hosts = normalizedEntries(github?.hosts);
  const key = host.trim().toLowerCase();
  const stored = Object.hasOwn(hosts, key) ? hosts[key] : undefined;
  const choice: Record<string, unknown> = Predicate.isObject(stored) ? { ...stored } : {};
  if (enabled !== undefined) choice.enabled = enabled;
  if (account === null) delete choice.account;
  else if (account !== undefined) choice.account = account;
  if (rule !== undefined) {
    const field = rule.kind === "owner" ? "owners" : "repositories";
    const rules = mergeSettingsEntries<unknown>(normalizedEntries(choice[field]), {
      [rule.name.trim().toLowerCase()]: rule.account,
    });
    if (Object.keys(rules).length === 0) delete choice[field];
    else choice[field] = rules;
  }
  const usesDefaults = Object.keys(choice).every(
    (field) => field === "enabled" && choice.enabled === true,
  );
  if (usesDefaults && stored === undefined) return sourceControlHosts;
  return {
    ...sourceControlHosts,
    github: {
      ...github,
      hosts: mergeSettingsEntries<unknown>(hosts, { [key]: usesDefaults ? null : choice }),
    },
  };
}

const knownProjectOverrideKeys = new Set(Object.keys(ProjectSettingsOverrides.fields));

function pickOverrideKeys(entry: Readonly<Record<string, unknown>> | undefined, known: boolean) {
  return Object.fromEntries(
    Object.entries(entry ?? {}).filter(([key]) => knownProjectOverrideKeys.has(key) === known),
  );
}

/** Override keys added after clients already round-tripped a project's whole entry. */
const OVERRIDE_KEYS_OLDER_CLIENTS_OMIT = [
  "providerInstances",
  "reviewGuideModelSelection",
  "reviewGuideInstructions",
  "threadTitleInstructions",
  "sidebarAutoMarkDoneKeepPullRequests",
  "speechProjectCustomWords",
  "mcpServers",
  "disabledSkills",
  "disabledFileScripts",
] as const;

function withStoredWorktreeRules(
  incoming: NonNullable<ProjectSettingsOverridesPatchEntry["worktreeCleanup"]> | null,
  stored: ProjectSettingsOverrides["worktreeCleanup"],
): NonNullable<ProjectSettingsOverrides["worktreeCleanup"]> | null {
  if (incoming === null || incoming.mode === "off") return incoming;
  const storedRules = stored?.mode === "custom" ? stored.rules : undefined;
  const worktreeKeepWhen =
    incoming.rules.worktreeKeepWhen ?? storedRules?.worktreeKeepWhen ?? "uncommitted-changes";
  const worktreeDoneAfterDays =
    incoming.rules.worktreeDoneAfterDays === undefined
      ? (storedRules?.worktreeDoneAfterDays ?? null)
      : incoming.rules.worktreeDoneAfterDays;
  return { mode: "custom", rules: { ...incoming.rules, worktreeKeepWhen, worktreeDoneAfterDays } };
}

/**
 * Entries otherwise replace whole, but a client built before a later key sends
 * entries that never mention it, and a whole replace would wipe it. An omitted
 * such key keeps what is stored; clearing one takes `providerInstances: {}` or
 * listing the key in `removals`.
 */
function mergeProjectSettingsOverridesPatch(
  current: Readonly<Record<string, ProjectSettingsOverrides>>,
  patch: Readonly<Record<string, ProjectSettingsOverridesPatchEntry | null>>,
  removals: Readonly<Record<string, ReadonlyArray<ProjectScopedServerSettingKey>>>,
): Record<string, ProjectSettingsOverrides> {
  const next = new Map(Object.entries(current));
  for (const [projectId, entry] of Object.entries(patch)) {
    if (entry === null) {
      next.delete(projectId);
      continue;
    }
    const stored = current[projectId];
    const { worktreeCleanup, ...rest } = entry;
    next.set(projectId, {
      // Preserve downgraded storage, but reject new unknown writes so clients can detect unsupported settings.
      ...pickOverrideKeys(stored, false),
      ...(stored === undefined ? {} : Struct.pick(stored, OVERRIDE_KEYS_OLDER_CLIENTS_OMIT)),
      ...pickOverrideKeys(rest, true),
      ...(worktreeCleanup === undefined
        ? {}
        : {
            worktreeCleanup: withStoredWorktreeRules(worktreeCleanup, stored?.worktreeCleanup),
          }),
    });
  }
  for (const [projectId, keys] of Object.entries(removals)) {
    const entry = next.get(projectId);
    if (entry !== undefined) next.set(projectId, Struct.omit(entry, keys));
  }
  return Object.fromEntries(next);
}

/**
 * `settings` with one server in a project's overrides set, or removed with `null`; the rest is kept.
 * A server saved without a startup choice keeps its stored one, which a policy lock hides from callers.
 */
export function setProjectMcpServer(
  settings: ServerSettings,
  projectId: ProjectId,
  name: McpServerName,
  server: McpServerProjectOverride | null,
): ServerSettings {
  const entry = settings.projectSettingsOverrides[projectId];
  if (server === null && !Object.hasOwn(entry?.mcpServers ?? {}, name)) return settings;
  const { [name]: replaced, ...others } = entry?.mcpServers ?? {};
  const kept =
    server?.transport && server.eager === undefined && replaced?.eager !== undefined
      ? { ...server, eager: replaced.eager }
      : server;
  return {
    ...settings,
    projectSettingsOverrides: {
      ...settings.projectSettingsOverrides,
      [projectId]: {
        ...entry,
        mcpServers: kept === null ? others : { ...others, [name]: kept },
      },
    },
  };
}

function setMembership(names: readonly string[], name: string, include: boolean) {
  if (names.includes(name) === include) return names;
  return include ? [...names, name] : names.filter((entry) => entry !== name);
}

export function applyServerSettingsPatch(
  current: ServerSettings,
  patch: ServerSettingsPatch,
): ServerSettings {
  const selectionPatch = patch.textGenerationModelSelection;
  const {
    setModelFavorites,
    setModelsHidden,
    setProviderModelOrder,
    providerModelPreferences,
    automaticGitFetchInterval,
    providerHealthRefreshInterval,
    backgroundActivityProfile,
    backgroundActivity,
    worktreeCleanup: worktreeCleanupPatch,
    usageLimitSources: usageLimitSourcesPatch,
    sourceControlHosts: hostSettingsPatch,
    updateGitHubHostAccount,
    usagePriceOverrides: usagePriceOverridesPatch,
    usageModelAliases: usageModelAliasesPatch,
    secretProviders: secretProvidersPatch,
    mcpServers: mcpServersPatch,
    removeProjectMcpServer,
    setProjectMcpServer: projectMcpServer,
    setAgentMcpServerOff,
    setMcpServerEager,
    rememberCodexMcpToolApproval,
    revokeCodexMcpToolApprovals,
    dismissMcpSignIn,
    restoreMcpSignIn,
    // Entry replacement: deepMerge would keep keys the client meant to clear.
    projectSettingsOverrides: projectSettingsOverridesPatch,
    projectSettingsOverrideRemovals,
    nextPromptSuggestionsEnabled,
    ...patchForMerge
  } = patch;
  let codexMcpToolApprovals = current.codexMcpToolApprovals;
  if (rememberCodexMcpToolApproval !== undefined) {
    const key = codexMcpToolApprovalKey(rememberCodexMcpToolApproval);
    if (!codexMcpToolApprovals.some((approval) => codexMcpToolApprovalKey(approval) === key)) {
      codexMcpToolApprovals = [...codexMcpToolApprovals, rememberCodexMcpToolApproval];
    }
  }
  if (revokeCodexMcpToolApprovals !== undefined) {
    const revoked = new Set(revokeCodexMcpToolApprovals.map(codexMcpToolApprovalKey));
    codexMcpToolApprovals = codexMcpToolApprovals.filter(
      (approval) => !revoked.has(codexMcpToolApprovalKey(approval)),
    );
  }
  let dismissedMcpSignIns = current.dismissedMcpSignIns;
  if (dismissMcpSignIn !== undefined && !dismissedMcpSignIns.includes(dismissMcpSignIn)) {
    dismissedMcpSignIns = [...dismissedMcpSignIns, dismissMcpSignIn];
  }
  if (restoreMcpSignIn !== undefined) {
    dismissedMcpSignIns = dismissedMcpSignIns.filter((name) => name !== restoreMcpSignIn);
  }
  const currentBackgroundActivity = normalizeBackgroundActivitySettings(current.backgroundActivity);
  const backgroundActivityPatch =
    backgroundActivityProfile !== undefined
      ? {
          schemaVersion: 1 as const,
          profile:
            automaticGitFetchInterval !== undefined || providerHealthRefreshInterval !== undefined
              ? ("custom" as const)
              : backgroundActivityProfile,
          ...(automaticGitFetchInterval !== undefined || providerHealthRefreshInterval !== undefined
            ? { baseProfile: backgroundActivityProfile }
            : {}),
          overrides: {
            ...(automaticGitFetchInterval !== undefined ? { automaticGitFetchInterval } : {}),
            ...(providerHealthRefreshInterval !== undefined
              ? { providerHealthRefreshInterval }
              : {}),
          },
        }
      : automaticGitFetchInterval !== undefined || providerHealthRefreshInterval !== undefined
        ? {
            schemaVersion: 1 as const,
            profile: "custom" as const,
            baseProfile: getBackgroundActivityBaseProfile(currentBackgroundActivity),
            overrides: {
              ...(currentBackgroundActivity.profile === "custom"
                ? currentBackgroundActivity.overrides
                : {}),
              ...(automaticGitFetchInterval !== undefined ? { automaticGitFetchInterval } : {}),
              ...(providerHealthRefreshInterval !== undefined
                ? { providerHealthRefreshInterval }
                : {}),
            },
          }
        : undefined;
  const initialFavorites = patch.favorites ?? current.favorites;
  let favorites = initialFavorites;
  if (setModelFavorites !== undefined) {
    let edited = [...initialFavorites];
    for (const change of setModelFavorites) {
      const matches = (favorite: ModelPreferences["favorites"][number]) =>
        favorite.provider === change.provider && favorite.model === change.model;
      if (!change.favorite) {
        edited = edited.filter((favorite) => !matches(favorite));
      } else if (!edited.some(matches)) {
        edited.push({ provider: change.provider, model: change.model });
      }
    }
    favorites = edited;
  }
  const initialModelPreferences = providerModelPreferences ?? current.providerModelPreferences;
  let nextModelPreferences = initialModelPreferences;
  if ((setModelsHidden?.length ?? 0) > 0 || setProviderModelOrder !== undefined) {
    const edited: Record<
      ProviderInstanceId,
      ModelPreferences["providerModelPreferences"][ProviderInstanceId]
    > = { ...initialModelPreferences };
    const preferencesOf = (provider: ProviderInstanceId) =>
      (Object.hasOwn(edited, provider) ? edited[provider] : undefined) ?? {
        hiddenModels: [],
        modelOrder: [],
      };
    for (const change of setModelsHidden ?? []) {
      const preferences = preferencesOf(change.provider);
      const hiddenModels = preferences.hiddenModels.filter((model) => model !== change.model);
      if (change.hidden) hiddenModels.push(change.model);
      edited[change.provider] = { ...preferences, hiddenModels };
    }
    if (setProviderModelOrder !== undefined) {
      const preferences = preferencesOf(setProviderModelOrder.provider);
      edited[setProviderModelOrder.provider] = {
        ...preferences,
        modelOrder: [...setProviderModelOrder.modelOrder],
      };
    }
    nextModelPreferences = edited;
  }
  const next = deepMerge(
    current,
    patchForMerge.promptSuggestionsEnabled === undefined &&
      nextPromptSuggestionsEnabled !== undefined
      ? { ...patchForMerge, promptSuggestionsEnabled: nextPromptSuggestionsEnabled }
      : patchForMerge,
  );
  const nextWithReplacementsBase = {
    ...next,
    threadSearchSort:
      current.threadSearchSort &&
      patch.threadSearchSort &&
      current.threadSearchSort.changedAt > patch.threadSearchSort.changedAt
        ? current.threadSearchSort
        : next.threadSearchSort,
    disabledAgentMcpServers: setAgentMcpServerOff
      ? setMembership(
          next.disabledAgentMcpServers,
          setAgentMcpServerOff.name,
          setAgentMcpServerOff.off,
        )
      : next.disabledAgentMcpServers,
    eagerMcpServers: setMcpServerEager
      ? setMembership(next.eagerMcpServers, setMcpServerEager.name, setMcpServerEager.eager)
      : next.eagerMcpServers,
    favorites,
    providerModelPreferences: nextModelPreferences,
    ...(worktreeCleanupPatch === undefined
      ? {}
      : {
          worktreeCleanup:
            worktreeCleanupPatch?.mode === "custom"
              ? {
                  mode: "custom" as const,
                  rules: {
                    worktreeKeepWhen: next.storageCleanup.worktreeKeepWhen,
                    worktreeAfterDays: next.storageCleanup.worktreeAfterDays,
                    worktreeDoneAfterDays: next.storageCleanup.worktreeDoneAfterDays,
                    worktreeOnMerge: next.storageCleanup.worktreeOnMerge,
                    worktreeOnDelete: next.storageCleanup.worktreeOnDelete,
                    worktreeUnchanged: next.storageCleanup.worktreeUnchanged,
                    ...(current.worktreeCleanup?.mode === "custom"
                      ? current.worktreeCleanup.rules
                      : {}),
                    ...worktreeCleanupPatch.rules,
                  },
                }
              : worktreeCleanupPatch,
        }),
    ...(backgroundActivity !== undefined
      ? {
          backgroundActivity: {
            ...deepMerge(currentBackgroundActivity, backgroundActivity),
            ...(backgroundActivity.overrides !== undefined
              ? { overrides: backgroundActivity.overrides }
              : {}),
          },
        }
      : { backgroundActivity: currentBackgroundActivity }),
    ...(backgroundActivity === undefined && backgroundActivityPatch !== undefined
      ? { backgroundActivity: backgroundActivityPatch }
      : {}),
    ...(patch.providerInstances !== undefined
      ? { providerInstances: patch.providerInstances }
      : {}),
    // A set layout replaces the old one whole, so `{}` restores the stock layout.
    ...(patch.defaultSidebarRowLayout !== undefined
      ? { defaultSidebarRowLayout: patch.defaultSidebarRowLayout }
      : {}),
    ...(patch.worktreesDirectory !== undefined &&
    patch.worktreesDirectory !== current.worktreesDirectory
      ? {
          previousWorktreesDirectories: [
            ...current.previousWorktreesDirectories.filter(
              (directory) => directory !== patch.worktreesDirectory,
            ),
            ...(current.worktreesDirectory !== "" &&
            !current.previousWorktreesDirectories.includes(current.worktreesDirectory)
              ? [current.worktreesDirectory]
              : []),
          ],
        }
      : {}),
    // Per host, a patched field replaces the saved one: deepMerge would keep a cleared account pin.
    ...(hostSettingsPatch !== undefined
      ? {
          sourceControlHosts: {
            ...current.sourceControlHosts,
            ...Object.fromEntries(
              Object.entries(hostSettingsPatch).map(([kind, fields]) => {
                const saved = current.sourceControlHosts[kind];
                return [
                  kind,
                  {
                    ...saved,
                    ...fields,
                    ...(kind === "github" && Predicate.isObject(fields.hosts)
                      ? { hosts: mergeLegacyGitHubHosts(saved?.hosts, fields.hosts) }
                      : {}),
                    // Older clients send the whole token map; a host missing from it keeps its saved
                    // token. An empty map still clears them all.
                    ...(Predicate.isObject(fields.tokens) && Object.keys(fields.tokens).length > 0
                      ? {
                          tokens: {
                            ...normalizedEntries(saved?.tokens),
                            ...normalizedEntries(fields.tokens),
                          },
                        }
                      : {}),
                  },
                ];
              }),
            ),
          },
        }
      : {}),
    ...(projectSettingsOverridesPatch !== undefined || projectSettingsOverrideRemovals !== undefined
      ? {
          projectSettingsOverrides: Object.fromEntries(
            Object.entries(
              mergeProjectSettingsOverridesPatch(
                current.projectSettingsOverrides,
                projectSettingsOverridesPatch ?? {},
                projectSettingsOverrideRemovals ?? {},
              ),
            ).filter(([, entry]) => Object.keys(entry).length > 0),
          ),
        }
      : {}),
    ...(patch.defaultModelSelection !== undefined
      ? { defaultModelSelection: patch.defaultModelSelection }
      : {}),
    ...(patch.fallbackModelSelection !== undefined
      ? { fallbackModelSelection: patch.fallbackModelSelection }
      : {}),
    ...(patch.speechPostProcessingModelSelection !== undefined
      ? { speechPostProcessingModelSelection: patch.speechPostProcessingModelSelection }
      : {}),
    ...(patch.defaultProjectScripts !== undefined
      ? { defaultProjectScripts: patch.defaultProjectScripts }
      : {}),
    ...(usageLimitSourcesPatch !== undefined
      ? {
          usageLimitSources: mergeSettingsEntries(
            current.usageLimitSources,
            usageLimitSourcesPatch,
          ),
        }
      : {}),
    ...(usagePriceOverridesPatch !== undefined
      ? {
          usagePriceOverrides: mergeSettingsEntries(
            current.usagePriceOverrides,
            usagePriceOverridesPatch,
          ),
        }
      : {}),
    ...(usageModelAliasesPatch !== undefined
      ? {
          usageModelAliases: mergeSettingsEntries(
            current.usageModelAliases,
            usageModelAliasesPatch,
          ),
        }
      : {}),
    ...(mcpServersPatch !== undefined
      ? { mcpServers: mergeSettingsEntries(current.mcpServers, mcpServersPatch) }
      : {}),
    ...(patch.disabledSkills !== undefined ? { disabledSkills: patch.disabledSkills } : {}),
    ...(secretProvidersPatch !== undefined
      ? { secretProviders: mergeSettingsEntries(current.secretProviders, secretProvidersPatch) }
      : {}),
    ...(patch.sourceControlWriterModelSelection !== undefined
      ? { sourceControlWriterModelSelection: patch.sourceControlWriterModelSelection }
      : {}),
    ...(patch.reviewGuideModelSelection !== undefined
      ? { reviewGuideModelSelection: patch.reviewGuideModelSelection }
      : {}),
  };
  const normalizedBackgroundActivity = normalizeBackgroundActivitySettings(
    nextWithReplacementsBase.backgroundActivity,
  );
  const updated = {
    ...nextWithReplacementsBase,
    ...(updateGitHubHostAccount === undefined
      ? {}
      : {
          sourceControlHosts: updateGitHubHostAccountSettings(
            nextWithReplacementsBase.sourceControlHosts,
            updateGitHubHostAccount,
          ),
        }),
    codexMcpToolApprovals,
    dismissedMcpSignIns,
    backgroundActivity: normalizedBackgroundActivity,
  };
  const projectServer =
    projectMcpServer ?? (removeProjectMcpServer && { ...removeProjectMcpServer, server: null });
  const nextWithReplacements = projectServer
    ? setProjectMcpServer(
        updated,
        projectServer.projectId,
        projectServer.name,
        projectServer.server,
      )
    : updated;
  if (!selectionPatch) {
    return nextWithReplacements;
  }

  const instanceId = selectionPatch.instanceId ?? current.textGenerationModelSelection.instanceId;
  const model = selectionPatch.model ?? current.textGenerationModelSelection.model;
  const options = shouldReplaceTextGenerationModelSelection(selectionPatch)
    ? selectionPatch.options
    : mergeModelSelectionOptionsById({
        current: current.textGenerationModelSelection.options,
        patch: selectionPatch.options,
      });

  return {
    ...nextWithReplacements,
    textGenerationModelSelection: createModelSelection(instanceId, model, options),
  };
}

type ModelFavorite = ModelPreferences["favorites"][number];
type FavoriteCatalog = ReadonlyArray<Pick<ServerProvider, "instanceId" | "models">>;

// A provider's model list is replaced, never changed, so each list is indexed once.
const slugsByModelName = new WeakMap<ServerProvider["models"], Map<string, string>>();

/**
 * The catalog slug of the row a saved favorite sits on. Older mobile builds saved a favorite
 * under an alias of its model, such as Antigravity's default. An exact slug wins over an alias,
 * and a model the instance does not list keeps its saved name.
 */
export function resolveModelFavoriteSlug(
  providers: FavoriteCatalog,
  favorite: ModelFavorite,
): string {
  const models = providers.find((provider) => provider.instanceId === favorite.provider)?.models;
  if (!models) return favorite.model;
  let slugs = slugsByModelName.get(models);
  if (!slugs) {
    slugs = new Map();
    for (const model of models) {
      for (const alias of model.aliases ?? []) {
        if (!slugs.has(alias)) slugs.set(alias, model.slug);
      }
    }
    for (const model of models) slugs.set(model.slug, model.slug);
    slugsByModelName.set(models, slugs);
  }
  return slugs.get(favorite.model) ?? favorite.model;
}

/**
 * The `setModelFavorites` changes that star or unstar the catalog row `row.model`. A star saves
 * the slug. An unstar also names each saved alias of the row, because the server removes by exact
 * model.
 */
export function modelFavoriteChanges(
  providers: FavoriteCatalog,
  favorites: ReadonlyArray<ModelFavorite>,
  row: ModelFavorite,
  favorite: boolean,
): NonNullable<ServerSettingsPatch["setModelFavorites"]> {
  const saved = favorite
    ? []
    : favorites.flatMap((candidate) =>
        candidate.provider === row.provider &&
        resolveModelFavoriteSlug(providers, candidate) === row.model
          ? [candidate.model]
          : [],
      );
  return [...new Set([row.model, ...saved])].map((model) => ({
    provider: row.provider,
    model,
    favorite,
  }));
}
