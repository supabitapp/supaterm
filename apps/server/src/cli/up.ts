import * as HostProcess from "@supaterm/shared/HostProcess";
import { fromJsonStringPretty } from "@supaterm/shared/schemaJson";
import * as Config from "effect/Config";
import * as ConfigProvider from "effect/ConfigProvider";
import * as Console from "effect/Console";
import * as Effect from "effect/Effect";
import type * as FileSystem from "effect/FileSystem";
import type * as Path from "effect/Path";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as Command from "effect/cli/Command";
import * as Flag from "effect/cli/Flag";
import * as GlobalFlag from "effect/cli/GlobalFlag";
import * as Prompt from "effect/cli/Prompt";
import * as CliError from "effect/cli/CliError";

import packageJson from "../../package.json" with { type: "json" };
import * as BootService from "../service/bootService.ts";
import { compareExactServiceVersions } from "../service/serviceProtocol.ts";
import { configuredRelayEnabled } from "../serverSettings.ts";
import * as ServerConfig from "../config.ts";
import * as ManagedLimits from "../policy/managedLimits.ts";
import { projectLocationFlags, resolveCliAuthConfig, resolveCliWorktreeHome } from "./config.ts";
import { jsonFlag } from "./json.ts";
import { resolveHostCliHint } from "./invocation.ts";
import { readInstalledPolicy } from "./policy.ts";
import {
  classifyManagedSetting,
  readSettingsObject,
  editSettingsObject,
  vetManagedSettingWrite,
} from "./settingsFile.ts";
import * as CliService from "./service.ts";
import { statusDescription, upDescription } from "./upHelp.ts";
import { chooseRoutes, type Route } from "./upPrompt.ts";
import { createUpdateProgress } from "./updateProgress.ts";

const encodeSetup = Schema.encodeEffect(fromJsonStringPretty(Schema.Unknown));

const readSetup = Effect.fn("cli.up.read_setup")(function* (replaceLan = false) {
  const { baseDir, settingsPath } = yield* ServerConfig.ServerConfig;
  const service = yield* (yield* BootService.BootService).status;
  const { entries } = yield* CliService.readServiceEnv(baseDir);
  const lan = yield* Config.Boolean("SUPATERM_LAN")
    .pipe(Config.withDefault(false))
    .parse(ConfigProvider.fromEnv({ env: entries }))
    .pipe(Effect.catch((error) => (replaceLan ? Effect.undefined : Effect.fail(error))));
  const policy = yield* readInstalledPolicy;
  const { raw, settings } = yield* readSettingsObject(settingsPath);
  const relayAllowed = ManagedLimits.allowsRelay(policy);
  const relay = relayAllowed && configuredRelayEnabled(raw, policy.settings);
  return {
    service,
    relay,
    relayAllowed,
    storedRelay: settings.publicRelayEnabled,
    lan,
    storedLan: entries.SUPATERM_LAN,
    host: entries.SUPATERM_HOST,
    policy,
  };
});
type Setup = Effect.Success<ReturnType<typeof readSetup>>;

type SetupFlags = {
  readonly baseDir: Option.Option<string>;
  readonly relay: Option.Option<boolean>;
  readonly lan: Option.Option<boolean>;
  readonly yes: boolean;
  readonly noInput: boolean;
};

const planRoutes = (setup: Setup, flags: SetupFlags) => ({
  routes: {
    relay: Option.getOrElse(flags.relay, () => setup.relay),
    lan: Option.getOrElse(flags.lan, () => setup.lan ?? false),
  },
  ask: Option.isNone(flags.relay) && Option.isNone(flags.lan),
});

const planService = (
  before: Setup,
  flags: SetupFlags,
  routes: Record<Route, boolean>,
  ask: boolean,
) => {
  const lanChanged =
    routes.lan !== before.lan ||
    (before.service.installed && before.storedLan === undefined && Option.isSome(flags.lan));
  const install =
    before.service.installed ||
    (ask || flags.yes
      ? routes.lan || routes.relay
      : Option.getOrElse(flags.lan, () => false) || Option.getOrElse(flags.relay, () => false));
  const { installedVersion } = before.service;
  const newer =
    installedVersion !== undefined &&
    compareExactServiceVersions(installedVersion, packageJson.version) > 0;

  const stopped = before.service.problems?.includes("service-stopped") === true;
  const restart =
    before.service.installed &&
    (before.service.current || newer) &&
    ((lanChanged && before.host === undefined) || stopped);

  const update = before.service.installed && !before.service.current && !newer;
  const disruptive = (restart || update) && !stopped;
  const writeLan =
    lanChanged || (before.storedLan === undefined && install && !before.service.installed);
  return { install, newer, restart, update, disruptive, writeLan };
};

