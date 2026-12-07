import * as HostProcess from "@supaterm/shared/HostProcess";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";

export class IrohBinary extends Context.Service<
  IrohBinary,
  { readonly resolve: Effect.Effect<Option.Option<string>> }
>()("supaterm/iroh/IrohBinary") {}

const make = Effect.gen(function* () {
  const fileSystem = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const platform = yield* HostProcess.Platform;
  const architecture = yield* HostProcess.Architecture;
  const environment = yield* HostProcess.Environment;
  const name = platform === "win32" ? "supaterm-iroh.exe" : "supaterm-iroh";
  const candidates = [
    ...(environment.SUPATERM_IROH_PATH ? [environment.SUPATERM_IROH_PATH] : []),
    path.resolve(import.meta.dirname, "iroh", `${platform}-${architecture}`, name),
    path.resolve(import.meta.dirname, "iroh", name),
    path.resolve(import.meta.dirname, "../iroh", name),
    path.resolve(import.meta.dirname, "../../../../native/iroh/target/release", name),
    path.resolve(import.meta.dirname, "../../../native/iroh/target/release", name),
  ];

  const isExecutableFile = (candidate: string) =>
    fileSystem
      .stat(candidate)
      .pipe(
        Effect.option,
        Effect.map(
          Option.exists(
            (stat) => stat.type === "File" && (platform === "win32" || (stat.mode & 0o111) !== 0),
          ),
        ),
      );

  const resolve = Effect.gen(function* () {
    for (const candidate of candidates) {
      if (yield* isExecutableFile(candidate)) return Option.some(candidate);
    }
    return Option.none<string>();
  });

  return IrohBinary.of({ resolve });
});

export const layer = Layer.effect(IrohBinary, make);
