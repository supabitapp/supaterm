// oxlint-disable effecttsgo/node-builtin-import -- The integration fixture binds the same platform socket or named pipe as the CLI.
import * as NodeFSP from "node:fs/promises";
import * as NodeNet from "node:net";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

import { assert, it } from "@effect/vitest";
import type { DesktopAppActivationRequest } from "@supaterm/contracts/desktopAppActivation";
import { resolveDesktopAppControlAddress } from "@supaterm/shared/desktopAppControl";
import * as HostProcess from "@supaterm/shared/HostProcess";
import * as ConfigProvider from "effect/ConfigProvider";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as CliError from "effect/cli/CliError";
import * as TestConsole from "effect/testing/TestConsole";
import { describe, expect } from "vite-plus/test";

import { layerCliRuntime, runCliWith } from "../binCli.ts";

const setProcessEnv = (name: string, value: string) => {
  const previous = process.env[name];
  process.env[name] = value;
  return () => {
    if (previous === undefined) delete process.env[name];
    else process.env[name] = previous;
  };
};

const runCli = (args: ReadonlyArray<string>, env: Record<string, string> = {}) =>
  runCliWith(args, { version: "0.0.0" }).pipe(
    Effect.provide(
      Layer.mergeAll(
        layerCliRuntime,
        TestConsole.layer,
        ConfigProvider.layer(ConfigProvider.fromEnv({ env })),
      ),
    ),
  );

const pathExists = (path: string) =>
  Effect.promise(() =>
    NodeFSP.stat(path).then(
      () => true,
      () => false,
    ),
  );

async function startFakeDesktop(input: {
  readonly baseDir: string;
  readonly platform: NodeJS.Platform;
  readonly userId: number | undefined;
  readonly reply?: (request: DesktopAppActivationRequest) => unknown;
}) {
  const target = resolveDesktopAppControlAddress({
    stateDir: NodePath.join(input.baseDir, "userdata"),
    platform: input.platform,
    tempDir: NodeOS.tmpdir(),
    userId: input.userId,
    joinPath: NodePath.join,
  });
  if (target.directory !== null) {
    await NodeFSP.mkdir(target.directory, { recursive: true, mode: 0o700 });
    await NodeFSP.unlink(target.address).catch((error: NodeJS.ErrnoException) => {
      if (error.code !== "ENOENT") throw error;
    });
  }

  const received: DesktopAppActivationRequest[] = [];
  const server = NodeNet.createServer((socket) => {
    socket.setEncoding("utf8");
    let buffer = "";
    socket.on("data", (chunk) => {
      buffer += chunk;
      const newline = buffer.indexOf("\n");
      if (newline === -1) return;
      const request = JSON.parse(buffer.slice(0, newline)) as DesktopAppActivationRequest;
      received.push(request);
      const response = input.reply
        ? input.reply(request)
        : {
            version: 1,
            requestId: request.requestId,
            ok: true,
            projectId: "project-1",
            threadId: `thread-${received.length}`,
          };
      socket.end(`${JSON.stringify(response)}\n`);
    });
  });
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(target.address, resolve);
  });

  if (target.directory !== null) await NodeFSP.chmod(target.address, 0o600);

  return {
    directory: target.directory,
    address: target.address,
    received,
    close: async () => {
      await new Promise<void>((resolve) => server.close(() => resolve()));
      if (target.directory !== null) {
        await NodeFSP.unlink(target.address).catch((error: NodeJS.ErrnoException) => {
          if (error.code !== "ENOENT") throw error;
        });
      }
    },
  };
}

const fakeDesktop = Effect.fn(function* (
  input: Omit<Parameters<typeof startFakeDesktop>[0], "platform" | "userId">,
) {
  const platform = yield* HostProcess.Platform;
  const userId = yield* HostProcess.UserId;
  return yield* Effect.acquireRelease(
    Effect.promise(() => startFakeDesktop({ ...input, platform, userId })),
    (server) => Effect.promise(() => server.close()),
  );
});