const resolveHints = Effect.fn("cli.up.resolve_hints")(function* (baseDir: Option.Option<string>) {
  const command = (subcommand: string, args?: ReadonlyArray<string>) =>
    resolveHostCliHint(subcommand, baseDir, args);
  return {
    pair: yield* command("pair"),
    pairLan: yield* command("pair", ["--no-relay"]),
    up: yield* command("up"),
    serviceStatus: yield* command("service status"),
    serve: (lan: boolean) => command("serve", [lan ? "--lan" : "--no-lan"]),
  };
});
type Hints = Effect.Success<ReturnType<typeof resolveHints>>;

const formatSetup = (setup: Setup) => {
  const { service } = setup;
  if (service.otherBaseDir !== undefined) {
    return [
      `  Service          installed for another Supaterm home · ${service.otherBaseDir}`,
      `Pass \`${BootService.formatBootServiceBaseDirOption(service.otherBaseDir)}\` to manage it.`,
    ].join("\n");
  }
  const serviceLabel = !service.supported
    ? "unavailable"
    : service.installed
      ? `installed · supaterm@${service.installedVersion ?? packageJson.version}`
      : "not installed";
  const lan =
    setup.host !== undefined
      ? `overridden by SUPATERM_HOST=${setup.host}`
      : setup.lan
        ? "on · plain HTTP, trusted networks only"
        : "off";
  return [
    `  Service          ${serviceLabel}`,
    `  Encrypted Relay  ${!setup.relayAllowed ? "disabled by policy" : setup.relay ? "enabled" : "off"}`,
    `  Local network    ${lan}`,
  ].join("\n");
};

const formatNextSteps = (setup: Setup, hints: Hints) => {
  if (!setup.relay && !setup.lan && setup.host === undefined)
    return `Remote access is off. Run \`${hints.up}\` to change it.`;
  return [
    ...(setup.relay ? [`Run \`${hints.pair}\` to pair through Encrypted Relay.`] : []),
    ...(setup.lan && setup.host === undefined
      ? [`Run \`${hints.pairLan}\` to pair over the local network.`]
      : []),
  ].join("\n");
};

const stageRoutes = Effect.fn("cli.up.stage_routes")(function* (
  before: Setup,
  routes: Record<Route, boolean>,
  writeLan: boolean,
) {
  const { baseDir, settingsPath } = yield* ServerConfig.ServerConfig;
  const relayChanged = routes.relay !== before.relay;
  const restoreLan = writeLan
    ? yield* CliService.writeServiceEnv(baseDir, { SUPATERM_LAN: String(routes.lan) })
    : Effect.void;
  const context = yield* Effect.context<FileSystem.FileSystem | Path.Path>();
  const rollback = yield* Effect.gen(function* () {
    yield* restoreLan;
    if (relayChanged)
      yield* editSettingsObject(settingsPath, (settings) => {
        if (settings.publicRelayEnabled !== routes.relay) return settings;
        const restored = { ...settings };
        if (before.storedRelay === undefined) delete restored.publicRelayEnabled;
        else restored.publicRelayEnabled = before.storedRelay;
        return restored;
      });
  }).pipe(Effect.provide(context), Effect.cached);
  if (relayChanged)
    yield* editSettingsObject(settingsPath, (settings) => ({
      ...settings,
      publicRelayEnabled: routes.relay,
    })).pipe(Effect.tapError(() => restoreLan));
  return rollback;
});

