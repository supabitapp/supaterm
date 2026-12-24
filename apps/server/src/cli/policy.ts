import * as Console from "effect/Console";
import { type ManagedPolicyDocument, ManagedPolicyRemote } from "@supaterm/contracts/managedPolicy";
import { readManagedPolicyFile, signRemotePolicy } from "@supaterm/shared/managedPolicyFile";
import * as Effect from "effect/Effect";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Redacted from "effect/Redacted";
import * as References from "effect/References";
import * as Argument from "effect/cli/Argument";
import * as Command from "effect/cli/Command";
import * as Flag from "effect/cli/Flag";
import * as GlobalFlag from "effect/cli/GlobalFlag";
import * as CliError from "effect/cli/CliError";
import * as SecureRandom from "effect/crypto/SecureRandom";

import * as ManagedPolicy from "../policy/ManagedPolicy.ts";
import { listManageableSettings } from "../policy/managedSettings.ts";
import { macosProfile, windowsAdml, windowsAdmx } from "../policy/policyTemplates.ts";
import { expandHomePath } from "../os-jank.ts";
import { isProcessAlive, readPersistedServerRuntimeState } from "../serverRuntimeState.ts";
import { projectLocationFlags, resolveCliAuthConfig } from "./config.ts";
import { jsonFlag, printJson } from "./json.ts";

type LoadedPolicy = Effect.Success<ReturnType<typeof ManagedPolicy.loadedPolicy>>;

const describePolicy = (policy: ManagedPolicy.ManagedPolicy["Service"], loaded: LoadedPolicy) => {
  const { document } = policy;
  if (document === undefined || loaded === null) {
    return "No managed policy on this machine. Every setting belongs to the user.\n";
  }
  const settings = Object.entries(document.settings ?? {});
  const lines = [
    `Managed by ${document.organization} (${policy.path}, fingerprint ${loaded.fingerprint}).`,
    ...(document.supportUrl === undefined ? [] : [`Support: ${document.supportUrl}`]),
    "",
    settings.length === 0 ? "No managed settings." : "Settings:",
    ...settings.map(
      ([path, setting]) =>
        `  ${path} = ${JSON.stringify(setting.value)} (${setting.locked ? "locked" : "default"})`,
    ),
  ];
  if (document.limits !== undefined) {
    lines.push("", "Limits:", JSON.stringify(document.limits, null, 2));
  }
  return `${lines.join("\n")}\n`;
};

/** Whether the server running from this Supaterm home loaded the installed policy, which waits for a restart. */
export const readRunningServerPolicy = Effect.fn("cli.policy.readRunningServerPolicy")(function* (
  statePath: string,
  installed: LoadedPolicy,
) {
  const state = yield* readPersistedServerRuntimeState(statePath);
  if (Option.isNone(state) || !isProcessAlive(state.value.pid)) {
    return { status: "not-running" } as const;
  }
  const { pid, startedAt, managedPolicy: loaded } = state.value;
  if (loaded === undefined) return { status: "not-reported", pid, startedAt } as const;
  const matches = (loaded?.fingerprint ?? null) === (installed?.fingerprint ?? null);
  return { status: matches ? "current" : "outdated", pid, startedAt, loaded } as const;
});

const describeRunningServer = (
  server: Effect.Success<ReturnType<typeof readRunningServerPolicy>>,
) => {
  if (server.status === "not-running") {
    return "Supaterm isn't running from this data folder. The policy applies when it starts.";
  }
  const name = `The running server (pid ${server.pid}, started ${server.startedAt})`;
  if (server.status === "not-reported") {
    return `${name} doesn't say which policy it uses. Restart it to apply this one.`;
  }
  const { loaded } = server;
  if (server.status === "current") {
    return loaded === null ? `${name} uses no policy either.` : `${name} uses this policy.`;
  }
  const what =
    loaded === null
      ? "no policy"
      : `${loaded.organization}'s policy from ${loaded.source} (fingerprint ${loaded.fingerprint})`;
  return `${name} uses ${what}. Restart Supaterm to apply the change.`;
};

/** The policy installed on this machine, read without the server's startup log line. */
export const readInstalledPolicy = ManagedPolicy.ManagedPolicy.pipe(
  Effect.provide(
    ManagedPolicy.layer.pipe(Layer.provide(Layer.succeed(References.MinimumLogLevel, "Warn"))),
  ),
);

const showCommand = Command.make("show", { ...projectLocationFlags, json: jsonFlag }).pipe(
  Command.withDescription("Show this machine's policy, and whether the running server uses it."),
  Command.withHandler(
    Effect.fn("cli.policy.show")(function* (flags) {
      const policy = yield* readInstalledPolicy;
      const installed = yield* ManagedPolicy.loadedPolicy(policy);
      if (!flags.json) yield* Console.log(describePolicy(policy, installed));
      const config = yield* resolveCliAuthConfig(flags, yield* GlobalFlag.LogLevel, {
        quietLogs: flags.json,
      });
      const server = yield* readRunningServerPolicy(config.serverRuntimeStatePath, installed);
      if (flags.json) {
        return yield* printJson({
          installed:
            installed === null
              ? null
              : {
                  ...installed,
                  settings: policy.document?.settings ?? {},
                  limits: policy.document?.limits ?? {},
                },
          server,
        });
      }
      yield* Console.log(describeRunningServer(server));
    }),
  ),
);