const withTempDirectory = <A, E, R>(
  prefix: string,
  use: (root: string) => Effect.Effect<A, E, R>,
  tempDir = NodeOS.tmpdir(),
) =>
  Effect.acquireUseRelease(
    Effect.promise(() => NodeFSP.mkdtemp(NodePath.join(tempDir, prefix))),
    use,
    (root) => Effect.promise(() => NodeFSP.rm(root, { recursive: true, force: true })),
  );

describe("supaterm server command safety", () => {
  it.effect("rejects unknown command words without creating a home or project", () =>
    withTempDirectory("supaterm-cli-unknown-", (root) =>
      Effect.gen(function* () {
        const baseDir = NodePath.join(root, "home");
        for (const word of [
          "account",
          "login",
          "clients",
          "conenct",
          "package.json",
          "C:new-project",
        ]) {
          const error = yield* runCli([word, "--base-dir", baseDir]).pipe(
            Effect.provideService(HostProcess.Platform, "linux"),
            Effect.flip,
          );
          expect(String(error)).toContain(`Unknown command "${word}"`);
          expect(yield* pathExists(word)).toBe(word === "package.json");
          expect(yield* pathExists(baseDir)).toBe(false);
        }
      }),
    ),
  );
});

describe("supaterm app", () => {
  it.live.each(["permissions", "owner", "symlink", "missing owner"] as const)(
    "rejects unsafe %s on the socket directory before sending",
    (unsafe) =>
      Effect.gen(function* () {
        const platform = yield* HostProcess.Platform;
        if (platform === "win32") return;
        yield* withTempDirectory(
          "supaterm-app-unsafe-",
          (root) =>
            Effect.gen(function* () {
              yield* Effect.acquireRelease(
                Effect.sync(() => setProcessEnv("TMPDIR", root)),
                (restore) => Effect.sync(restore),
              );
              const baseDir = NodePath.join(root, ".supaterm");
              const userId = yield* HostProcess.UserId;
              assert(userId !== undefined);
              const expectedUserId =
                unsafe === "missing owner" ? undefined : unsafe === "owner" ? userId + 1 : userId;
              const desktop = yield* fakeDesktop({ baseDir }).pipe(
                Effect.provideService(HostProcess.UserId, expectedUserId),
              );
              const directory = desktop.directory;
              assert(directory !== null);
              if (unsafe === "permissions") {
                yield* Effect.promise(() => NodeFSP.chmod(directory, 0o755));
              } else if (unsafe === "symlink") {
                const moved = NodePath.join(root, "moved");
                yield* Effect.promise(() => NodeFSP.rename(directory, moved));
                yield* Effect.promise(() => NodeFSP.symlink(moved, directory));
              }
              const result = yield* runCli(["app"]).pipe(
                Effect.provideService(HostProcess.HomeDirectory, root),
                Effect.provideService(HostProcess.UserId, expectedUserId),
                Effect.result,
              );
              expect(desktop.received).toEqual([]);
              expect(result).toMatchObject({
                _tag: "Failure",
                failure: { _tag: "DesktopAppUnreachableError" },
              });
              // The directory problem keeps its cause in the report, not only "start the desktop app".
              assert(result._tag === "Failure");
              expect(CliError.getUserMessage(result.failure)).toBeUndefined();
            }).pipe(Effect.scoped),
          "/tmp",
        );
      }),
  );

  it.effect("uses SUPATERM_HOME or --base-dir and sends the default or explicit path", () =>
    withTempDirectory("supaterm-app-command-test-", (root) =>
      Effect.gen(function* () {
        const baseDir = NodePath.join(root, "supaterm-home");
        const explicitPath = NodePath.join(root, "project");
        const platform = yield* HostProcess.Platform;
        const workingDirectory = yield* HostProcess.WorkingDirectory;
        const desktop = yield* fakeDesktop({ baseDir });

        yield* runCli(["app"], { SUPATERM_HOME: baseDir });
        yield* runCli(["app", explicitPath, "--base-dir", baseDir]);

        expect(
          desktop.received.map((request) =>
            request.type === "open-workspace" ? request.workspaceRoot : null,
          ),
        ).toEqual([workingDirectory, explicitPath]);
        expect(
          desktop.received.every(
            (request) => request.type === "open-workspace" && request.platform === platform,
          ),
        ).toBe(true);
      }).pipe(Effect.scoped),
    ),
  );
});

