import {
  ENVIRONMENT_NAME_MAX_LENGTH,
  ThreadEnvMode,
  WorktreeSubmodules,
} from "@supaterm/contracts/environment";
import { RuntimeMode } from "@supaterm/contracts/providerPolicy";
import { PullRequestMergeMethod } from "@supaterm/contracts/pullRequest";
import {
  MAX_IROH_LOOKUP_URL_LENGTH,
  MAX_IROH_RELAY_URL_LENGTH,
  MAX_IROH_RELAY_URLS,
  normalizeIrohRelayUrl,
} from "@supaterm/contracts/relay";
import {
  BranchNamingMode,
  ResponseStreamingMode,
  ServerSettingsPatch,
} from "@supaterm/contracts/settings";
import { resolveWorktreeSupatermHome } from "@supaterm/shared/devHome";
import { fromJsonStringPretty } from "@supaterm/shared/schemaJson";
import { applyServerSettingsPatch } from "@supaterm/shared/serverSettings";
import { isProcessAlive, readPersistedServerRuntimeState } from "../serverRuntimeState.ts";
import { readLegacyPromptSuggestions } from "../serverSettings.ts";
import * as Config from "effect/Config";
import * as Console from "effect/Console";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as Argument from "effect/cli/Argument";
import * as Command from "effect/cli/Command";
import * as Flag from "effect/cli/Flag";

import { baseDirFlag } from "./config.ts";
import { jsonFlag, printJson } from "./json.ts";
import {
  classifyManagedSetting,
  editSettingsObject,
  readSettingsObject,
  resolveSettingsPaths,
  vetManagedSettingWrite,
} from "./settingsFile.ts";
import { readInstalledPolicy } from "./policy.ts";

const BOOLEAN_SETTING = { kind: "boolean", expected: "true or false" } as const;
const STRING_SETTING = { kind: "string", expected: "a string" } as const;
const SETTABLE_SETTINGS = {
  environmentName: {
    kind: "string",
    expected: `a name of up to ${ENVIRONMENT_NAME_MAX_LENGTH} characters, or "" for the machine name`,
  },
  publicRelayEnabled: BOOLEAN_SETTING,
  irohLookupUrl: {
    kind: "string",
    expected: `an HTTP or HTTPS pkarr URL of at most ${MAX_IROH_LOOKUP_URL_LENGTH} characters without credentials, query, or fragment, or "" for the default`,
  },
  irohRelayUrls: {
    kind: "relay-url-list",
    expected: `up to ${MAX_IROH_RELAY_URLS} http:// or https:// URLs of at most ${MAX_IROH_RELAY_URL_LENGTH} characters, separated by commas, or "" for the default ones`,
  },
  responseStreamingMode: { kind: "string", expected: ResponseStreamingMode.literals.join(" | ") },
  enableProviderUpdateChecks: BOOLEAN_SETTING,
  promptSuggestionsEnabled: BOOLEAN_SETTING,
  continueThreadsAfterServerUpdate: BOOLEAN_SETTING,
  enableAgentBrowserAccess: BOOLEAN_SETTING,
  defaultAutoPull: BOOLEAN_SETTING,
  defaultRuntimeMode: { kind: "string", expected: RuntimeMode.literals.join(" | ") },
  enableAgentDeviceAccess: BOOLEAN_SETTING,
  enableDeviceSupport: BOOLEAN_SETTING,
  sidebarAutoMarkDoneAfterDays: {
    kind: "number-or-null",
    expected: "a number from 1 to 90 or null",
  },
  sidebarAutoMarkDoneOnMerge: BOOLEAN_SETTING,
  sidebarAutoMarkDoneKeepPullRequests: BOOLEAN_SETTING,
  autoResumeLimitedThreads: BOOLEAN_SETTING,
  snoozeLimitedThreads: BOOLEAN_SETTING,
  defaultThreadEnvMode: {
    kind: "string-or-null",
    expected: [...ThreadEnvMode.literals, "null"].join(" | "),
  },
  newWorktreesStartFromOrigin: BOOLEAN_SETTING,
  worktreeSubmodules: {
    kind: "string-or-null",
    expected: [...WorktreeSubmodules.literals, "null"].join(" | "),
  },
  addProjectBaseDirectory: STRING_SETTING,
  branchNamingMode: { kind: "string", expected: BranchNamingMode.literals.join(" | ") },
  branchNamePrefix: STRING_SETTING,
  branchNamePrefixFromRepository: BOOLEAN_SETTING,
  branchNameInstructions: STRING_SETTING,
  threadTitleInstructions: STRING_SETTING,
  removeAgentCreditsOnMerge: BOOLEAN_SETTING,
  pullRequestMergeMethod: {
    kind: "string-or-null",
    expected: [...PullRequestMergeMethod.literals, "null"].join(" | "),
  },
} as const satisfies Partial<
  Record<
    keyof ServerSettingsPatch,
    {
      readonly kind: "boolean" | "number-or-null" | "relay-url-list" | "string" | "string-or-null";
      readonly expected: string;
    }
  >
