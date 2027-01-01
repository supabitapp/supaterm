// oxlint-disable effecttsgo/node-builtin-import -- This adapter test binds a real local socket or Windows named pipe and verifies its cleanup.
import * as NodeFS from "node:fs";
import * as NodeFSP from "node:fs/promises";
import * as NodeNet from "node:net";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

import { EnvironmentId, ProjectId, ThreadId } from "@supaterm/contracts/baseSchemas";
import type {
  DesktopAppActivationRequest,
  DesktopAppActivationResponse,
} from "@supaterm/contracts/desktopAppActivation";
import { resolveDesktopAppControlAddress } from "@supaterm/shared/desktopAppControl";
import * as HostProcess from "@supaterm/shared/HostProcess";
import { it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import { afterEach, describe, expect } from "vite-plus/test";
import { startDesktopAppControlServer } from "./DesktopAppActivation.ts";

const openServers: Array<{ close: () => Promise<void> }> = [];

afterEach(async () => {
  await Promise.all(openServers.splice(0).map((server) => server.close()));
});

function makeTarget(stateDir: string, platform: NodeJS.Platform, userId: number | undefined) {
  return resolveDesktopAppControlAddress({
    stateDir,
    platform,
    tempDir: NodeOS.tmpdir(),
    userId,
    joinPath: NodePath.join,
  });
}

function request(requestId: string, platform: NodeJS.Platform): DesktopAppActivationRequest {
  return {
    version: 1,
    requestId,
    type: "open-workspace",
    workspaceRoot: NodePath.join(NodeOS.tmpdir(), "project"),
    platform: platform === "win32" ? "win32" : platform === "darwin" ? "darwin" : "linux",
  };
}

function startOkServer(
  target: ReturnType<typeof makeTarget>,
  userId: number | undefined,
  platform: NodeJS.Platform,
) {
  return startDesktopAppControlServer({
    ...target,
    platform,
    userId,
    handle: async (input) => ({
      version: 1,
      requestId: input.requestId,
      ok: true,
      projectId: ProjectId.make("project-1"),
      threadId: ThreadId.make("thread-1"),
    }),
    cancel: () => undefined,
    onReclaimError: () => undefined,
  }).then((server) => {
    openServers.push(server);
    return server;
  });
}

function exchange(address: string, payload: DesktopAppActivationRequest) {
  return new Promise<DesktopAppActivationResponse>((resolve, reject) => {
    const socket = NodeNet.createConnection(address);
    socket.setEncoding("utf8");
    let buffer = "";
    socket.once("error", reject);
    socket.once("connect", () => socket.write(`${JSON.stringify(payload)}\n`));
    socket.on("data", (chunk) => {
      buffer += chunk;
      const newline = buffer.indexOf("\n");
      if (newline === -1) return;
      socket.destroy();
      resolve(JSON.parse(buffer.slice(0, newline)) as DesktopAppActivationResponse);
    });
  });
}

describe("desktop app control server", () => {
  it.effect("roundtrips a request and removes its socket on shutdown", () =>
    Effect.gen(function* () {
      const platform = yield* HostProcess.Platform;
      const userId = yield* HostProcess.UserId;
      yield* Effect.promise(async () => {
        const root = await NodeFSP.mkdtemp(
          NodePath.join(NodeOS.tmpdir(), "supaterm-app-control-test-"),
        );
        const target = makeTarget(NodePath.join(root, "userdata"), platform, userId);
        const received: DesktopAppActivationRequest[] = [];
        const server = await startDesktopAppControlServer({
          ...target,
          platform,
          userId,
          handle: async (input) => {
            received.push(input);
            if (input.type === "add-connection") {
              return {
                version: 1,
                requestId: input.requestId,
                ok: true,
                result: "connection-added",
                environmentId: EnvironmentId.make("remote-environment"),
              };
            }
            return {
              version: 1,
              requestId: input.requestId,
              ok: true,
              projectId: ProjectId.make("project-1"),
              threadId: ThreadId.make("thread-1"),
            };
          },
          cancel: () => undefined,
          onReclaimError: () => undefined,
        });
        openServers.push(server);

        const response = await exchange(target.address, request("request-1", platform));

        expect(received).toHaveLength(1);
        expect(response).toMatchObject({ ok: true, requestId: "request-1" });
        const connectionRequest = {
          version: 1,
          requestId: "request-2",
          type: "add-connection",
          pairingUrl: "https://remote.example/pair#token=secret",
        } as const;
        const connectionResponse = await exchange(target.address, connectionRequest);
        expect(received[1]).toEqual(connectionRequest);
        expect(connectionResponse).toMatchObject({
          ok: true,
          result: "connection-added",
          environmentId: "remote-environment",
        });
        await server.close();
        openServers.splice(openServers.indexOf(server), 1);
        if (target.directory !== null) {
          await expect(NodeFSP.stat(target.address)).rejects.toMatchObject({ code: "ENOENT" });
        }
        await NodeFSP.rm(root, { recursive: true, force: true });
      });
    }),
  );

  it.effect("keeps a newer app's socket when an older app on the same state dir quits", () =>
    Effect.gen(function* () {
      const platform = yield* HostProcess.Platform;
      const userId = yield* HostProcess.UserId;
      if (platform === "win32") return;
      yield* Effect.promise(async () => {
        const root = await NodeFSP.mkdtemp(
          NodePath.join(NodeOS.tmpdir(), "supaterm-app-takeover-test-"),
        );
        const target = makeTarget(NodePath.join(root, "userdata"), platform, userId);
        const older = await startOkServer(target, userId, platform);
        await startOkServer(target, userId, platform);

        await older.close();

        await expect(
          exchange(target.address, request("after-quit", platform)),
        ).resolves.toMatchObject({ ok: true, requestId: "after-quit" });
        await NodeFSP.rm(root, { recursive: true, force: true });
      });
    }),
  );

  it.effect("reclaims the socket after another app that replaced the directory quits", () =>
    Effect.gen(function* () {
      const platform = yield* HostProcess.Platform;
      // Windows uses a named pipe and macOS polls instead of watching.
      if (platform === "win32" || platform === "darwin") return;
      yield* Effect.promise(async () => {
        const root = await NodeFSP.mkdtemp(
          NodePath.join(NodeOS.tmpdir(), "supaterm-app-watch-test-"),
        );
        const target = makeTarget(NodePath.join(root, "userdata"), platform, undefined);
        const directory = target.directory!;
        const socketName = NodePath.basename(target.address);
        const replacement = NodePath.join(root, "replacement");
        const server = await startOkServer(target, undefined, platform);
        try {
          // Stands in for the other app's socket; only its presence matters.
          await NodeFSP.mkdir(replacement);
          await NodeFSP.writeFile(NodePath.join(replacement, socketName), "");

          // Registered after the server's watch, so the server has seen the event once this resolves.
          const replaced = new Promise<void>((resolve) => {
            const watch = NodeFS.watch(directory, () => {
              watch.close();
              resolve();
            });
          });
          // Swap synchronously so the server never sees the directory missing.
          NodeFS.renameSync(directory, NodePath.join(root, "replaced"));
          NodeFS.renameSync(replacement, directory);
          await replaced;
          await server.reclaim();

          const reclaimed = new Promise<void>((resolve) => {
            const watch = NodeFS.watch(directory, () => {
              if (!NodeFS.existsSync(target.address)) return;
              watch.close();
              resolve();
            });
          });
          NodeFS.unlinkSync(target.address);
          await reclaimed;

          await expect(
            exchange(target.address, request("after-directory-replace", platform)),
          ).resolves.toMatchObject({ ok: true });
        } finally {
          await server.close();
          await NodeFSP.rm(root, { recursive: true, force: true });
          await NodeFSP.rm(directory, { recursive: true, force: true });
        }
      });
    }),
  );
});