describe("desktop connection platform support", () => {
  it.effect("refuses to send pairing credentials to an unverified Windows pipe", () =>
    Effect.gen(function* () {
      const error = yield* runCli([
        "app",
        "connection",
        "add",
        "https://remote.example/pair#token=secret",
      ]).pipe(Effect.provideService(HostProcess.Platform, "win32"), Effect.flip);
      expect(error).toMatchObject({ _tag: "DesktopAppConnectionPlatformUnsupportedError" });
    }),
  );
});

describe.skipIf(HostProcess.Platform.defaultValue() === "win32")(
  "supaterm app connection add",
  () => {
    const pairingUrl = "https://remote.example/pair#token=secret-pairing-token";

    it.effect.each([
      { invitation: pairingUrl, payload: { pairingUrl } },
      {
        invitation: "violin garden tiger lamp",
        payload: { pairingWords: "violin garden tiger lamp" },
      },
    ])("sends invitation #%# privately to desktop", ({ invitation, payload }) =>
      withTempDirectory("supaterm-app-pair-", (baseDir) =>
        Effect.gen(function* () {
          const desktop = yield* fakeDesktop({
            baseDir,
            reply: (request) => ({
              version: 1,
              requestId: request.requestId,
              ok: true,
              result: "connection-added",
              environmentId: "remote-environment",
            }),
          });
          yield* runCli(["app", "connection", "add", invitation, "--base-dir", baseDir]);
          expect(desktop.received).toEqual([
            {
              version: 1,
              requestId: expect.any(String),
              type: "add-connection",
              ...payload,
            },
          ]);
          const output = (yield* TestConsole.logLines).join("\n");
          expect(output).toContain("Connection is available in Supaterm (remote-environment).");
          expect(output).not.toContain("secret-pairing-token");
          expect(output).not.toContain(invitation);
        }).pipe(Effect.scoped),
      ),
    );

    it.effect("rejects a malformed link without contacting the desktop or exposing it", () =>
      withTempDirectory("supaterm-app-bad-pair-", (baseDir) =>
        Effect.gen(function* () {
          const desktop = yield* fakeDesktop({ baseDir });
          const error = yield* runCli([
            "app",
            "connection",
            "add",
            "https://remote.example/pair#secret-pairing-token",
            "--base-dir",
            baseDir,
          ]).pipe(Effect.flip);
          expect(error).toMatchObject({ _tag: "DesktopAppInvitationInvalidError" });
          expect(JSON.stringify(error)).not.toContain("secret-pairing-token");
          expect(desktop.received).toHaveLength(0);
        }).pipe(Effect.scoped),
      ),
    );

    it.effect("rejects SSH sessions before contacting the desktop", () =>
      withTempDirectory("supaterm-app-pair-ssh-", (baseDir) =>
        Effect.gen(function* () {
          const error = yield* runCli(
            ["app", "connection", "add", pairingUrl, "--base-dir", baseDir],
            { SSH_TTY: "/dev/pts/1" },
          ).pipe(Effect.flip);
          expect(error).toMatchObject({ _tag: "DesktopAppSshUnsupportedError" });
        }),
      ),
    );

    it.effect.each([
      "invalid-request",
      "pairing-failed",
      "connection-save-failed",
      "request-timeout",
      "request-busy",
    ] as const)("reports a desktop %s response without claiming success", (code) =>
      withTempDirectory("supaterm-app-pair-fail-", (baseDir) =>
        Effect.gen(function* () {
          yield* fakeDesktop({
            baseDir,
            reply: (request) => ({
              version: 1,
              requestId: request.requestId,
              ok: false,
              code,
              message: "Could not complete request.",
            }),
          });
          const error = yield* runCli([
            "app",
            "connection",
            "add",
            pairingUrl,
            "--base-dir",
            baseDir,
          ]).pipe(Effect.flip);
          expect(error).toMatchObject({ _tag: "DesktopAppConnectionFailedError", code });
          if (code === "invalid-request") expect(String(error)).toContain("Update the desktop app");
          if (code === "request-timeout") expect(String(error)).toContain("may still finish");
          expect((yield* TestConsole.logLines).join("\n")).not.toContain("Connection is available");
        }).pipe(Effect.scoped),
      ),
    );

    it.effect("rejects a workspace success response to a connection request", () =>
      withTempDirectory("supaterm-app-pair-wrong-", (baseDir) =>
        Effect.gen(function* () {
          yield* fakeDesktop({ baseDir });
          const error = yield* runCli([
            "app",
            "connection",
            "add",
            pairingUrl,
            "--base-dir",
            baseDir,
          ]).pipe(Effect.flip);
          expect(error).toMatchObject({
            _tag: "DesktopAppConnectionFailedError",
            code: "invalid-request",
          });
        }).pipe(Effect.scoped),
      ),
    );

    it.effect("refuses a socket readable by other users without sending credentials", () =>
      withTempDirectory("supaterm-app-public-socket-", (baseDir) =>
        Effect.gen(function* () {
          const desktop = yield* fakeDesktop({ baseDir });
          yield* Effect.promise(() => NodeFSP.chmod(desktop.address, 0o660));
          const error = yield* runCli([
            "app",
            "connection",
            "add",
            pairingUrl,
            "--base-dir",
            baseDir,
          ]).pipe(Effect.flip);
          expect(error).toMatchObject({ _tag: "DesktopAppConnectionUnavailableError" });
          expect(desktop.received).toHaveLength(0);
        }).pipe(Effect.scoped),
      ),
    );

    it.effect("refuses a symlinked socket without sending credentials", () =>
      withTempDirectory("supaterm-app-symlink-socket-", (baseDir) =>
        Effect.gen(function* () {
          const desktop = yield* fakeDesktop({ baseDir });
          const realAddress = `${desktop.address}.real`;
          yield* Effect.acquireRelease(
            Effect.promise(async () => {
              await NodeFSP.rename(desktop.address, realAddress);
              await NodeFSP.symlink(realAddress, desktop.address);
            }),
            () =>
              Effect.promise(async () => {
                await NodeFSP.unlink(desktop.address);
                await NodeFSP.rename(realAddress, desktop.address);
              }),
          );
          const error = yield* runCli([
            "app",
            "connection",
            "add",
            pairingUrl,
            "--base-dir",
            baseDir,
          ]).pipe(Effect.flip);
          expect(error).toMatchObject({ _tag: "DesktopAppConnectionUnavailableError" });
          expect(desktop.received).toHaveLength(0);
        }).pipe(Effect.scoped),
      ),
    );

    it.effect("refuses a socket owned by a different user without sending the link", () =>
      withTempDirectory("supaterm-app-untrusted-", (baseDir) =>
        Effect.gen(function* () {
          const desktop = yield* fakeDesktop({ baseDir });
          const error = yield* runCli([
            "app",
            "connection",
            "add",
            pairingUrl,
            "--base-dir",
            baseDir,
          ]).pipe(Effect.flip);
          expect(error).toMatchObject({
            _tag: "DesktopAppConnectionUnavailableError",
            cause: { message: "The desktop control socket is not private to the current user." },
          });
          expect(desktop.received).toHaveLength(0);
        }).pipe(Effect.provideService(HostProcess.UserId, Number.MAX_SAFE_INTEGER), Effect.scoped),
      ),
    );

    it.effect("opens a directory named connection with an explicit relative path", () =>
      withTempDirectory("supaterm-app-connection-dir-", (baseDir) =>
        Effect.gen(function* () {
          const desktop = yield* fakeDesktop({ baseDir });
          yield* runCli(["app", "./connection", "--base-dir", baseDir]);
          expect(desktop.received[0]).toMatchObject({
            type: "open-workspace",
            workspaceRoot: NodePath.resolve("connection"),
          });
        }).pipe(Effect.scoped),
      ),
    );
  },
);
