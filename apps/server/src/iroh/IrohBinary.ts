import * as HostProcess from "@supaterm/shared/HostProcess";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";

export type IrohBinaryResolution =
  | { readonly _tag: "Found"; readonly path: string }
  | { readonly _tag: "Missing" }
  | { readonly _tag: "Unsupported" };

export class IrohBinary extends Context.Service<
  IrohBinary,
  { readonly resolve: Effect.Effect<IrohBinaryResolution> }
>()("supaterm/iroh/IrohBinary") {}

function platformKey(platform: NodeJS.Platform, architecture: string): string | undefined {
  if (platform !== "darwin" && platform !== "linux" && platform !== "win32") return undefined;
  if (architecture !== "arm64" && architecture !== "x64") return undefined;
  return `${platform}-${architecture}`;
}

const make = Effect.gen(function* () {
  const fileSystem = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const platform = yield* HostProcess.Platform;
  const architecture = yield* HostProcess.Architecture;
  const environment = yield* HostProcess.Environment;
  const name = platform === "win32" ? "supaterm-iroh.exe" : "supaterm-iroh";
  const key = platformKey(platform, architecture);
  const overrides = [environment.SUPATERM_IROH_PATH].filter((candidate): candidate is string =>
    Boolean(candidate),
  );
  const bundled =
    key === undefined
      ? []
      : [
          path.resolve(import.meta.dirname, "iroh", key, name),
          path.resolve(import.meta.dirname, "iroh", name),
          path.resolve(import.meta.dirname, "../iroh", name),
          // A desktop package runs the server from <resources>/{app,server}.asar/apps/server/dist
          // and keeps the helper outside the archive, in <resources>/iroh.
          path.resolve(import.meta.dirname, "../../../../iroh", name),
          path.resolve(import.meta.dirname, "../../../../native/iroh/target/release", name),
          path.resolve(import.meta.dirname, "../../../native/iroh/target/release", name),
        ];
  const candidates = [...overrides, ...bundled];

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

  const resolve: Effect.Effect<IrohBinaryResolution> =
    candidates.length === 0
      ? Effect.succeed({ _tag: "Unsupported" })
      : Effect.gen(function* () {
          for (const candidate of candidates) {
            if (yield* isExecutableFile(candidate)) return { _tag: "Found", path: candidate };
          }
          return { _tag: "Missing" };
        });

  return IrohBinary.of({ resolve });
});

export const layer = Layer.effect(IrohBinary, make);
