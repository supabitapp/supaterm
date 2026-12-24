import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { expect, it } from "@effect/vitest";
import * as HostProcess from "@supaterm/shared/HostProcess";
import * as NetService from "@supaterm/shared/Net";
import * as Cause from "effect/Cause";
import * as ConfigProvider from "effect/ConfigProvider";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import * as Option from "effect/Option";
import * as Queue from "effect/Queue";
import * as Terminal from "effect/Terminal";
import * as TestConsole from "effect/testing/TestConsole";
import * as Command from "effect/cli/Command";

import packageJson from "../../package.json" with { type: "json" };
import * as BootService from "../service/bootService.ts";
import { upsertServiceEnv } from "./service.ts";
import { statusCommand, upCommand } from "./up.ts";

const SERVICE = {
  supported: true,
  installed: true,
  current: true,
  unitPath: "/home/me/.config/systemd/user/supaterm.service",
  logPath: "/home/me/.supaterm/userdata/logs/boot-service.log",
} as const;

const asTerminal = Effect.acquireRelease(
  Effect.sync(() =>
    [process.stdin, process.stdout].map((stream) => {
      const descriptor = Object.getOwnPropertyDescriptor(stream, "isTTY");
      Object.defineProperty(stream, "isTTY", { configurable: true, value: true });
      return { stream, descriptor };
    }),
  ),
  (saved) =>
    Effect.sync(() => {
      for (const { stream, descriptor } of saved) {
        if (descriptor === undefined) Reflect.deleteProperty(stream, "isTTY");
        else Object.defineProperty(stream, "isTTY", descriptor);
      }
    }),
);

const answering = (text: string) =>
  Terminal.make({
    columns: Effect.succeed(80),
    rows: Effect.succeed(24),
    size: Queue.unbounded<Terminal.Size, Cause.Done>(),
    readInput: Effect.gen(function* () {
      const input = yield* Queue.unbounded<Terminal.UserInput, Cause.Done>();
      for (const name of text.split(" ")) {
        yield* Queue.offer(input, {
          input: Option.some(name),
          key: { name, ctrl: false, meta: false, shift: false },
        });
      }
      return input;
    }),
    readLine: Effect.succeed(text),
    display: () => Effect.void,
  });