>;

type SettingName = keyof typeof SETTABLE_SETTINGS;

const encodeValueJson = Schema.encodeEffect(fromJsonStringPretty(Schema.Unknown));
const decodeServerSettingsPatch = Schema.decodeUnknownEffect(ServerSettingsPatch);

export class SettingsKeyUnknownError extends Schema.TaggedError<SettingsKeyUnknownError>()(
  "SettingsKeyUnknownError",
  { setting: Schema.String },
) {
  override get message(): string {
    return `Unknown setting "${this.setting}". Run \`supaterm settings list\` to see the supported settings.`;
  }
}

export class SettingsValueSyntaxError extends Schema.TaggedError<SettingsValueSyntaxError>()(
  "SettingsValueSyntaxError",
  {
    setting: Schema.String,
    value: Schema.String,
    expected: Schema.String,
    cause: Schema.optional(Schema.Defect()),
  },
) {
  override get message(): string {
    return `Invalid value for ${this.setting}: ${this.value}. Expected ${this.expected}.`;
  }
}

export const resolveSettingsPath = Effect.fnUntraced(function* (
  explicitBaseDir: Option.Option<string>,
) {
  const envHome = Option.filter(
    yield* Config.String("SUPATERM_HOME").pipe(Config.option),
    (value) => value.trim().length > 0,
  );
  const configuredBaseDir = Option.orElse(explicitBaseDir, () => envHome);
  const worktreeHome = Option.isNone(configuredBaseDir)
    ? yield* resolveWorktreeSupatermHome(process.cwd())
    : undefined;
  const selectedBaseDir = Option.orElse(configuredBaseDir, () =>
    Option.fromUndefinedOr(worktreeHome),
  );
  const paths = yield* resolveSettingsPaths(selectedBaseDir);
  if (Option.isSome(selectedBaseDir)) return paths.settingsPath;

  const developmentPaths = yield* resolveSettingsPaths(Option.none(), true);
  const runtime = yield* readPersistedServerRuntimeState(developmentPaths.serverRuntimeStatePath);
  return Option.isSome(runtime) &&
    runtime.value.devUrl !== undefined &&
    isProcessAlive(runtime.value.pid)
    ? developmentPaths.settingsPath
    : paths.settingsPath;
});

const settingNames = (): ReadonlyArray<SettingName> =>
  Object.keys(SETTABLE_SETTINGS) as Array<SettingName>;

const settingName = (value: string): SettingName | undefined =>
  Object.hasOwn(SETTABLE_SETTINGS, value) ? (value as SettingName) : undefined;

const parseValue = (setting: SettingName, raw: string): unknown => {
  const { kind } = SETTABLE_SETTINGS[setting];
  if (kind === "boolean") {
    if (raw === "true") return true;
    if (raw === "false") return false;
  } else if (kind === "number-or-null") {
    if (raw === "null") return null;
    if (raw.trim().length === 0) return undefined;
    const value = Number(raw);
    if (Number.isFinite(value)) return value;
  } else if (kind === "string-or-null") {
    if (raw === "null") return null;
    return raw;
  } else if (kind === "relay-url-list") {
    return raw
      .split(/[\s,]+/)
      .filter((entry) => entry.length > 0)
      .map((entry) => normalizeIrohRelayUrl(entry) ?? entry);
  } else {
    return raw;
  }

  return undefined;
};

const requireSettingName = (raw: string): Effect.Effect<SettingName, SettingsKeyUnknownError> => {
  const setting = settingName(raw);
  return setting === undefined
    ? Effect.fail(new SettingsKeyUnknownError({ setting: raw }))
    : Effect.succeed(setting);
};

const decodeSettingPatch = Effect.fn(function* (setting: SettingName, rawValue: string) {
  const value = parseValue(setting, rawValue);
  if (value === undefined) {
    return yield* new SettingsValueSyntaxError({
      setting,
      value: rawValue,
      expected: SETTABLE_SETTINGS[setting].expected,
    });
  }

  const patch = yield* decodeServerSettingsPatch({ [setting]: value }).pipe(
    Effect.mapError(
      (cause) =>
        new SettingsValueSyntaxError({
          setting,
          value: rawValue,
          expected: SETTABLE_SETTINGS[setting].expected,
          cause,
        }),
    ),
  );
  return patch;
});

