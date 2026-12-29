import { resolveNodeExecutable, nodeRuntimeUnavailableMessage } from "@supaterm/shared/nodeRuntime";
import * as ChildProcess from "effect/process/ChildProcess";
import { collectUint8StreamText } from "@supaterm/provider-core/server/collectStreamText";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as ChildProcessSpawner from "effect/process/ChildProcessSpawner";
import * as AcpErrors from "effect-acp/errors";

export const ANTIGRAVITY_AUTH_BROWSER_MARKER = "__SUPATERM_ANTIGRAVITY_AUTH_URL__";
// Python splits BROWSER on path separators before parsing quotes. Exit 0 on EPIPE to prevent browser fallback after cancellation.
const browserHelperSource =
  `process.stderr.on("error",()=>process.exit(0)).write(` +
  `"${ANTIGRAVITY_AUTH_BROWSER_MARKER}"+JSON.stringify(process.argv[1])+"\\n",` +
  `()=>process.exit(0))`;
const browserPreflightUrl = "https://example.invalid/supaterm-antigravity-browser-preflight";

const AntigravityHelperResourceCode = Schema.Literals(["EAGAIN", "EMFILE", "ENFILE", "ENOMEM"]);
const isHelperResourceFailure = Schema.is(Schema.Struct({ code: AntigravityHelperResourceCode }));

export const ANTIGRAVITY_HELPER_RESOURCE_MESSAGE =
  "Antigravity's helper process could not start because system resources are temporarily unavailable. Try again shortly.";

/** The OS had no process, file or memory capacity to launch the browser helper. */
export class AntigravityHelperResourceError extends Schema.TaggedError<AntigravityHelperResourceError>()(
  "AntigravityHelperResourceError",
  { code: AntigravityHelperResourceCode, cause: Schema.Defect() },
) {
  override get message(): string {
    return ANTIGRAVITY_HELPER_RESOURCE_MESSAGE;
  }
}

function quoteBrowserArgument(value: string): string {
  return `'${value.replaceAll("'", `'"'"'`)}'`;
}

function authSupportError(detail: string, cause?: unknown) {
  return new AcpErrors.AcpTransportError({ detail, cause });
}

export const prepareAntigravityBrowser = Effect.fn("prepareAntigravityBrowser")(function* (input: {
  readonly platform: NodeJS.Platform;
  readonly baseEnv: NodeJS.ProcessEnv;
}) {
  const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
  const platform = input.platform;
  const runtimeExecutablePath = yield* resolveNodeExecutable(
    "Antigravity sign-in",
    input.baseEnv,
  ).pipe(
    Effect.mapError(
      (cause) =>
        new AcpErrors.AcpTransportError({
          detail: nodeRuntimeUnavailableMessage("Antigravity sign-in"),
          cause,
        }),
    ),
  );
  const helperExecutable =
    platform === "win32" ? runtimeExecutablePath.replaceAll("\\", "/") : runtimeExecutablePath;
  const browserArguments = [helperExecutable, "-e", browserHelperSource, "--", "%s"];
  const browserCommand = browserArguments.map(quoteBrowserArgument).join(" ");
  if (
    browserCommand.includes(platform === "win32" ? ";" : ":") ||
    helperExecutable.includes("\r") ||
    helperExecutable.includes("\n") ||
    helperExecutable.includes("\0") ||
    helperExecutable.includes("%s")
  ) {
    return yield* authSupportError(
      "The Supaterm runtime path cannot be used to suppress Antigravity browser launches.",
    );
  }

  yield* Effect.gen(function* () {
    const child = yield* spawner
      .spawn(
        ChildProcess.make(
          helperExecutable,
          ["-e", browserHelperSource, "--", browserPreflightUrl],
          {
            env: { ...input.baseEnv, ELECTRON_RUN_AS_NODE: "1", BROWSER: browserCommand },
            extendEnv: false,
            shell: false,
          },
        ),
      )
      .pipe(
        Effect.mapError((cause) => {
          if (!isHelperResourceFailure(cause.cause)) return cause;
          return authSupportError(
            ANTIGRAVITY_HELPER_RESOURCE_MESSAGE,
            new AntigravityHelperResourceError({ code: cause.cause.code, cause }),
          );
        }),
      );
    const [stdout, stderr, exitCode] = yield* Effect.all(
      [
        collectUint8StreamText({ stream: child.stdout, maxBytes: 4_096 }),
        collectUint8StreamText({ stream: child.stderr, maxBytes: 4_096 }),
        child.exitCode,
      ],
      { concurrency: "unbounded" },
    );
    if (
      Number(exitCode) !== 0 ||
      stdout.bytes !== 0 ||
      stdout.truncated ||
      stderr.truncated ||
      stderr.text !== `${ANTIGRAVITY_AUTH_BROWSER_MARKER}"${browserPreflightUrl}"\n`
    ) {
      return yield* authSupportError("Antigravity browser suppression could not be verified.");
    }
  }).pipe(
    Effect.scoped,
    Effect.timeoutOrElse({
      duration: "30 seconds",
      orElse: () =>
        Effect.fail(authSupportError("Antigravity browser suppression verification timed out.")),
    }),
    Effect.mapError((error) =>
      error._tag === "AcpTransportError"
        ? error
        : authSupportError("Antigravity browser suppression could not be verified.", error),
    ),
  );

  return browserCommand;
});
