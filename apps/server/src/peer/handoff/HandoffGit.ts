import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";
import * as Semaphore from "effect/Semaphore";

import { branchNameFromHeadRef } from "../../vcs/gitRefs.ts";
import * as VcsProcess from "../../vcs/VcsProcess.ts";

export const MAX_HANDOFF_BUNDLE_BYTES = 50 * 1024 * 1024;

export interface HandoffPackage {
  readonly bundlePath: string;
  readonly bundleBytes: number;

  readonly branch: string | null;

  readonly tip: string;

  readonly snapshot: string;

  readonly baseRemoteUrl: string | null;
}

export class HandoffNotARepositoryError extends Schema.TaggedError<HandoffNotARepositoryError>()(
  "HandoffNotARepositoryError",
  { cwd: Schema.String },
) {
  override get message(): string {
    return `${this.cwd} is not a git checkout with a commit.`;
  }
}

export class HandoffTooLargeError extends Schema.TaggedError<HandoffTooLargeError>()(
  "HandoffTooLargeError",
  { bundleBytes: Schema.Number },
) {
  override get message(): string {
    return `The unpushed work is ${Math.ceil(this.bundleBytes / 1024 / 1024)} MiB, over the ${MAX_HANDOFF_BUNDLE_BYTES / 1024 / 1024} MiB a handoff carries. Push the branch, then hand off again.`;
  }
}

export class HandoffMissingBaseError extends Schema.TaggedError<HandoffMissingBaseError>()(
  "HandoffMissingBaseError",
  {},
) {
  override get message(): string {
    return "This checkout lacks the commits the handoff builds on, even after fetching. Push the branch where it came from, then hand off again.";
  }
}

export class HandoffBranchCheckedOutError extends Schema.TaggedError<HandoffBranchCheckedOutError>()(
  "HandoffBranchCheckedOutError",
  { branch: Schema.String },
) {
  override get message(): string {
    return `${this.branch} is checked out in another worktree here and differs. Switch that checkout off it, then hand off again.`;
  }
}

export class HandoffBranchDivergedError extends Schema.TaggedError<HandoffBranchDivergedError>()(
  "HandoffBranchDivergedError",
  { branch: Schema.String },
) {
  override get message(): string {
    return `${this.branch} here has commits the handed-off work lacks. Reconcile the branches, then hand off again.`;
  }
}

export class HandoffGitStepError extends Schema.TaggedError<HandoffGitStepError>()(
  "HandoffGitStepError",
  {
    step: Schema.String,
    detail: Schema.optional(Schema.String),
    cause: Schema.optional(Schema.Defect()),
  },
) {
  override get message(): string {
    return this.detail ?? `git ${this.step} failed.`;
  }
}

export type HandoffGitError =
  | HandoffNotARepositoryError
  | HandoffTooLargeError
  | HandoffMissingBaseError
  | HandoffBranchCheckedOutError
  | HandoffBranchDivergedError
  | HandoffGitStepError;

export class HandoffGit extends Context.Service<
  HandoffGit,
  {
    readonly pack: (input: {
      readonly cwd: string;
      readonly handoffId: string;
      readonly outDir: string;
    }) => Effect.Effect<HandoffPackage, HandoffGitError>;

    readonly apply: (input: {
      readonly repoRoot: string;
      readonly worktreePath: string;
      readonly handoffId: string;
      readonly bundlePath: string;
      readonly branch: string | null;
      readonly tip: string;
      readonly snapshot: string;
    }) => Effect.Effect<
      { readonly branch: string | null; readonly undo: Effect.Effect<void> },
      HandoffGitError
    >;
  }
>()("supaterm/peer/handoff/HandoffGit") {}

const IDENTITY = {
  GIT_AUTHOR_NAME: "Supaterm",
  GIT_AUTHOR_EMAIL: "supaterm@users.noreply.github.com",
  GIT_COMMITTER_NAME: "Supaterm",
  GIT_COMMITTER_EMAIL: "supaterm@users.noreply.github.com",
};

const handoffRef = (handoffId: string, name: string) =>
  `refs/supaterm/handoff/${handoffId}/${name}`;

const NO_HOOKS = ["-c", "core.hooksPath=/dev/null"];