const checkCommand = Command.make("check", {
  file: Argument.String("file").pipe(Argument.withDescription("Policy file to check.")),
}).pipe(
  Command.withDescription("Check a policy file before you deploy it."),
  Command.withHandler(
    Effect.fn("cli.policy.check")(function* ({ file }) {
      const policyFile = yield* expandHomePath(file);
      // Startup treats a missing file as no policy; a draft that is not there checks nothing.
      if (!(yield* (yield* FileSystem.FileSystem).exists(policyFile))) {
        return yield* new CliError.UserError({
          cause: file,
          userMessage: `No policy file at ${file}.`,
        });
      }
      const policy = yield* ManagedPolicy.load(policyFile);
      yield* Console.log(describePolicy(policy, yield* ManagedPolicy.loadedPolicy(policy)));
    }),
  ),
);

const SAMPLE_POLICY: ManagedPolicyDocument = {
  schemaVersion: 1,
  organization: "Example Corp",
  limits: { maxRuntimeMode: "auto-accept-edits", clients: ["desktop"] },
};

const templatesCommand = Command.make("templates", {
  directory: Argument.String("directory").pipe(Argument.withDescription("Folder to write to.")),
  policy: Flag.String("policy").pipe(
    Flag.withDescription("Policy file to put in the macOS profile. Defaults to a small sample."),
    Flag.optional,
  ),
}).pipe(
  Command.withDescription("Write a Windows Group Policy template and a macOS profile."),
  Command.withHandler(
    Effect.fn("cli.policy.templates")(function* ({ directory, policy }) {
      // path.join("", ...) writes into the current folder, which the user did not name.
      if (directory.trim().length === 0) {
        return yield* new CliError.UserError({
          cause: directory,
          userMessage: "The output directory cannot be empty.",
        });
      }
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      let document = SAMPLE_POLICY;
      if (Option.isSome(policy)) {
        const file = yield* expandHomePath(policy.value);
        if (!(yield* fs.exists(file))) {
          return yield* new CliError.UserError({
            cause: policy.value,
            userMessage: `No policy file at ${policy.value}.`,
          });
        }
        // A pointer goes into the profile as it is; only what it points at is a policy to vet.
        const written = yield* readManagedPolicyFile(file);
        if (written?.remote === undefined) yield* ManagedPolicy.fromDocument(file, written);
        if (written !== undefined) document = written;
      }
      const random = yield* SecureRandom.SecureRandom;
      const profile = macosProfile(document, {
        profile: yield* random.uuidV4().pipe(Effect.orDie),
        payload: yield* random.uuidV4().pipe(Effect.orDie),
      });
      if (profile._tag === "Invalid") {
        return yield* new CliError.UserError({ cause: document, userMessage: profile.reason });
      }
      const outputDir = yield* expandHomePath(directory);
      const files = [
        [path.join(outputDir, "windows", "supaterm.admx"), windowsAdmx()],
        [path.join(outputDir, "windows", "en-US", "supaterm.adml"), windowsAdml()],
        [path.join(outputDir, "macos", "supaterm.mobileconfig"), profile.profile],
      ] as const;
      for (const [file, contents] of files) {
        yield* fs.makeDirectory(path.dirname(file), { recursive: true });
        yield* fs.writeFileString(file, contents);
        yield* Console.log(file);
      }
    }),
  ),
);

const signCommand = Command.make("sign", {
  file: Argument.String("file").pipe(Argument.withDescription("Policy file to sign.")),
  key: Flag.String("key").pipe(
    Flag.withDescription("Ed25519 private key, a PKCS#8 PEM file (openssl genpkey)."),
  ),
  url: Flag.String("url").pipe(
    Flag.withSchema(ManagedPolicyRemote.fields.url),
    Flag.withDescription("The https URL the result will be served from, as in the pointer."),
  ),
}).pipe(
  Command.withDescription("Print a policy signed for a machine that points at a remote policy."),
  Command.withHandler(
    Effect.fn("cli.policy.sign")(function* ({ file, key, url }) {
      const fs = yield* FileSystem.FileSystem;
      const policyFile = yield* expandHomePath(file);
      const document = yield* readManagedPolicyFile(policyFile);
      if (document === undefined || document.remote !== undefined) {
        return yield* new CliError.UserError({
          cause: file,
          userMessage:
            document === undefined
              ? `No policy file at ${file}.`
              : `${file} points at a remote policy. Sign the policy to publish there instead.`,
        });
      }
      yield* ManagedPolicy.fromDocument(policyFile, document);
      const token = yield* signRemotePolicy({
        document,
        url,
        privateKey: Redacted.make(yield* fs.readFileString(yield* expandHomePath(key))),
      });
      yield* Console.log(Redacted.value(token));
    }),
  ),
);

const describeManageableSettings = () =>
  listManageableSettings()
    .map(
      ([path, value]) =>
        `${path} = ${value === undefined ? "(no default)" : JSON.stringify(value)}`,
    )
    .join("\n");

const settingsCommand = Command.make("settings").pipe(
  Command.withDescription("List the settings a policy can control, with their defaults."),
  Command.withHandler(() => Console.log(describeManageableSettings())),
);

export const policyCommand = Command.make("policy").pipe(
  Command.withDescription("Show and check your organization's policy."),
  Command.withSubcommands([
    showCommand,
    checkCommand,
    settingsCommand,
    templatesCommand,
    signCommand,
  ]),
  Command.provide(FetchHttpClient.layer),
);