const settingArgument = Argument.String("setting").pipe(
  Argument.withDescription("Setting name, from `supaterm settings list`."),
);

const readSetting = Effect.fnUntraced(function* (
  setting: SettingName,
  file: Readonly<Record<string, unknown>>,
  policy: Effect.Success<typeof readInstalledPolicy>,
) {
  const stored = readLegacyPromptSuggestions(file);
  const isStored = Object.hasOwn(stored, setting);
  const patch = isStored
    ? yield* decodeServerSettingsPatch({ [setting]: stored[setting] }).pipe(
        Effect.orElseSucceed(() => ({})),
      )
    : {};
  const managed = classifyManagedSetting(
    policy,
    setting,
    applyServerSettingsPatch(policy.settings.defaults, patch),
  );
  return managed._tag === "Unmanaged"
    ? { value: isStored ? stored[setting] : policy.settings.defaults[setting], managedBy: null }
    : { value: managed.effective, managedBy: managed.organization };
});

const settingsListCommand = Command.make("list", {
  baseDir: baseDirFlag,
  json: jsonFlag.pipe(Flag.withDescription("Print JSON, with each setting's value.")),
}).pipe(
  Command.withDescription("List the settings you can change here."),
  Command.withHandler(
    Effect.fn("cli.settings.list")(function* (flags) {
      if (!flags.json) {
        return yield* Console.log(
          settingNames()
            .map((setting) => `${setting}\t${SETTABLE_SETTINGS[setting].expected}`)
            .join("\n"),
        );
      }
      const { settings } = yield* readSettingsObject(yield* resolveSettingsPath(flags.baseDir));
      const policy = yield* readInstalledPolicy;
      yield* printJson(
        yield* Effect.forEach(settingNames(), (name) =>
          readSetting(name, settings, policy).pipe(
            Effect.map((saved) => ({
              name,
              ...saved,
              expected: SETTABLE_SETTINGS[name].expected,
            })),
          ),
        ),
      );
    }),
  ),
);

const settingsGetCommand = Command.make("get", {
  baseDir: baseDirFlag,
  setting: settingArgument,
}).pipe(
  Command.withDescription("Show a setting."),
  Command.withHandler((flags) =>
    Effect.gen(function* () {
      const setting = yield* requireSettingName(flags.setting);
      const settingsPath = yield* resolveSettingsPath(flags.baseDir);
      const { settings } = yield* readSettingsObject(settingsPath);
      const { value, managedBy } = yield* readSetting(
        setting,
        settings,
        yield* readInstalledPolicy,
      );
      yield* Console.log(yield* encodeValueJson(value));
      if (managedBy !== null) yield* Console.error(`Managed by ${managedBy}.`);
    }),
  ),
);

const settingsSetCommand = Command.make("set", {
  baseDir: baseDirFlag,
  setting: settingArgument,
  value: Argument.String("value").pipe(Argument.withDescription("New value.")),
}).pipe(
  Command.withDescription("Change a setting."),
  Command.withExamples([{ command: "supaterm settings set publicRelayEnabled false" }]),
  Command.withHandler((flags) =>
    Effect.gen(function* () {
      const setting = yield* requireSettingName(flags.setting);
      const settingsPath = yield* resolveSettingsPath(flags.baseDir);
      const patch = yield* decodeSettingPatch(setting, flags.value);
      const value = patch[setting];
      if (value === undefined) {
        return yield* new SettingsValueSyntaxError({
          setting,
          value: flags.value,
          expected: SETTABLE_SETTINGS[setting].expected,
        });
      }
      const managed = yield* vetManagedSettingWrite(settingsPath, setting, (settings) =>
        applyServerSettingsPatch(settings, patch),
      );
      if (managed._tag === "Locked") {
        yield* Console.log(
          `${setting} is managed by ${managed.organization} and already ${flags.value}; nothing to change.`,
        );
        return;
      }
      yield* editSettingsObject(settingsPath, (settings) => ({ ...settings, [setting]: value }));
      yield* Console.log(`Set ${setting} in ${settingsPath}.`);
      if (managed._tag === "Capped") {
        yield* Console.log(
          `${managed.organization}'s policy lowers it to ${yield* encodeValueJson(managed.effective)} while the policy applies.`,
        );
      }
    }),
  ),
);

export const settingsCommand = Command.make("settings").pipe(
  Command.withDescription("Read and change server settings."),
  Command.withSubcommands([settingsListCommand, settingsGetCommand, settingsSetCommand]),
);