it.layer(
  Layer.mergeAll(NodeServices.layer, NodeCrypto.layer, NetService.layer, FetchHttpClient.layer),
)("supaterm up", (it) => {
  it.effect.each<{
    readonly label: string;
    readonly installed: boolean;
    readonly status?: Partial<BootService.BootServiceStatus>;
    readonly installFails?: boolean;
    readonly preflightFails?: boolean;
    readonly interruptReconcile?: boolean;
    readonly restartFails?: boolean;
    readonly restartSkipped?: boolean;
    readonly fails?: boolean;
    readonly reportStatus?: boolean;
    readonly answer?: string;
    readonly prints?: ReadonlyArray<string>;
    readonly error?: string;
    readonly settings?: Record<string, unknown>;
    readonly relayBefore?: boolean;
    readonly relayAfter?: boolean;
    readonly lockRelayOff?: boolean;
    readonly json?: object;
    readonly env: string;
    readonly args: ReadonlyArray<string>;
    readonly installs: number;
    readonly restarts: number;
    readonly envAfter: string;
  }>([
    {
      label: "the default setup starts a relay-capable service without enabling LAN",
      installed: false,
      args: ["--yes"],
      env: "",
      envAfter: "SUPATERM_LAN=false\n",
      installs: 1,
      restarts: 0,
    },
    {
      label: "accepting the interactive defaults keeps LAN off",
      installed: false,
      args: [],
      answer: "return",
      env: "",
      envAfter: "SUPATERM_LAN=false\n",
      installs: 1,
      restarts: 0,
    },
    {
      label: "moving to LAN and toggling it leaves relay enabled",
      installed: false,
      args: [],
      answer: "down space return",
      env: "",
      envAfter: "SUPATERM_LAN=true\n",
      installs: 1,
      restarts: 0,
      prints: ["to pair through Encrypted Relay", "to pair over the local network"],
    },
    {
      label: "explicitly disabling LAN overrides inherited service settings",
      installed: true,
      args: ["--yes", "--no-lan"],
      env: "",
      envAfter: "SUPATERM_LAN=false\n",
      installs: 0,
      restarts: 1,
    },
    {
      label: "an explicit LAN choice repairs a malformed setting",
      installed: true,
      args: ["--yes", "--no-lan"],
      env: "SUPATERM_LAN=maybe\n",
      envAfter: "SUPATERM_LAN=false\n",
      installs: 0,
      restarts: 1,
    },
    {
      label: "interruption after staging both routes restores the previous settings",
      installed: true,
      interruptReconcile: true,
      args: ["--yes", "--lan", "--no-relay"],
      env: "SUPATERM_LAN=false\n",
      envAfter: "SUPATERM_LAN=false\n",
      fails: true,
      installs: 0,
      restarts: 0,
    },
    {
      label: "a failed preflight restores settings without interrupting running turns",
      installed: true,
      status: { current: false },
      args: ["--yes", "--lan", "--no-relay"],
      env: "export SUPATERM_LAN=0 # saved\n",
      envAfter: "export SUPATERM_LAN=0 # saved\n",
      preflightFails: true,
      fails: true,
      installs: 0,
      restarts: 0,
    },
    {
      label: "a relay-only change keeps running turns and unrelated settings",
      installed: true,
      args: ["--no-relay"],
      env: "",
      envAfter: "",
      relayAfter: false,
      installs: 0,
      restarts: 0,
    },
    {
      label: "a relay opt-out survives unattended setup",
      installed: false,
      args: ["--yes"],
      env: "",
      envAfter: "",
      relayBefore: false,
      relayAfter: false,
      installs: 0,
      restarts: 0,
    },
    {
      label: "a locked relay prevents partial LAN changes",
      installed: true,
      args: ["--lan", "--relay"],
      env: "",
      envAfter: "",
      lockRelayOff: true,
      fails: true,
      installs: 0,
      restarts: 0,
    },
    {
      label: "a failed restart restores both routes",
      installed: true,
      args: ["--yes", "--lan", "--relay"],
      env: "",
      envAfter: "",
      relayBefore: false,
      relayAfter: false,
      restartFails: true,
      installs: 0,
      restarts: 2,
    },
    {
      label: "accepting defaults with LAN off installs the relay service",
      installed: false,
      args: ["--no-lan", "--yes"],
      env: "",
      envAfter: "SUPATERM_LAN=false\n",
      installs: 1,
      restarts: 0,
    },
    {
      label: "disabling LAN alone never installs an unrequested service",
      installed: false,
      env: "",
      args: ["--no-lan"],
      installs: 0,
      restarts: 0,
      envAfter: "",
    },
    {
      label: "nothing changed",
      installed: true,
      env: "SUPATERM_LAN=false\n",
      args: ["--no-lan"],
      installs: 0,
      restarts: 0,
      envAfter: "SUPATERM_LAN=false\n",
    },
    {
      label: "the local network opens",
      prints: [" pair --base-dir <baseDir> --no-relay` to pair"],
      installed: true,
      env: "SUPATERM_LAN=false\n",
      args: ["--yes", "--lan"],
      installs: 0,
      restarts: 1,
      envAfter: "SUPATERM_LAN=true\n",
    },
    {
      label: "a new service starts with its settings",
      installed: false,
      env: "",
      args: ["--lan"],
      installs: 1,
      restarts: 0,
      envAfter: "SUPATERM_LAN=true\n",
    },
    {
      label: "preserves multiline values under keys with punctuation",
      installed: false,
      env: 'build.profile="local\nSUPATERM_LAN=false\n"\napp:mode="dev\nSUPATERM_LAN=false\n"\n',
      args: ["--lan"],
      installs: 1,
      restarts: 0,
      envAfter:
        'build.profile="local\nSUPATERM_LAN=false\n"\napp:mode="dev\nSUPATERM_LAN=false\n"\nSUPATERM_LAN=true\n',
    },
    {
      label: "a failed update keeps service.env matching the old service",
      fails: true,
      error: "Service setup failed",
      installed: true,
      status: { current: false },
      installFails: true,
      env: "",
      args: ["--yes", "--no-lan"],
      installs: 0,
      restarts: 0,
      envAfter: "",
    },
    {
      label: "a failed restart puts service.env back and restarts on it",
      installed: true,
      restartFails: true,
      env: "SUPATERM_LAN=false\n",
      args: ["--yes", "--lan"],
      installs: 0,
      restarts: 2,
      envAfter: "SUPATERM_LAN=false\n",
    },
    {
      label: "pressing Enter declines a disruptive update by default",
      installed: true,
      status: { current: false },
      answer: "return",
      env: "SUPATERM_LAN=false\n",
      args: ["--lan"],
      installs: 0,
      restarts: 0,
      envAfter: "SUPATERM_LAN=false\n",
    },
    {
      label: "redirected setup cannot restart an installed service without consent",
      installed: true,
      env: "SUPATERM_LAN=false\n",
      args: ["--lan", "--no-relay"],
      fails: true,
      installs: 0,
      restarts: 0,
      envAfter: "SUPATERM_LAN=false\n",
    },
    {
      label: "no-input suppresses a prompt without authorizing a restart",
      error: "--yes",
      installed: true,
      answer: "y",
      env: "SUPATERM_LAN=false\n",
      args: ["--no-input", "--lan"],
      fails: true,
      installs: 0,
      restarts: 0,
      envAfter: "SUPATERM_LAN=false\n",
    },
    {
      label: "a skipped restart fails and restores both routes",
      error: "was not restarted",
      installed: true,
      env: "SUPATERM_LAN=false\n",
      args: ["--lan", "--no-relay", "--yes"],
      restartSkipped: true,
      fails: true,
      installs: 0,
      restarts: 1,
      envAfter: "SUPATERM_LAN=false\n",
    },
    {
      label: "no service manager records the choice and reports the unavailable service",
      fails: true,
      error: "serve --base-dir",
      installed: false,
      status: { supported: false },
      env: "",
      args: ["--lan"],
      installs: 0,
      restarts: 0,
      envAfter: "SUPATERM_LAN=true\n",
    },
    {
      label: "an upgrade keeps loopback by default",
      installed: true,
      env: "",
      args: ["--yes"],
      installs: 0,
      restarts: 0,
      envAfter: "",
    },
    {
      label: "a new noninteractive installation needs a choice",
      installed: false,
      fails: true,
      env: "",
      args: [],
      installs: 0,
      restarts: 0,
      envAfter: "",
    },
    {
      label: "another home is refused before changing routes",
      installed: true,
      status: { otherBaseDir: "/other" },
      fails: true,
      env: "",
      args: ["--lan", "--no-relay"],
      installs: 0,
      restarts: 0,
      envAfter: "",
    },
    {
      label: "status reflects the server relay fallback when another setting is invalid",
      installed: true,
      reportStatus: true,
      settings: { environmentName: 123 },
      env: "",
      args: ["--json"],
      installs: 0,
      restarts: 0,
      envAfter: "",
      json: { relay: { enabled: false } },
    },
    {
      label: "status reports the host override and defaults without changes",
      installed: true,
      reportStatus: true,
      env: "SUPATERM_HOST=127.0.0.1\n",
      args: ["--json"],
      installs: 0,
      restarts: 0,
      envAfter: "SUPATERM_HOST=127.0.0.1\n",
      json: { lan: { enabled: false, hostOverride: "127.0.0.1" }, relay: { enabled: true } },
    },
  ])("keeps service changes and access settings consistent: $label", (input) =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const baseDir = yield* fs.makeTempDirectoryScoped({ prefix: "supaterm-up-test-" });
      yield* fs.writeFileString(`${baseDir}/service.env`, input.env);
      const settingsPath = `${baseDir}/userdata/settings.json`;
      const policyPath = `${baseDir}/policy.json`;
      if (input.lockRelayOff)
        yield* fs.writeFileString(
          policyPath,
          JSON.stringify({
            schemaVersion: 1,
            organization: "Test",
            settings: { publicRelayEnabled: { value: false, locked: true } },
          }),
        );
      yield* fs.makeDirectory(`${baseDir}/userdata`, { recursive: true });
      yield* fs.writeFileString(
        settingsPath,
        JSON.stringify({ keep: true, publicRelayEnabled: input.relayBefore, ...input.settings }),
      );
      let installs = 0;
      let restarts = 0;
      const status = {
        ...SERVICE,
        installed: input.installed,
        current: input.installed,
        ...input.status,
      };
      let reads = 0;
      const bootService = BootService.BootService.of({
        status: Effect.suspend(() =>
          input.interruptReconcile && ++reads === 2 ? Effect.interrupt : Effect.succeed(status),
        ),
        withStopped: (operation) => operation,
        restart: Effect.sync(() => restarts++).pipe(
          Effect.andThen(
            input.restartFails === true
              ? Effect.fail(new BootService.BootServiceCommandError({ step: "restart" }))
              : Effect.succeed(
                  input.restartSkipped ? ("skipped" as const) : ("restarted" as const),
                ),
          ),
        ),
        install: () =>
          status.otherBaseDir !== undefined
            ? Effect.fail(
                new BootService.BootServiceOtherBaseDirError({
                  installedBaseDir: status.otherBaseDir,
                  baseDir,
                }),
              )
            : input.preflightFails === true
              ? Effect.fail(new BootService.BootServiceInstallError({ cause: "preflight" }))
              : input.installFails === true
                ? Effect.fail(
                    new BootService.BootServicePrerequisiteError({ problem: "linger-disabled" }),
                  )
                : Effect.sync(() => {
                    installs++;
                    return {
                      program: ["supaterm"],
                      baseDir,
                      unitPath: status.unitPath,
                      logPath: status.logPath,
                    };
                  }),
        uninstall: Effect.succeed(false),
      });

      if (input.answer !== undefined) yield* asTerminal;
      const args = ["--base-dir", baseDir, ...input.args];
      const { exit, lines, errors } = yield* Effect.gen(function* () {
        if (input.reportStatus)
          return yield* Command.runWith(statusCommand, { version: packageJson.version })(args);
        return yield* Command.runWith(upCommand, { version: packageJson.version })(args);
      }).pipe(
        Effect.provideService(BootService.BootService, bootService),
        Effect.provideService(HostProcess.Environment, {}),
        input.answer === undefined
          ? (effect) => effect
          : Effect.provideService(Terminal.Terminal, answering(input.answer)),
        Effect.exit,
        Effect.zipWith(
          Effect.all([TestConsole.logLines, TestConsole.errorLines]),
          (exit, [lines, errors]) => ({
            errors: errors.map(String),
            exit,
            lines: lines.map(String),
          }),
        ),
        Effect.provide(
          Layer.mergeAll(
            ConfigProvider.layer(
              ConfigProvider.fromEnv({
                env: input.lockRelayOff ? { SUPATERM_DEV_MANAGED_POLICY_PATH: policyPath } : {},
              }),
            ),
            Layer.fresh(TestConsole.layer),
          ),
        ),
      );
      for (const line of input.prints ?? []) {
        expect(lines.join("\n")).toContain(line.replace("<baseDir>", baseDir));
      }
      if (input.error !== undefined) {
        expect(errors.join("\n")).toContain(input.error);
        expect(lines).toEqual([]);
      }
      if (input.json !== undefined) {
        expect(JSON.parse(lines.join("\n"))).toMatchObject(input.json);
      }
      expect(exit._tag).toBe(
        input.restartFails === true || input.fails === true ? "Failure" : "Success",
      );
      expect({ installs, restarts }).toEqual({
        installs: input.installs,
        restarts: input.restarts,
      });
      expect(JSON.parse(yield* fs.readFileString(settingsPath))).toEqual({
        keep: true,
        publicRelayEnabled: input.relayAfter,
        ...input.settings,
      });
      expect(yield* fs.readFileString(`${baseDir}/service.env`)).toBe(input.envAfter);
    }),
  );
});