const setUp = Effect.fn("cli.up")(function* (flags: SetupFlags) {
  const { baseDir, settingsPath } = yield* ServerConfig.ServerConfig;
  const service = yield* BootService.BootService;
  const before = yield* readSetup(Option.isSome(flags.lan));
  if (before.service.otherBaseDir !== undefined) {
    return yield* new BootService.BootServiceOtherBaseDirError({
      installedBaseDir: before.service.otherBaseDir,
      baseDir,
    });
  }
  const hints = yield* resolveHints(flags.baseDir);
  const plan = planRoutes(before, flags);
  const interactive =
    !flags.yes && !flags.noInput && Boolean(process.stdin.isTTY && process.stdout.isTTY);
  let routes = plan.routes;
  if (plan.ask && interactive) {
    if (before.service.installed) yield* Console.log(`Current setup\n${formatSetup(before)}\n`);
    const choices: Route[] =
      before.relayAllowed &&
      classifyManagedSetting(before.policy, "publicRelayEnabled", before.policy.settings.defaults)
        ._tag !== "Locked"
        ? ["relay"]
        : [];
    if (ManagedLimits.allowsRemoteClients(before.policy) || before.lan) choices.push("lan");
    if (choices.length > 0) routes = yield* chooseRoutes(choices, routes);
    else yield* Console.log("Remote access is managed by policy.");
  } else if (plan.ask && !flags.yes && !before.service.installed) {
    return yield* new CliError.UserError({
      cause: "routes",
      userMessage: "Choose access with --relay or --lan, or pass --yes to accept the defaults.",
    });
  }
  if (routes.lan && !ManagedLimits.allowsRemoteClients(before.policy))
    return yield* ManagedLimits.refuseRemoteClients(before.policy, "so run again with --no-lan");
  if (routes.relay && !before.relayAllowed) return yield* ManagedLimits.refuseRelay(before.policy);
  const relayChanged = routes.relay !== before.relay;
  if (relayChanged)
    yield* vetManagedSettingWrite(settingsPath, "publicRelayEnabled", (settings) => ({
      ...settings,
      publicRelayEnabled: routes.relay,
    }));
  if (before.host !== undefined)
    yield* Console.warn(
      `SUPATERM_HOST=${before.host} in service.env overrides the network choice. Remove it to apply the choice.`,
    );
  const { install, newer, restart, update, disruptive, writeLan } = planService(
    before,
    flags,
    routes,
    plan.ask,
  );
  if (disruptive && !flags.yes) {
    if (!interactive)
      return yield* new CliError.UserError({
        cause: "restart",
        userMessage:
          "Restarting Supaterm stops running agent turns. Run again with --yes to allow the restart. Nothing changed.",
      });
    const confirmed = yield* Prompt.run(
      Prompt.Confirm({
        message: update
          ? "Update and restart Supaterm? Running agent turns will stop."
          : "Apply changes and restart? Running agent turns will stop.",
        initial: false,
      }),
    );
    if (!confirmed) return yield* Console.log("Nothing changed.");
  }

  const manualSetup = Effect.fn(function* (reason: string) {
    const shellHost = (yield* HostProcess.Environment).SUPATERM_HOST;
    if (shellHost !== undefined)
      yield* Console.warn(
        `SUPATERM_HOST=${shellHost} in this shell overrides that choice. Unset it before you run the command.`,
      );
    return yield* new CliError.UserError({
      cause: "service",
      userMessage: `${reason} To run Supaterm manually, keep this command running:\n  ${yield* hints.serve(routes.lan)}`,
    });
  });
  yield* Effect.uninterruptibleMask((restore) =>
    Effect.gen(function* () {
      const rollback = yield* stageRoutes(before, routes, writeLan);
      if (!install) return;
      if (!before.service.supported) return yield* manualSetup("Background service unavailable.");

      if (disruptive && flags.yes)
        yield* Console.warn("Restarting Supaterm. Running agent turns will stop.");
      const applyService = Effect.gen(function* () {
        if (newer) {
          yield* Console.log(
            `Keeping installed service version supaterm@${before.service.installedVersion}.`,
          );
        } else {
          const progress = createUpdateProgress();
          const result = yield* restore(
            CliService.reconcileService({
              onProgress: progress.report,
              beforeRecovery: rollback.pipe(Effect.ignore),
            }),
          ).pipe(Effect.ensuring(Effect.sync(progress.finish)));
          if (result.changed) return yield* Console.log(CliService.formatServiceChange(result));
        }
        if (!restart) return;
        const outcome = yield* service.restart.pipe(
          Effect.tapError(() => rollback.pipe(Effect.andThen(service.restart.pipe(Effect.ignore)))),
        );
        if (outcome === "queued")
          yield* Console.log("Restart queued. This session will disconnect.");
        if (outcome === "skipped")
          return yield* new CliError.UserError({
            cause: "restart",
            userMessage: `The installed service was not restarted. Run \`${hints.serviceStatus}\` to see why.`,
          });
      });
      const unavailable = (
        error: BootService.BootServicePrerequisiteError | BootService.BootServiceUnsupportedError,
      ) =>
        before.service.installed
          ? Effect.fail(
              new CliError.UserError({
                cause: error,
                userMessage: `Service setup failed: ${error.message} Fix that, then run \`${hints.up}\` again.`,
              }),
            )
          : Effect.succeed(error.message);
      const manualReason = yield* applyService.pipe(
        Effect.catchTags({
          BootServicePrerequisiteError: unavailable,
          BootServiceUnsupportedError: unavailable,
        }),
        Effect.tapError(() => rollback),
        Effect.onInterrupt(() => rollback.pipe(Effect.ignore)),
      );
      if (manualReason !== undefined)
        return yield* manualSetup(`Service setup failed: ${manualReason}`);
    }),
  );
  if (!install) return yield* Console.log("No background service installed.");
  const after = yield* readSetup();
  yield* Console.log(`\nThis machine\n${formatSetup(after)}\n\n${formatNextSteps(after, hints)}`);
});

