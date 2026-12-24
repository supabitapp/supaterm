import { assert, it, describe } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import type * as PlatformError from "effect/PlatformError";
import type * as Scope from "effect/Scope";
import * as DateTime from "effect/DateTime";
import * as Option from "effect/Option";

import type { VcsDriverKind } from "@supaterm/contracts/vcs";
import * as VcsDriver from "../VcsDriver.ts";

function normalizePathForComparison(value: string): string {
  return value.replaceAll("\\", "/");
}

export interface VcsDriverFixture<R, E> {
  readonly createRepo: (cwd: string) => Effect.Effect<void, E, R>;
  readonly writeFile: (
    cwd: string,
    relativePath: string,
    contents: string,
  ) => Effect.Effect<void, E, R | FileSystem.FileSystem | Path.Path>;
  readonly ignorePath: (
    cwd: string,
    pattern: string,
  ) => Effect.Effect<void, E, R | FileSystem.FileSystem | Path.Path>;
}

export interface VcsDriverContractSuiteInput<R, E> {
  readonly name: string;
  readonly kind: VcsDriverKind;
  readonly layer: Layer.Layer<
    VcsDriver.VcsDriver | R | FileSystem.FileSystem | Path.Path,
    E,
    never
  >;
  readonly fixture: VcsDriverFixture<R, E>;
}

export function runVcsDriverContractSuite<R, E>(input: VcsDriverContractSuiteInput<R, E>) {
  const makeTmpDir = (
    prefix = `supaterm-${input.kind}-vcs-contract-`,
  ): Effect.Effect<string, PlatformError.PlatformError, FileSystem.FileSystem | Scope.Scope> =>
    Effect.gen(function* () {
      const fileSystem = yield* FileSystem.FileSystem;
      return yield* fileSystem.makeTempDirectoryScoped({ prefix });
    });

  it.layer(input.layer)(`${input.name} VCS driver contract`, (it) => {
    describe("repository detection", () => {
      it.effect("returns null outside a repository", () =>
        Effect.gen(function* () {
          const cwd = yield* makeTmpDir();
          const driver = yield* VcsDriver.VcsDriver;

          assert.equal(yield* driver.detectRepository(cwd), null);
        }),
      );

      it.effect("detects repository identity inside a repository and nested directories", () =>
        Effect.gen(function* () {
          const cwd = yield* makeTmpDir();
          const driver = yield* VcsDriver.VcsDriver;

          yield* input.fixture.createRepo(cwd);
          yield* input.fixture.writeFile(cwd, "src/index.ts", "export const value = 1;\n");
          const identity = yield* driver.detectRepository(cwd);
          assert.equal(identity?.kind, input.kind);
          assert.isTrue(
            normalizePathForComparison(identity?.rootPath ?? "").endsWith(
              normalizePathForComparison(cwd),
            ),
          );
          assert.equal(identity?.freshness.source, "live-local");
          assert.isTrue(DateTime.isDateTime(identity?.freshness.observedAt));
          assert.isTrue(Option.isNone(identity?.freshness.expiresAt ?? Option.none()));

          const path = yield* Path.Path;
          const nestedDir = path.join(cwd, "src");
          const nestedIdentity = yield* driver.detectRepository(nestedDir);
          assert.equal(nestedIdentity?.rootPath, identity?.rootPath);
        }),
      );
    });

    describe("ignored path filtering", () => {
      it.effect("filters ignored paths", () =>
        Effect.gen(function* () {
          const cwd = yield* makeTmpDir();
          const driver = yield* VcsDriver.VcsDriver;

          yield* input.fixture.createRepo(cwd);
          yield* input.fixture.ignorePath(cwd, "*.log");

          const result = yield* driver.filterIgnoredPaths(cwd, [
            "keep.ts",
            "debug.log",
            "nested/error.log",
          ]);

          assert.deepStrictEqual(result, ["keep.ts"]);
        }),
      );

      it.effect("returns empty input unchanged", () =>
        Effect.gen(function* () {
          const cwd = yield* makeTmpDir();
          const driver = yield* VcsDriver.VcsDriver;

          yield* input.fixture.createRepo(cwd);

          assert.deepStrictEqual(yield* driver.filterIgnoredPaths(cwd, []), []);
        }),
      );
    });
  });
}
