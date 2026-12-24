import { assert, it } from "@effect/vitest";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";

import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import * as HostProcess from "@supaterm/shared/HostProcess";
import * as FileSystem from "effect/FileSystem";
import * as ChildProcess from "effect/process/ChildProcess";
import * as ChildProcessSpawner from "effect/process/ChildProcessSpawner";
import * as TestClock from "effect/testing/TestClock";

import * as ServerConfig from "../config.ts";
import * as VcsProcess from "../vcs/VcsProcess.ts";
import * as GitWorkflowService from "./GitWorkflowService.ts";
import * as GitVcsDriver from "../vcs/GitVcsDriver.ts";
import * as VcsDriverRegistry from "../vcs/VcsDriverRegistry.ts";

const layerGitWorkflow = (platformLayer: Layer.Layer<never> = Layer.empty) =>
  GitWorkflowService.layerGitOnly.pipe(
    Layer.provide(VcsDriverRegistry.layer),
    Layer.provideMerge(GitVcsDriver.layer),
    Layer.provideMerge(VcsProcess.layer),
    Layer.provideMerge(
      ServerConfig.layerTest(process.cwd(), { prefix: "supaterm-git-workflow-" }).pipe(
        Layer.provide(Layer.mergeAll(NodeServices.layer, NodeCrypto.layer)),
      ),
    ),
    Layer.provideMerge(platformLayer),
    Layer.provideMerge(Layer.mergeAll(NodeServices.layer, NodeCrypto.layer)),
  );