const make = Effect.gen(function* () {
  const processes = yield* VcsProcess.VcsProcess;
  const fileSystem = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;

  const git = (
    cwd: string,
    args: ReadonlyArray<string>,
    options: {
      readonly env?: NodeJS.ProcessEnv;
      readonly allowNonZeroExit?: boolean;
      readonly onStdoutChunk?: (chunk: Uint8Array) => void;
    } = {},
  ) =>
    processes
      .run({
        operation: "HandoffGit",
        command: "git",
        cwd,
        args,
        timeoutMs: 120_000,
        ...(options.env === undefined ? {} : { env: options.env }),
        ...(options.onStdoutChunk === undefined ? {} : { onStdoutChunk: options.onStdoutChunk }),
        ...(options.allowNonZeroExit === undefined
          ? {}
          : { allowNonZeroExit: options.allowNonZeroExit }),
      })
      .pipe(
        Effect.mapError(
          (cause) =>
            new HandoffGitStepError({
              step: (args[0] === "-c" ? args[2] : args[0]) ?? "git",
              cause,
            }),
        ),

        Effect.tapError((error) =>
          Effect.logWarning("handoff-git.step-failed", { step: error.step, cause: error.cause }),
        ),
      );

  const out = (cwd: string, args: ReadonlyArray<string>) =>
    git(cwd, args).pipe(Effect.map((result) => result.stdout.trim()));

  const ok = (cwd: string, args: ReadonlyArray<string>) =>
    git(cwd, args, { allowNonZeroExit: true }).pipe(Effect.map((result) => result.exitCode === 0));

  const requirePortableTree = Effect.fn("HandoffGit.requirePortableTree")(function* (
    cwd: string,
    tree: string,
  ) {
    let hasSubmodule = false;
    let partial = "";
    yield* git(cwd, ["ls-tree", "-r", "--format=%(objectmode)", tree], {
      onStdoutChunk: (chunk) => {
        if (hasSubmodule) return;
        const modes = (partial + Buffer.from(chunk).toString("ascii")).split("\n");
        partial = modes.pop() ?? "";
        hasSubmodule = modes.includes("160000");
      },
    });
    if (hasSubmodule) {
      return yield* new HandoffGitStepError({
        step: "ls-tree",
        detail: "Thread moves do not support repositories with Git submodules.",
      });
    }
    const lfs = yield* git(
      cwd,
      [
        "grep",
        "--quiet",
        "--all-match",
        "--extended-regexp",
        "-e",
        "^version https://(git-lfs[.]github[.]com|hawser[.]github[.]com)/spec/v1$",
        "-e",
        "^oid sha256:[0-9a-f]{64}$",
        "-e",
        "^size [0-9]+$",
        tree,
        "--",
      ],
      { allowNonZeroExit: true },
    );
    if (lfs.exitCode !== 1) {
      return yield* new HandoffGitStepError({
        step: "grep",
        detail:
          lfs.exitCode === 0
            ? "Thread moves do not support repositories with Git LFS files."
            : "The checkout could not be checked for Git LFS files.",
      });
    }
  });

  const pack: HandoffGit["Service"]["pack"] = Effect.fn("HandoffGit.pack")(function* (input) {
    if (!(yield* ok(input.cwd, ["rev-parse", "--verify", "HEAD"]))) {
      return yield* new HandoffNotARepositoryError({ cwd: input.cwd });
    }
    const tip = yield* out(input.cwd, ["rev-parse", "HEAD"]);
    yield* requirePortableTree(input.cwd, tip);
    const branchName = yield* git(input.cwd, ["symbolic-ref", "--quiet", "HEAD"], {
      allowNonZeroExit: true,
    });
    const branch = branchName.exitCode === 0 ? branchNameFromHeadRef(branchName.stdout) : null;
    const gitDir = yield* out(input.cwd, ["rev-parse", "--path-format=absolute", "--git-dir"]);
    const indexPath = path.join(gitDir, `supaterm-handoff-index-${input.handoffId}`);

    const snapshot = yield* Effect.gen(function* () {
      const env = { GIT_INDEX_FILE: indexPath, ...IDENTITY };
      yield* git(input.cwd, ["read-tree", "HEAD"], { env });

      yield* git(input.cwd, ["add", "--all", "--", ":/"], { env });
      const tree = (yield* git(input.cwd, ["write-tree"], { env })).stdout.trim();
      yield* requirePortableTree(input.cwd, tree);
      return (yield* git(
        input.cwd,
        ["commit-tree", tree, "-p", tip, "-m", `Supaterm handoff ${input.handoffId}`],
        { env },
      )).stdout.trim();
    }).pipe(
      Effect.ensuring(
        Effect.forEach([indexPath, `${indexPath}.lock`], (file) =>
          fileSystem.remove(file, { force: true }).pipe(Effect.ignore),
        ),
      ),
    );
    const snapshotRef = handoffRef(input.handoffId, "snapshot");
    yield* git(input.cwd, ["update-ref", snapshotRef, snapshot]);
    const bundlePath = path.join(input.outDir, `${input.handoffId}.bundle`);

    yield* git(input.cwd, [
      "bundle",
      "create",
      bundlePath,
      snapshotRef,
      "--not",
      "--remotes=origin",
    ]).pipe(Effect.ensuring(git(input.cwd, ["update-ref", "-d", snapshotRef]).pipe(Effect.ignore)));
    const bundleBytes = Number(
      (yield* fileSystem.stat(bundlePath).pipe(
        Effect.mapError(
          (cause) =>
            new HandoffGitStepError({
              step: "bundle",
              detail: "The bundle was not written.",
              cause,
            }),
        ),
      )).size,
    );
    if (bundleBytes > MAX_HANDOFF_BUNDLE_BYTES) {
      yield* fileSystem.remove(bundlePath, { force: true }).pipe(Effect.ignore);
      return yield* new HandoffTooLargeError({ bundleBytes });
    }
    const remote = yield* git(input.cwd, ["remote", "get-url", "origin"], {
      allowNonZeroExit: true,
    });
    return {
      bundlePath,
      bundleBytes,
      branch,
      tip,
      snapshot,
      baseRemoteUrl: remote.exitCode === 0 ? remote.stdout.trim() : null,
    };
  });

  const applying = yield* Semaphore.make(1);
  const apply: HandoffGit["Service"]["apply"] = Effect.fn("HandoffGit.apply")(function* (input) {
    const fetched = handoffRef(input.handoffId, "snapshot");
    const undo: Array<Effect.Effect<void>> = [];

    const rollback = Effect.suspend(() =>
      Effect.forEach(undo.toReversed(), (step) => step, { discard: true }),
    );
    return yield* Effect.gen(function* () {
      yield* git(input.repoRoot, ["check-ref-format", fetched]);
      if (!(yield* ok(input.repoRoot, ["bundle", "verify", input.bundlePath]))) {
        yield* git(input.repoRoot, ["fetch", "--quiet", "origin"], { allowNonZeroExit: true });
        if (!(yield* ok(input.repoRoot, ["bundle", "verify", input.bundlePath]))) {
          return yield* new HandoffMissingBaseError();
        }
      }
      yield* git(input.repoRoot, [
        "fetch",
        "--quiet",
        "--no-tags",
        input.bundlePath,
        `${fetched}:${fetched}`,
      ]);
      undo.push(git(input.repoRoot, ["update-ref", "-d", fetched]).pipe(Effect.ignore));
      if ((yield* out(input.repoRoot, ["rev-parse", fetched])) !== input.snapshot) {
        return yield* new HandoffGitStepError({
          step: "fetch",
          detail: "The bundle does not hold the snapshot it was sent with.",
        });
      }

      const lineage = yield* out(input.repoRoot, ["rev-list", "--parents", "-n", "1", fetched]);
      if (lineage !== `${input.snapshot} ${input.tip}`) {
        return yield* new HandoffGitStepError({
          step: "fetch",
          detail: "The snapshot was not made on the commit it was sent with.",
        });
      }
      yield* requirePortableTree(input.repoRoot, input.snapshot);

      let branch = input.branch;
      if (branch !== null) {
        const ref = `refs/heads/${branch}`;
        const existing = yield* git(input.repoRoot, ["rev-parse", "--verify", "--quiet", ref], {
          allowNonZeroExit: true,
        });
        if (existing.exitCode === 0) {
          const current = existing.stdout.trim();
          const worktrees = yield* git(input.repoRoot, ["worktree", "list", "--porcelain"]);
          const checkedOut = worktrees.stdout.split("\n").some((line) => line === `branch ${ref}`);
          if (checkedOut && current !== input.tip) {
            return yield* new HandoffBranchCheckedOutError({ branch });
          }
          if (current !== input.tip) {
            if (!(yield* ok(input.repoRoot, ["merge-base", "--is-ancestor", current, input.tip]))) {
              return yield* new HandoffBranchDivergedError({ branch });
            }

            yield* git(input.repoRoot, ["update-ref", ref, input.tip, current]);
            undo.push(
              git(input.repoRoot, ["update-ref", ref, current, input.tip]).pipe(Effect.ignore),
            );
          }
          if (checkedOut) branch = null;
        } else {
          yield* git(input.repoRoot, ["update-ref", ref, input.tip, ""]);

          undo.push(git(input.repoRoot, ["update-ref", "-d", ref, input.tip]).pipe(Effect.ignore));
        }
      }

      if (yield* fileSystem.exists(input.worktreePath).pipe(Effect.orElseSucceed(() => true))) {
        return yield* new HandoffGitStepError({
          step: "worktree",
          detail: "A checkout already sits where this one would go.",
        });
      }

      undo.push(
        git(input.repoRoot, ["worktree", "remove", "--force", input.worktreePath]).pipe(
          Effect.ignore,
        ),
      );
      yield* git(input.repoRoot, [
        ...NO_HOOKS,
        ...(branch === null
          ? ["worktree", "add", "--detach", "--", input.worktreePath, input.tip]
          : ["worktree", "add", "--", input.worktreePath, branch]),
      ]);

      if ((yield* out(input.worktreePath, ["rev-parse", "HEAD"])) !== input.tip) {
        return yield* new HandoffGitStepError({
          step: "worktree",
          detail: "The branch moved while the handed-off work was being checked out.",
        });
      }

      yield* git(input.worktreePath, [
        ...NO_HOOKS,
        "checkout",
        "--no-overlay",
        "--ignore-skip-worktree-bits",
        input.snapshot,
        "--",
        ".",
      ]);

      yield* git(input.worktreePath, [...NO_HOOKS, "reset", "--quiet", input.tip, "--", "."]);
      yield* git(input.repoRoot, ["update-ref", "-d", fetched]).pipe(Effect.ignore);
      return { branch, undo: rollback };
    }).pipe(
      Effect.onError(() => rollback),
      applying.withPermits(1),
    );
  });

  return HandoffGit.of({ pack, apply });
});

export const layer = Layer.effect(HandoffGit, make);