const runSetupCommand = Effect.fn("cli.up.run")(function* <A, E, R>(
  flags: Pick<SetupFlags, "baseDir">,
  run: (baseDir: Option.Option<string>) => Effect.Effect<A, E, R>,
) {
  const worktreeHome = yield* resolveCliWorktreeHome(flags.baseDir);
  const baseDir = worktreeHome === undefined ? flags.baseDir : Option.some(worktreeHome);
  const config = yield* resolveCliAuthConfig({ baseDir }, yield* GlobalFlag.LogLevel, {
    quietLogs: true,
    prepareDirectories: false,
  });
  return yield* run(baseDir).pipe(
    Effect.provide(Layer.merge(CliService.layer(config), ServerConfig.layer(config))),
  );
});

export const upCommand = Command.make("up", {
  ...projectLocationFlags,
  relay: Flag.Boolean("relay").pipe(
    Flag.withDescription("Turn on Encrypted Relay. --no-relay turns it off."),
    Flag.optional,
  ),
  lan: Flag.Boolean("lan").pipe(
    Flag.withDescription("Allow LAN and tailnet access over plain HTTP. --no-lan turns it off."),
    Flag.optional,
  ),
  noInput: Flag.Boolean("no-input").pipe(
    Flag.withoutNegation,
    Flag.withDescription("Never ask. Fails if it needs an answer."),
    Flag.withDefault(false),
  ),
  yes: Flag.Boolean("yes").pipe(
    Flag.withAlias("y"),
    Flag.withDescription(
      "Don't ask, and keep the settings you didn't pass. A restart stops running turns.",
    ),
    Flag.withDefault(false),
  ),
}).pipe(
  Command.withShortDescription("Set up remote access and keep Supaterm running in the background."),
  Command.withDescription(upDescription),
  Command.withExamples([
    { command: "supaterm up", description: "Choose step by step" },
    { command: "supaterm up --relay --no-lan", description: "Use only Encrypted Relay" },
    { command: "supaterm up --lan", description: "Also allow your local network" },
  ]),
  Command.withHandler((flags) =>
    runSetupCommand(flags, (baseDir) => setUp({ ...flags, baseDir })).pipe(
      Effect.tapErrorTag("QuitError", () => Console.warn("\nNothing changed.")),
    ),
  ),
);

export const statusCommand = Command.make("status", {
  ...projectLocationFlags,
  json: jsonFlag,
}).pipe(
  Command.withShortDescription("Show remote access and background service settings."),
  Command.withDescription(statusDescription),
  Command.withExamples([
    { command: "supaterm status" },
    { command: "supaterm service status", description: "Check that the service works" },
  ]),
  Command.withHandler((flags) =>
    runSetupCommand(flags, (baseDir) =>
      Effect.gen(function* () {
        const setup = yield* readSetup();
        const { service } = setup;
        if (flags.json)
          return yield* Console.log(
            yield* encodeSetup({
              service: {
                supported: service.supported,
                installed: service.installed,
                installedVersion: service.installedVersion ?? null,
                otherBaseDir: service.otherBaseDir ?? null,
              },
              relay: { enabled: setup.relay, allowed: setup.relayAllowed },
              lan: { enabled: setup.lan, hostOverride: setup.host ?? null },
            }),
          );
        const hint =
          service.otherBaseDir === undefined
            ? `\n\nChange access: \`${yield* resolveHostCliHint("up", baseDir)}\``
            : "";
        yield* Console.log(`This machine\n${formatSetup(setup)}${hint}`);
      }),
    ),
  ),
);
