import * as HostProcess from "@supaterm/shared/HostProcess";
import { fromJsonStringPretty } from "@supaterm/shared/schemaJson";
import * as Config from "effect/Config";
import * as ConfigProvider from "effect/ConfigProvider";
import * as Console from "effect/Console";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { Command, Flag, GlobalFlag, Prompt } from "effect/cli";
import * as CliError from "effect/cli/CliError";

import packageJson from "../../package.json" with { type: "json" };
import * as BootService from "../service/bootService.ts";
import { compareExactServiceVersions } from "../service/serviceProtocol.ts";
import * as ServerConfig from "../config.ts";
import * as ManagedLimits from "../policy/managedLimits.ts";
import { projectLocationFlags, resolveCliAuthConfig, resolveCliWorktreeHome } from "./config.ts";
import { resolveHostCliHint } from "./invocation.ts";
import { readInstalledPolicy } from "./policy.ts";
import { readSettingsObject, editSettingsObject, vetManagedSettingWrite } from "./settingsFile.ts";
import * as CliService from "./service.ts";
import { createUpdateProgress } from "./updateProgress.ts";

const decodeRelaySetting = Schema.decodeUnknownEffect(Schema.UndefinedOr(Schema.Boolean));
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
  const { settings } = yield* readSettingsObject(settingsPath);
  const storedRelay = yield* decodeRelaySetting(settings.publicRelayEnabled);
  const relayAllowed = ManagedLimits.allowsRelay(policy);
  const relay =
    relayAllowed &&
    policy.settings.applyLocks({
      ...policy.settings.defaults,
      publicRelayEnabled: storedRelay ?? policy.settings.defaults.publicRelayEnabled,
    }).publicRelayEnabled;
  return {
    service,
    relay,
    relayAllowed,
    storedRelay,
    lan,
    storedLan: entries.SUPATERM_LAN,
    host: entries.SUPATERM_HOST,
    policy,
  };
});
type Setup = Effect.Success<ReturnType<typeof readSetup>>;

const CHOICES = {
  relay: {
    title: "Encrypted Relay",
    description: "Connect across networks without opening a port. Pair a device after setup.",
  },
  lan: {
    title: "Local network",
    description: "Plain HTTP on LAN and tailnet. Use only on a trusted network.",
  },
};
type Route = keyof typeof CHOICES;
type SetupFlags = {
  readonly baseDir: Option.Option<string>;
  readonly relay: Option.Option<boolean>;
  readonly lan: Option.Option<boolean>;
  readonly yes: boolean;
};

const planRoutes = (setup: Setup, flags: SetupFlags) => ({
  routes: {
    relay: Option.getOrElse(flags.relay, () => setup.relay),
    lan: Option.getOrElse(flags.lan, () => setup.lan ?? false),
  },
  ask: Option.isNone(flags.relay) && Option.isNone(flags.lan),
});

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

