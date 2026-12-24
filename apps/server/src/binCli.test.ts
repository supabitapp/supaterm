import { assert, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import type * as Command from "effect/cli/Command";
import * as Layer from "effect/Layer";
import * as TestConsole from "effect/testing/TestConsole";

import { layerCliRuntime, makeCli, runCliWith } from "./binCli.ts";

it.effect("root help stubs describe each subcommand like the subcommand itself", () =>
  Effect.gen(function* () {
    const describe = (cli: Command.Command.Any) =>
      cli.subcommands
        .flatMap((group) => group.commands)
        .map(({ name, alias, description, shortDescription }) => ({
          name,
          alias,
          description,
          shortDescription,
        }));
    const stubs = describe(yield* makeCli({ args: [] }));
    const loaded = describe(yield* makeCli());
    assert.deepStrictEqual(stubs, loaded);
  }),
);

it.effect("makeCli eagerly loads real subcommands for --wizard=true", () =>
  Effect.gen(function* () {
    const cli = yield* makeCli({ args: ["--wizard=true"] });
    const serviceSubcommand = cli.subcommands
      .flatMap((group) => group.commands)
      .find((command) => command.name === "service");
    assert.isDefined(serviceSubcommand);
    const nestedNames = serviceSubcommand.subcommands.flatMap((group) =>
      group.commands.map((command) => command.name),
    );
    assert.include(nestedNames, "status");
    assert.include(nestedNames, "install");
  }),
);

it.effect("runCliWith renders full subcommand help for `supaterm --help true service`", () =>
  Effect.gen(function* () {
    yield* runCliWith(["--help", "true", "service"], { version: "0.0.0" });
    const output = (yield* TestConsole.logLines).map(String).join("\n");

    assert.include(output, "supaterm service");
    assert.include(output, "install");
    assert.include(output, "status");
  }).pipe(Effect.provide(Layer.merge(layerCliRuntime, Layer.fresh(TestConsole.layer)))),
);

it.effect("a usage mistake leaves stdout empty and points to help on stderr", () =>
  Effect.gen(function* () {
    yield* runCliWith(["thread", "start", "."], { version: "0.0.0" }).pipe(Effect.flip);
    const stderr = (yield* TestConsole.errorLines).map(String).join("\n");

    assert.deepStrictEqual(yield* TestConsole.logLines, []);
    assert.include(stderr, "Missing required argument: message");
    assert.include(stderr, "supaterm thread start --help");
  }).pipe(Effect.provide(Layer.merge(layerCliRuntime, Layer.fresh(TestConsole.layer)))),
);