it.layer(Layer.mergeAll(NodeServices.layer, NodeCrypto.layer))("GitWorkflowService", (it) => {
  it.effect("finds a name among the refs of every namespace", () =>
    Effect.gen(function* () {
      const fileSystem = yield* FileSystem.FileSystem;
      const cwd = yield* fileSystem.makeTempDirectoryScoped({ prefix: "supaterm-ref-named-" });
      const workflow = yield* GitWorkflowService.GitWorkflowService;
      const driver = yield* GitVcsDriver.GitVcsDriver;
      for (const args of [
        ["init", "-b", "main"],
        ["-c", "user.email=t@t", "-c", "user.name=t", "commit", "--allow-empty", "-m", "init"],
        ["update-ref", "refs/remotes/upstream/feature/topic", "HEAD"],
        ["symbolic-ref", "refs/remotes/origin/alias", "refs/heads/main"],
        ["update-ref", "refs/mirror/origin/mirrored", "HEAD"],
      ]) {
        yield* driver.execute({ operation: "test.setupRepo", cwd, args });
      }
      const found = yield* Effect.forEach(
        ["main", "feature/topic", "alias", "mirrored", "supaterm/renamed", "feature/*"],
        (refName) => workflow.hasRefNamed({ cwd, refName }),
      );
      assert.deepEqual(found, [true, true, true, true, false, false]);
    }).pipe(Effect.scoped, Effect.provide(layerGitWorkflow())),
  );

  it.effect.each([
    { local: "an untracked file", file: "notes/local.txt", staged: false, blocked: false },
    { local: "an unstaged edit", file: "edited.txt", staged: false, blocked: false },
    { local: "a staged edit", file: "edited.txt", staged: true, blocked: false },
    { local: "an edit upstream also made", file: "shared.txt", staged: false, blocked: true },
    { local: "an untracked file upstream adds", file: "new/a.txt", staged: false, blocked: true },
    { local: "an ignored file upstream adds", file: ".env", staged: false, blocked: true },
    { local: "a commit in a submodule", file: "lib/edited.txt", staged: false, blocked: false },
  ])("automatic pull keeps $local in place", ({ file, staged, blocked }) =>
    Effect.gen(function* () {
      const fileSystem = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const driver = yield* GitVcsDriver.GitVcsDriver;
      const workflow = yield* GitWorkflowService.GitWorkflowService;
      const root = yield* fileSystem.makeTempDirectoryScoped({ prefix: "supaterm-auto-pull-" });
      const remote = path.join(root, "remote");
      const cwd = path.join(root, "checkout");
      const git = (cwd: string, ...args: ReadonlyArray<string>) =>
        driver
          .execute({
            operation: "test.setupRepo",
            cwd,
            args: ["-c", "user.email=t@t", "-c", "user.name=t", ...args],
          })
          .pipe(Effect.map((result) => result.stdout.trimEnd()));
      const write = (repo: string, name: string, text: string) =>
        fileSystem
          .makeDirectory(path.dirname(path.join(repo, name)), { recursive: true })
          .pipe(Effect.andThen(fileSystem.writeFileString(path.join(repo, name), text)));

      yield* git(root, "init", "-b", "main", remote);
      yield* write(remote, "edited.txt", "base\n");
      yield* write(remote, "shared.txt", "base\n");
      yield* write(remote, ".gitignore", ".env\n");
      yield* git(remote, "add", ".");
      yield* git(remote, "commit", "-m", "base");
      const submodule = path.join(root, "submodule");
      yield* git(root, "clone", remote, submodule);
      const allowFile = ["-c", "protocol.file.allow=always"];
      yield* git(remote, ...allowFile, "submodule", "add", submodule, "lib");
      yield* git(remote, "commit", "-m", "submodule");
      yield* git(root, ...allowFile, "clone", "--recurse-submodules", remote, cwd);
      for (const key of [
        "pull.rebase",
        "merge.autoStash",
        "rebase.autoStash",
        "submodule.recurse",
      ]) {
        yield* git(cwd, "config", key, "true");
      }
      yield* write(remote, "shared.txt", "upstream\n");
      yield* write(remote, "new/a.txt", "upstream\n");
      yield* write(remote, ".env", "upstream\n");
      yield* git(remote, "add", ".");
      yield* git(remote, "add", "--force", ".env");
      yield* git(remote, "commit", "-m", "upstream");
      yield* git(cwd, "fetch");
      yield* write(cwd, file, "mine\n");
      if (staged) yield* git(cwd, "add", file);
      if (file.startsWith("lib/")) {
        yield* git(path.join(cwd, "lib"), "commit", "-am", "local submodule work");
      }
      const statusBefore = yield* git(cwd, "status", "--porcelain");
      const headBefore = yield* git(cwd, "rev-parse", "HEAD");

      const result = yield* workflow.autoPullDefaultBranch(cwd, "main");

      assert.deepStrictEqual(
        result,
        blocked
          ? { status: "blocked", block: { paths: [file], fileCount: 1 } }
          : { status: "pulled", refName: "main", upstreamRef: "origin/main" },
      );
      assert.equal(
        yield* git(cwd, "rev-parse", "HEAD"),
        blocked ? headBefore : yield* git(remote, "rev-parse", "HEAD"),
      );
      assert.equal(yield* git(cwd, "status", "--porcelain"), statusBefore);
      assert.equal(yield* fileSystem.readFileString(path.join(cwd, file)), "mine\n");
    }).pipe(Effect.scoped, Effect.provide(layerGitWorkflow())),
  );

  // Status polls on a WSL drive mount relax the stat check while the index refresh runs.
  it.effect.skipIf(HostProcess.Platform.defaultValue() === "win32")(
    "shows a WSL drive checkout's hidden edit once a slow refresh finishes, and never pulls over it",
    () =>
      Effect.gen(function* () {
        const fileSystem = yield* FileSystem.FileSystem;
        const remote = yield* fileSystem.makeTempDirectoryScoped({
          prefix: "supaterm-wsl-remote-",
        });
        const mountPoint = yield* fileSystem.realPath(
          yield* fileSystem.makeTempDirectoryScoped({ prefix: "supaterm-wsl-drive-" }),
        );
        // The first refresh is held until released; any later one counts as slow and never ends.
        const refreshHeld = yield* Deferred.make<void>();
        const releaseRefresh = yield* Deferred.make<void>();
        const laterRefreshStarted = yield* Deferred.make<void>();
        const testDone = yield* Deferred.make<void>();
        let refreshes = 0;
        let released = false;
        const holdRefreshes = Layer.effect(
          ChildProcessSpawner.ChildProcessSpawner,
          Effect.map(ChildProcessSpawner.ChildProcessSpawner, (delegate) =>
            ChildProcessSpawner.make((command) =>
              Effect.map(delegate.spawn(command), (handle) => {
                if (!ChildProcess.isStandardCommand(command) || !command.args.includes("--refresh"))
                  return handle;
                const hold =
                  ++refreshes === 1
                    ? Deferred.succeed(refreshHeld, undefined).pipe(
                        Effect.andThen(Deferred.await(releaseRefresh)),
                      )
                    : released
                      ? Deferred.succeed(laterRefreshStarted, undefined).pipe(
                          Effect.andThen(Deferred.await(testDone)),
                        )
                      : Effect.void;
                return ChildProcessSpawner.makeHandle({
                  ...handle,
                  exitCode: hold.pipe(Effect.andThen(handle.exitCode)),
                });
              }),
            ),
          ),
        );
        const onWslDrive = Layer.mergeAll(
          holdRefreshes,
          Layer.succeed(HostProcess.Platform, "linux"),
          Layer.effect(
            FileSystem.FileSystem,
            Effect.map(FileSystem.FileSystem, (delegate) => ({
              ...delegate,
              readFileString: (path: string, encoding?: string) =>
                path === "/proc/self/mountinfo"
                  ? Effect.succeed(
                      [
                        "1 0 8:32 / / rw,relatime - ext4 /dev/sdc rw",
                        `2 1 0:52 / ${mountPoint} rw - 9p C:\\134 rw,aname=drvfs;path=C:\\`,
                      ].join("\n"),
                    )
                  : delegate.readFileString(path, encoding),
            })),
          ),
        ).pipe(Layer.provide(Layer.mergeAll(NodeServices.layer, NodeCrypto.layer)));

        yield* Effect.gen(function* () {
          const driver = yield* GitVcsDriver.GitVcsDriver;
          const workflow = yield* GitWorkflowService.GitWorkflowService;
          const path = yield* Path.Path;
          const git = (cwd: string, args: ReadonlyArray<string>) =>
            driver
              .execute({
                operation: "test.setupRepo",
                cwd,
                args: ["-c", "user.email=t@t", "-c", "user.name=t", ...args],
              })
              .pipe(Effect.map((result) => result.stdout.trim()));
          const cwd = path.join(mountPoint, "repo");
          const assetPath = path.join(cwd, "asset.txt");
          yield* git(remote, ["init", "--bare", "-b", "main"]);
          yield* git(mountPoint, ["init", "-b", "main", "repo"]);
          // The host's own Git config may already relax the stat check; pin Git's default.
          yield* git(cwd, ["config", "core.checkStat", "default"]);
          yield* git(cwd, ["config", "core.trustctime", "true"]);
          yield* fileSystem.writeFileString(assetPath, "original\n");
          // An mtime older than the index keeps Git's racy-entry check from reading the file anyway.
          yield* fileSystem.utimes(assetPath, 1, 1);
          yield* git(cwd, ["add", "."]);
          yield* git(cwd, ["commit", "-m", "asset"]);
          yield* git(cwd, ["remote", "add", "origin", remote]);
          yield* fileSystem.writeFileString(assetPath, "upstream\n");
          yield* git(cwd, ["commit", "-am", "upstream"]);
          yield* git(cwd, ["push", "-u", "origin", "main"]);
          yield* git(cwd, ["reset", "--keep", "HEAD~1"]);
          yield* fileSystem.utimes(assetPath, 1, 1);
          yield* git(cwd, ["update-index", "--really-refresh"]);
          const head = yield* git(cwd, ["rev-parse", "HEAD"]);
          // Same size and mtime, new inode and contents.
          yield* fileSystem.writeFileString(`${assetPath}.copy`, "modified\n");
          yield* fileSystem.utimes(`${assetPath}.copy`, 1, 1);
          yield* fileSystem.rename(`${assetPath}.copy`, assetPath);

          const poll = yield* driver
            .statusDetailsLocal(cwd, { includeNumstat: false })
            .pipe(Effect.forkChild);
          yield* Deferred.await(refreshHeld);
          yield* TestClock.adjust("3 seconds");
          assert.isFalse((yield* Fiber.join(poll)).hasWorkingTreeChanges);

          assert.deepStrictEqual(yield* workflow.autoPullDefaultBranch(cwd, "main"), {
            status: "blocked",
            block: { paths: ["asset.txt"], fileCount: 1 },
          });
          assert.equal(yield* git(cwd, ["rev-parse", "HEAD"]), head);

          // The refresh leaves the dirty entry stale, so the index stays byte for byte the same.
          released = true;
          yield* Deferred.succeed(releaseRefresh, undefined);
          for (const _ of [1, 2]) {
            const status = yield* Effect.raceFirst(
              driver.statusDetailsLocal(cwd),
              Deferred.await(laterRefreshStarted).pipe(
                Effect.andThen(Effect.die("a poll waited on another timed index refresh")),
              ),
            );
            assert.deepStrictEqual(status.workingTree.files, [
              { path: "asset.txt", insertions: 1, deletions: 1 },
            ]);
          }
        }).pipe(
          Effect.ensuring(
            Deferred.succeed(releaseRefresh, undefined).pipe(
              Effect.andThen(Deferred.succeed(testDone, undefined)),
            ),
          ),
          Effect.provide(layerGitWorkflow(onWslDrive)),
        );
      }).pipe(Effect.scoped),
  );
});