const formatNextSteps = (setup: Setup, hints: Hints) =>
  [
    ...(setup.relay ? [`Run \`${hints.pair}\` to pair through Encrypted Relay.`] : []),
    ...(setup.lan && setup.host === undefined
      ? [`Run \`${hints.pairLan}\` to pair over the local network.`]
      : []),
  ].join("\n");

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
  const interactive = !flags.yes && Boolean(process.stdin.isTTY && process.stdout.isTTY);
  const routes = plan.routes;
  if (plan.ask && interactive) {
    if (before.service.installed) yield* Console.log(`Current setup\n${formatSetup(before)}\n`);
    const choices: Route[] =
      before.relayAllowed && !before.policy.settings.lockedPaths.includes("publicRelayEnabled")
        ? ["relay"]
        : [];
    if (ManagedLimits.allowsRemoteClients(before.policy) || before.lan) choices.push("lan");
    if (choices.length > 0) {
      const picked = yield* Prompt.run(
        Prompt.MultiSelect({
          message: "Allow connections through:",
          selectAll: "Select all",
          selectNone: "Clear all",
          inverseSelection: "Invert selection",
          choices: choices.map((route) => ({
            ...CHOICES[route],
            value: route,
            selected: routes[route],
          })),
        }),
      ).pipe(Effect.catchTags({ QuitError: () => Effect.succeed(null) }));
      if (picked === null) return yield* Console.log("Nothing changed.");
      for (const route of choices) routes[route] = picked.includes(route);
    } else yield* Console.log("Remote access is managed by policy.");
  } else if (plan.ask && !flags.yes && !before.service.installed) {
    return yield* new CliError.UserError({
      cause: "routes",
      userMessage:
        "No terminal. Choose access with --relay or --lan, or use --yes for the defaults.",
    });
  }
  if (routes.lan && !ManagedLimits.allowsRemoteClients(before.policy))
    return yield* ManagedLimits.refuseRemoteClients(before.policy);
  if (routes.relay && !before.relayAllowed) return yield* ManagedLimits.refuseRelay(before.policy);
  const relayChanged = routes.relay !== before.relay;
  const lanChanged =
    routes.lan !== before.lan ||
    (before.service.installed && before.storedLan === undefined && Option.isSome(flags.lan));
  if (relayChanged)
    yield* vetManagedSettingWrite(settingsPath, "publicRelayEnabled", (settings) => ({
      ...settings,
      publicRelayEnabled: routes.relay,
    }));
  if (before.host !== undefined)
    yield* Console.warn(
      `SUPATERM_HOST=${before.host} in service.env overrides the network choice. Remove it to apply the choice.`,
    );
  const install =
    before.service.installed ||
    (plan.ask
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

  const update = before.service.installed && !before.service.current && !newer && !stopped;
  if ((restart || update) && interactive && !stopped) {
    const confirmed = yield* Prompt.run(
      Prompt.Confirm({
        message: update
          ? "Update and restart Supaterm? Running agent turns will stop."
          : "Apply changes and restart? Running agent turns will stop.",
        initial: true,
      }),
    ).pipe(Effect.catchTags({ QuitError: () => Effect.succeed(false) }));
    if (!confirmed) return yield* Console.log("Nothing changed.");
  }

  const writeLan =
    lanChanged || (before.storedLan === undefined && install && !before.service.installed);
  const restoreLan = writeLan
    ? yield* CliService.writeServiceEnv(baseDir, { SUPATERM_LAN: String(routes.lan) })
    : Effect.void;
  const restoreSettings = Effect.gen(function* () {
    yield* restoreLan;
    if (relayChanged)
      yield* editSettingsObject(settingsPath, (settings) => {
        if (settings.publicRelayEnabled !== routes.relay) return settings;
        const restored = { ...settings };
        if (before.storedRelay === undefined) delete restored.publicRelayEnabled;
        else restored.publicRelayEnabled = before.storedRelay;
        return restored;
      });
  });
  if (relayChanged)
    yield* editSettingsObject(settingsPath, (settings) => ({
      ...settings,
      publicRelayEnabled: routes.relay,
    })).pipe(Effect.tapError(() => restoreLan));
  if (!install) return yield* Console.log("No background service installed.");

  const printServeCommand = Effect.fn(function* (reason: string) {
    yield* Console.log(`${reason} Keep this command running:\n  ${yield* hints.serve(routes.lan)}`);
    const shellHost = (yield* HostProcess.Environment).SUPATERM_HOST;
    if (shellHost !== undefined)
      yield* Console.warn(
        `SUPATERM_HOST=${shellHost} in this shell overrides that choice. Unset it before you run the command.`,
      );
  });
  if (!before.service.supported) {
    yield* printServeCommand("Background service unavailable.");
  } else {
    if (newer)
      yield* Console.log(`Keeping installed service version supaterm@${installedVersion}.`);
    if ((restart || update) && !interactive && !stopped)
      yield* Console.log("Restarting Supaterm. Running agent turns will stop.");
    const progress = createUpdateProgress();
    const result = newer
      ? ({ changed: false } as const)
      : yield* CliService.reconcileService({
          onProgress: progress.report,
          beforeRecovery: restoreLan.pipe(Effect.ignore),
        }).pipe(
          Effect.ensuring(Effect.sync(progress.finish)),
          Effect.catchTags({
            BootServicePrerequisiteError: (error) => Effect.succeed({ failed: error.message }),
            BootServiceUnsupportedError: (error) => Effect.succeed({ failed: error.message }),
          }),
          Effect.tapError(() => restoreSettings),
        );
    if ("failed" in result && before.service.installed) {
      yield* restoreSettings;
      yield* Console.log(
        `Service setup failed: ${result.failed} Fix that, then run \`${hints.up}\` again.`,
      );
    } else if ("failed" in result) {
      yield* printServeCommand(`Service setup failed: ${result.failed}`);
    } else if (result.changed) {
      yield* Console.log(CliService.formatServiceChange(result));
    } else if (restart) {
      const outcome = yield* service.restart.pipe(
        Effect.tapError(() =>
          restoreSettings.pipe(Effect.andThen(service.restart.pipe(Effect.ignore))),
        ),
      );
      if (outcome === "queued") yield* Console.log("Restart queued. This session will disconnect.");
      if (outcome === "skipped") {
        yield* restoreSettings;
        yield* Console.log(
          `The installed service was not restarted. Run \`${hints.serviceStatus}\` to see why.`,
        );
      }
    }
  }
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
    Flag.withDescription("Enable Encrypted Relay. Turn off with --no-relay."),
    Flag.optional,
  ),
  lan: Flag.Boolean("lan").pipe(
    Flag.withDescription("Allow LAN and tailnet access over plain HTTP. Turn off with --no-lan."),
    Flag.optional,
  ),
  yes: Flag.Boolean("yes").pipe(
    Flag.withDescription(
      "Skip prompts and keep unspecified settings. Restarts interrupt running turns.",
    ),
    Flag.withDefault(false),
  ),
}).pipe(
  Command.withShortDescription("Set up remote access and the Supaterm background service."),
  Command.withDescription(
    "Choose how other devices connect and set up the background service. Access flags keep other routes unchanged. Without a terminal, a needed restart runs without asking and stops running turns.",
  ),
  Command.withExamples([
    { command: "supaterm up", description: "Choose remote access." },
    {
      command: "supaterm up --relay --no-lan",
      description: "Use Encrypted Relay without LAN access.",
    },
    { command: "supaterm up --lan", description: "Allow local network access." },
    { command: "supaterm status --json", description: "Read the settings from a script." },
  ]),
  Command.withHandler((flags) => runSetupCommand(flags, (baseDir) => setUp({ ...flags, baseDir }))),
);

export const statusCommand = Command.make("status", {
  ...projectLocationFlags,
  json: Flag.Boolean("json").pipe(
    Flag.withDescription("Print settings as JSON without testing connections."),
    Flag.withDefault(false),
  ),
}).pipe(
  Command.withDescription("Show service setup and remote access settings."),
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