it("rewrites only the named service.env keys and keeps the user's lines", () => {
  const before = [
    "# my settings",
    "SUPATERM_PORT=4000",
    "export SUPATERM_LAN=0",
    "SUPATERM_LAN=1",
    "",
  ];
  expect(
    upsertServiceEnv(before.join("\n"), { SUPATERM_LAN: "true", SUPATERM_HOST: undefined }),
  ).toBe(["# my settings", "SUPATERM_PORT=4000", "SUPATERM_LAN=true", ""].join("\n"));
  expect(upsertServiceEnv("", { SUPATERM_LAN: "false" })).toBe("SUPATERM_LAN=false\n");
  expect(
    upsertServiceEnv('SUPATERM_LAN="a\nb"\nCUSTOM="x\nSUPATERM_LAN=y"\nSUPATERM_LAN=true\n', {
      SUPATERM_LAN: "false",
    }),
  ).toBe('SUPATERM_LAN=false\nCUSTOM="x\nSUPATERM_LAN=y"\n');
  expect(
    upsertServiceEnv('SUPATERM_LAN=\u00a0"unused\nCUSTOM=keep\nEND="\nSUPATERM_LAN=true\n', {
      SUPATERM_LAN: "false",
    }),
  ).toBe('SUPATERM_LAN=false\nCUSTOM=keep\nEND="\n');
  const long = `CUSTOM="${"\n".repeat(130_000)}"\n`;
  expect(upsertServiceEnv(`${long}SUPATERM_LAN=true\n`, { SUPATERM_LAN: "false" })).toBe(
    `${long}SUPATERM_LAN=false\n`,
  );
});
