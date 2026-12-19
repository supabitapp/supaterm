import { AuthFilesystemWriteScope, EnvironmentId, ProjectId } from "@supaterm/contracts";
import { describe, it } from "@effect/vitest";
import * as Effect from "effect/Effect";

import type { EnvironmentProject } from "../src/state/models.ts";
import { v2ShellSnapshot } from "../src/state/orchestrationV2TestFixtures.ts";
import * as Story from "../testkit/story/Story.ts";

const { Commands } = Story;

const ENV_ID = EnvironmentId.make("target");
const SCRATCH_PROJECT_ID = ProjectId.make("scratch");

const SCRATCH_PROJECT: EnvironmentProject = {
  id: SCRATCH_PROJECT_ID,
  environmentId: ENV_ID,
  title: "Scratch",
  workspaceRoot: "/scratch",
  repositoryIdentity: null,
  defaultModelSelection: null,
  scripts: [],
  createdAt: "2026-10-01T12:00:00.000Z",
  updatedAt: "2026-10-01T12:00:00.000Z",
  isScratch: true,
};

describe("Spec: Project Commands and Optimistic File Overlays", () => {
  it.effect("reopens cached files with SWR while revalidating from the host", () => {
    const target = Commands.host(ENV_ID, { label: "Target Host" });
    const foo = { cwd: "/repo", relativePath: "foo" } as const;

    return Story.make({ name: "project-read-file-swr", hosts: [target] })(
      Commands.serveProjectFiles(target, {
        files: { foo: "old" },
        scratchProjectId: SCRATCH_PROJECT_ID,
        scopes: [AuthFilesystemWriteScope],
      }),
      Commands.connect(target),

      Commands.file(target, foo, "open"),
      Commands.expectFile(target, foo, { contents: "old", readCount: 1 }),
      Commands.file(target, foo, "close"),

      Commands.setHostFiles(target, { files: { foo: "saved elsewhere" } }),
      Commands.file(target, foo, { open: { expectWarmContents: "old" } }),
      Commands.expectFile(target, foo, { contents: "saved elsewhere", readCount: 2 }),
      Commands.file(target, foo, "close"),
    );
  });

  it.effect(
    "retains saved overlays on read failure, clears them on confirming refresh, and keeps newer drafts",
    () => {
      const target = Commands.host(ENV_ID, { label: "Target Host" });
      const bar = { cwd: "/repo", relativePath: "bar" } as const;

      return Story.make({ name: "project-optimistic-file-overlay", hosts: [target] })(
        Commands.serveProjectFiles(target, {
          files: { bar: "old" },
          scratchProjectId: SCRATCH_PROJECT_ID,
          scopes: [AuthFilesystemWriteScope],
        }),
        Commands.connect(target),

        Commands.file(target, bar, "open"),
        Commands.expectFile(target, bar, { contents: "old", rememberAs: "bar-original" }),

        Commands.setFileOverlay(target, bar, {
          fromRemembered: "bar-original",
          contents: "saved",
          saved: true,
        }),
        Commands.setHostFiles(target, { failReads: true }),
        Commands.file(target, bar, "refresh"),
        Commands.expectFile(target, bar, { failed: true }),
        Commands.expectOverlay(target, bar, "saved"),

        Commands.setHostFiles(target, { failReads: false }),
        Commands.file(target, bar, "refresh"),
        Commands.expectFile(target, bar, { contents: "old", sameAs: "bar-original" }),
        Commands.expectOverlay(target, bar, null),

        Commands.setFileOverlay(target, bar, {
          fromRemembered: "bar-original",
          contents: "newer draft",
          saved: false,
        }),
        Commands.file(target, bar, "refresh"),
        Commands.expectFile(target, bar, { contents: "old" }),
        Commands.expectOverlay(target, bar, "newer draft"),
      );
    },
  );

  const cachedScratch = (cached: EnvironmentProject) => {
    const target = Commands.host(ENV_ID, { serverConfig: { scratchWorkspaceRoot: "/scratch/" } });
    const source = cached.environmentId === ENV_ID ? target : Commands.host(cached.environmentId);
    const { environmentId, isScratch: _, ...project } = cached;
    return {
      target,
      run: Story.make({
        name: "cached-scratch",
        hosts: source === target ? [target] : [target, source],
        initialNetworkStatus: "offline",
        seedStorage: (storage) => {
          storage.shellCache.set(environmentId, {
            ...v2ShellSnapshot,
            projects: [project],
            threads: [],
          });
        },
      }),
      setup: [
        Story.Host.configure(
          target,
          "hold the shell refresh while opening the cached project",
          (host) => {
            host.setHttpHandler("/api/orchestration/shell", () => Effect.never);
          },
        ),
        Story.do("persist the server config", (state) => {
          state.storage.serverConfigCache.set(ENV_ID, state.host(target).serverConfig);
        }),
        Commands.serveProjectFiles(target, {
          scratchProjectId: SCRATCH_PROJECT_ID,
          scopes: [AuthFilesystemWriteScope],
        }),
        Story.Client.registerBearer(target),
        ...(source === target ? [] : [Story.Client.registerBearer(source)]),
        Story.Client.awaitPhase(target, "offline"),
        Commands.awaitCachedProject(target, cached),
      ],
    };
  };

  it.effect("opens cached scratch while offline, connecting and connected", () => {
    const { target, run, setup } = cachedScratch(SCRATCH_PROJECT);
    return run(
      ...setup,
      Commands.expectCachedScratch(target, SCRATCH_PROJECT),
      Commands.gateSession(target, [AuthFilesystemWriteScope]),
      Story.Client.retryNow(target),
      Story.Client.awaitPhase(target, "connecting"),
      Commands.expectCachedScratch(target, SCRATCH_PROJECT),
      Commands.releaseSessionGate(target),
      Story.Client.awaitConnected(target),
      Commands.expectCachedScratch(target, SCRATCH_PROJECT),
    );
  });

  it.effect.each([
    {
      reason: "different environment",
      cached: { ...SCRATCH_PROJECT, environmentId: EnvironmentId.make("other") },
    },
    {
      reason: "changed scratch root",
      cached: { ...SCRATCH_PROJECT, workspaceRoot: "/old-scratch" },
    },
  ])("asks the host for scratch after a $reason", ({ cached }) => {
    const { target, run, setup } = cachedScratch(cached);
    return run(
      ...setup,
      Story.Client.retryNow(target),
      Story.Client.awaitConnected(target),
      Commands.openScratch(target, "start"),
      Commands.openScratch(target, { deliver: SCRATCH_PROJECT }),
    );
  });

  it.effect("suspends openScratch until the created project arrives in the client store", () => {
    const target = Commands.host(ENV_ID, { label: "Target Host" });

    return Story.make({ name: "project-open-scratch-arrival", hosts: [target] })(
      Commands.serveProjectFiles(target, {
        scratchProjectId: SCRATCH_PROJECT_ID,
        scopes: [AuthFilesystemWriteScope],
      }),
      Commands.connect(target),

      Commands.openScratch(target, "start"),
      Commands.openScratch(target, { deliver: SCRATCH_PROJECT }),
    );
  });
});
