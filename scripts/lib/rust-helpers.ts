import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import * as ChildProcess from "effect/process/ChildProcess";
import * as ChildProcessSpawner from "effect/process/ChildProcessSpawner";

export const RESOURCE_MONITOR = {
  crate: "native/resource-monitor",
  binary: "supaterm-resource-monitor",
  directory: "resource-monitor",
  label: "resource monitor",
} as const;
export const TRANSPORT_HELPER = {
  crate: "native/iroh",
  binary: "supaterm-iroh",
  directory: "iroh",
  label: "transport helper",
} as const;

/**
 * The Rust helpers every build ships. `directory` is the folder a helper sits
 * in beside the server bundle, in the desktop resources, and in the CLI archive.
 */
export const RUST_HELPERS = [RESOURCE_MONITOR, TRANSPORT_HELPER] as const;
export type RustHelper = (typeof RUST_HELPERS)[number];

export const rustHelperExecutableName = (helper: RustHelper, windows: boolean): string =>
  windows ? `${helper.binary}.exe` : helper.binary;

/** Run from the repository root. `--bin` leaves out a crate's library targets. */
export const rustHelperBuildArgs = (helper: RustHelper): ReadonlyArray<string> => [
  "build",
  "--locked",
  "--release",
  "--bin",
  helper.binary,
  "--manifest-path",
  `${helper.crate}/Cargo.toml`,
];

export class TransportHelperSmokeError extends Schema.TaggedError<TransportHelperSmokeError>()(
  "TransportHelperSmokeError",
  { binaryPath: Schema.String, detail: Schema.String },
) {
  override get message(): string {
    return `${this.binaryPath} failed its start check: ${this.detail}`;
  }
}

const decodeHello = Schema.decodeUnknownOption(
  Schema.fromJsonString(Schema.Struct({ type: Schema.Literal("hello") })),
);

/** The helper greets on stdout, then exits once its stdin closes. */
export const smokeTransportHelper = Effect.fn("smokeTransportHelper")(function* (
  binaryPath: string,
) {
  const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
  const fail = (detail: string) => new TransportHelperSmokeError({ binaryPath, detail });
  const child = yield* spawner
    .spawn(ChildProcess.make(binaryPath, [], { stdin: "ignore", stderr: "inherit" }))
    .pipe(Effect.mapError((cause) => fail(cause.message)));
  const [stdout, exitCode] = yield* Effect.all(
    [child.stdout.pipe(Stream.decodeText(), Stream.mkString), child.exitCode],
    { concurrency: "unbounded" },
  ).pipe(
    Effect.mapError((cause) => fail(cause.message)),
    Effect.timeoutOrElse({
      duration: Duration.seconds(30),
      orElse: () => Effect.fail(fail("no exit within 30s of closing stdin")),
    }),
  );
  const greeting = stdout.split("\n", 1)[0] ?? "";
  if (Number(exitCode) !== 0 || Option.isNone(decodeHello(greeting))) {
    return yield* fail(`exit ${String(exitCode)}, first line "${greeting}"`);
  }
  yield* Effect.log(`[transport-helper] ${binaryPath} greeted and exited cleanly.`);
}, Effect.scoped);
