// oxlint-disable effecttsgo/global-timers -- The Node socket client owns its response deadline and clears it on every completion path.
// oxlint-disable-next-line effecttsgo/node-builtin-import -- Effect stat follows symlinks; IPC ownership validation requires lstat.
import * as NodeFSP from "node:fs/promises";
import * as NodeNet from "node:net";
import * as NodeOS from "node:os";

import {
  DESKTOP_APP_ACTIVATION_PROTOCOL_VERSION,
  DESKTOP_APP_ACTIVATION_TIMEOUT_MS,
  DesktopAppActivationSuccess,
  DesktopAppConnectionAdded,
  DesktopAppActivationErrorCode,
  DesktopAppActivationResponse,
  type DesktopAppActivationPlatform,
  type DesktopAppActivationRequest,
} from "@supaterm/contracts/desktopAppActivation";
import { looksLikePairingWords } from "@supaterm/shared/iroh/protocol";
import { resolveRemotePairingTarget } from "@supaterm/shared/remote";
import {
  MACOS_SOCKET_RECLAIM_INTERVAL_MS,
  resolveDesktopAppControlAddress,
} from "@supaterm/shared/desktopAppControl";
import * as HostProcess from "@supaterm/shared/HostProcess";
import * as Config from "effect/Config";
import * as Console from "effect/Console";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";
import * as Argument from "effect/cli/Argument";
import * as CliError from "effect/cli/CliError";
import * as Command from "effect/cli/Command";

import { expandHomePath, resolveBaseDir } from "../os-jank.ts";
import { baseDirFlag } from "./config.ts";

const CLI_RESPONSE_MARGIN_MS = 2_000;
const SOCKET_RETRY_MS = 200;
const MAX_RESPONSE_BYTES = 64 * 1024;
const isDesktopAppActivationResponse = Schema.is(DesktopAppActivationResponse);
const isWorkspaceOpened = Schema.is(DesktopAppActivationSuccess);
const isConnectionAdded = Schema.is(DesktopAppConnectionAdded);

export class DesktopAppSshUnsupportedError extends Schema.TaggedError<DesktopAppSshUnsupportedError>()(
  "DesktopAppSshUnsupportedError",
  {},
) {
  override get message(): string {
    return "`supaterm app` only controls a desktop app on the same machine. It cannot run over SSH.";
  }

  override get [CliError.userMessage]() {
    return this.message;
  }
}

export class DesktopAppPlatformUnsupportedError extends Schema.TaggedError<DesktopAppPlatformUnsupportedError>()(
  "DesktopAppPlatformUnsupportedError",
  { platform: Schema.String },
) {
  override get message(): string {
    return `\`supaterm app\` is not supported on ${this.platform}.`;
  }

  override get [CliError.userMessage]() {
    return this.message;
  }
}

export class DesktopAppUnreachableError extends Schema.TaggedError<DesktopAppUnreachableError>()(
  "DesktopAppUnreachableError",
  {
    candidateAddresses: Schema.Array(Schema.String),
    requestId: Schema.String,
    workspaceRoot: Schema.String,
    cause: Schema.Defect(),
  },
) {
  override get message(): string {
    return "Could not reach the Supaterm desktop app. Start or update the desktop app on this machine, then run `supaterm app` again. A running Supaterm server is not enough.";
  }
}

export class DesktopAppRequestFailedError extends Schema.TaggedError<DesktopAppRequestFailedError>()(
  "DesktopAppRequestFailedError",
  {
    code: DesktopAppActivationErrorCode,
    requestId: Schema.String,
    workspaceRoot: Schema.String,
    cause: Schema.Defect(),
  },
) {
  override get message(): string {
    if (this.code === "request-busy")
      return "The desktop app is handling another command. Try again after it finishes.";
    return `Supaterm could not open ${this.workspaceRoot} (${this.code}).`;
  }
}

export class DesktopAppConnectionUnavailableError extends Schema.TaggedError<DesktopAppConnectionUnavailableError>()(
  "DesktopAppConnectionUnavailableError",
  { requestId: Schema.String, cause: Schema.Defect() },
) {
  override get message(): string {
    return "Could not complete the connection request. Start or update the desktop app on this machine. If pairing already started, it may still finish; check Settings → Environments before retrying.";
  }
}

export class DesktopAppConnectionFailedError extends Schema.TaggedError<DesktopAppConnectionFailedError>()(
  "DesktopAppConnectionFailedError",
  { requestId: Schema.String, code: DesktopAppActivationErrorCode, cause: Schema.Defect() },
) {
  override get message(): string {
    switch (this.code) {
      case "invalid-request":
        return "This Supaterm desktop app cannot add connections from the command line. Update the desktop app.";
      case "request-busy":
        return "The desktop app is handling another command. Try again after it finishes.";
      case "renderer-unavailable":
        return "The desktop window is unavailable. Wait for the app to finish starting and try again.";
      case "request-timeout":
        return "The connection request timed out. It may still finish; check Settings → Environments before retrying.";
      case "connection-save-failed":
        return "Supaterm could not save the connection. Check secure storage and try pairing again.";
      case "pairing-failed":
        return "Supaterm could not pair with the environment. Check the link or four words and try again. If the invitation expired or was used, create a new one.";
      default:
        return "Supaterm could not complete the connection request. Check Settings → Environments before retrying.";
    }
  }
}

export class DesktopAppInvitationInvalidError extends Schema.TaggedError<DesktopAppInvitationInvalidError>()(
  "DesktopAppInvitationInvalidError",
  {},
) {
  override get message(): string {
    return "Use the full pairing URL or four words in quotes from Settings → Sharing & access → Pair a device or `supaterm pair`.";
  }
}

export class DesktopAppConnectionPlatformUnsupportedError extends Schema.TaggedError<DesktopAppConnectionPlatformUnsupportedError>()(
  "DesktopAppConnectionPlatformUnsupportedError",
  {},
) {
  override get message(): string {
    return "Adding connections from the command line requires macOS or Linux. On Windows, paste the pairing link in Settings → Environments → Connect an environment.";
  }
}

async function verifyDesktopAppControlSocket(
  path: Path.Path,
  address: string,
  userId: number | undefined,
) {
  if (userId === undefined) throw new Error("Could not verify the desktop socket owner.");
  const [directory, socket] = await Promise.all([
    NodeFSP.lstat(path.dirname(address)),
    NodeFSP.lstat(address),
  ]);
  if (
    !directory.isDirectory() ||
    directory.isSymbolicLink() ||
    directory.uid !== userId ||
    (directory.mode & 0o077) !== 0 ||
    !socket.isSocket() ||
    socket.isSymbolicLink() ||
    socket.uid !== userId ||
    (socket.mode & 0o077) !== 0
  ) {
    throw new Error("The desktop control socket is not private to the current user.");
  }
}

const isSocketUnavailable = (cause: unknown) =>
  cause instanceof Error &&
  "code" in cause &&
  (cause.code === "ENOENT" || cause.code === "ECONNREFUSED");

function isDesktopPlatform(platform: NodeJS.Platform): platform is DesktopAppActivationPlatform {
  return platform === "darwin" || platform === "linux" || platform === "win32";
}

function sendDesktopAppActivationRequest(
  input: {
    readonly platform: DesktopAppActivationPlatform;
    readonly address: string;
    readonly fallbackAddress?: string;
    readonly request: DesktopAppActivationRequest;
    readonly timeoutMs: number;
    readonly verifyEndpoint?: (address: string) => Promise<void>;
  },
  retryMs = input.platform === "darwin" ? MACOS_SOCKET_RECLAIM_INTERVAL_MS + SOCKET_RETRY_MS : 0,
): Promise<DesktopAppActivationResponse> {
  // An older desktop may need one poll to reclaim the socket. Never replay a sent request.
  const unavailable = async (error: Error): Promise<DesktopAppActivationResponse> => {
    if (retryMs > 0) {
      await new Promise<void>((resolve) => setTimeout(resolve, SOCKET_RETRY_MS));
      return sendDesktopAppActivationRequest(input, retryMs - SOCKET_RETRY_MS);
    }
    const { fallbackAddress, ...rest } = input;
    if (fallbackAddress === undefined) throw error;
    return sendDesktopAppActivationRequest({ ...rest, address: fallbackAddress }, 0);
  };
  return new Promise((resolve, reject) => {
    const socket = NodeNet.createConnection(input.address);
    socket.setEncoding("utf8");
    let buffer = "";
    let settled = false;
    let connected = false;

    const finish = (
      result:
        | { readonly type: "success"; readonly response: DesktopAppActivationResponse }
        | { readonly type: "failure"; readonly error: Error },
    ) => {
      if (settled) return;
      settled = true;
      clearTimeout(timeout);
      socket.destroy();
      if (result.type === "success") resolve(result.response);
      else reject(result.error);
    };

    const timeout = setTimeout(() => {
      finish({
        type: "failure",
        error: new Error("The desktop app did not respond in time."),
      });
    }, input.timeoutMs);

    socket.once("connect", () => {
      connected = true;
      void (input.verifyEndpoint?.(input.address) ?? Promise.resolve()).then(
        () => {
          if (!settled) socket.write(`${JSON.stringify(input.request)}\n`);
        },
        (error: Error) => finish({ type: "failure", error }),
      );
    });
    socket.on("data", (chunk) => {
      buffer += chunk;
      if (Buffer.byteLength(buffer, "utf8") > MAX_RESPONSE_BYTES) {
        finish({ type: "failure", error: new Error("The desktop app response is too large.") });
        return;
      }
      const newline = buffer.indexOf("\n");
      if (newline === -1) return;

      let parsed: unknown;
      try {
        parsed = JSON.parse(buffer.slice(0, newline));
      } catch {
        finish({
          type: "failure",
          error: new Error("The desktop app response is not valid JSON."),
        });
        return;
      }
      if (!isDesktopAppActivationResponse(parsed)) {
        finish({ type: "failure", error: new Error("The desktop app response is invalid.") });
        return;
      }
      if (parsed.requestId !== input.request.requestId) {
        finish({
          type: "failure",
          error: new Error("The desktop app response did not match this request."),
        });
        return;
      }
      finish({ type: "success", response: parsed });
    });
    socket.once("error", (error: NodeJS.ErrnoException) => {
      if (!settled && !connected && (error.code === "ENOENT" || error.code === "ECONNREFUSED")) {
        settled = true;
        clearTimeout(timeout);
        socket.destroy();
        resolve(unavailable(error));
        return;
      }
      finish({ type: "failure", error });
    });
    socket.once("end", () => {
      finish({ type: "failure", error: new Error("The desktop app closed the connection.") });
    });
  });
}

const appEnvironment = Config.all({
  supatermHome: Config.String("SUPATERM_HOME").pipe(
    Config.option,
    Config.map(Option.getOrUndefined),
  ),
  sshConnection: Config.String("SSH_CONNECTION").pipe(Config.option),
  sshTty: Config.String("SSH_TTY").pipe(Config.option),
});

const resolveDesktopApp = Effect.fn("cli.app.resolveDesktopApp")(function* (
  baseDirFlagValue: Option.Option<string>,
) {
  const environment = yield* appEnvironment;
  const hostPlatform = yield* HostProcess.Platform;
  if (Option.isSome(environment.sshConnection) || Option.isSome(environment.sshTty)) {
    return yield* new DesktopAppSshUnsupportedError({});
  }
  if (!isDesktopPlatform(hostPlatform)) {
    return yield* new DesktopAppPlatformUnsupportedError({ platform: hostPlatform });
  }

  const path = yield* Path.Path;
  const configuredBaseDir = Option.getOrUndefined(baseDirFlagValue) ?? environment.supatermHome;
  const baseDir = yield* resolveBaseDir(configuredBaseDir);
  const allowDevFallback = Option.isNone(baseDirFlagValue) && !environment.supatermHome?.trim();
  const userId = yield* HostProcess.UserId;
  const resolveAddress = (stateSubdirectory: "userdata" | "dev") =>
    resolveDesktopAppControlAddress({
      stateDir: path.join(baseDir, stateSubdirectory),
      platform: hostPlatform,
      tempDir: NodeOS.tmpdir(),
      userId,
      joinPath: path.join,
    }).address;
  const random = yield* SecureRandom.SecureRandom;
  const requestId = yield* random.uuidV4();
  const address = resolveAddress("userdata");
  const fallbackAddress = allowDevFallback ? resolveAddress("dev") : undefined;
  return {
    platform: hostPlatform,
    requestId,
    address,
    ...(fallbackAddress === undefined ? {} : { fallbackAddress }),
  };
});

const runAppCommand = Effect.fn("cli.app")(function* (flags: {
  readonly baseDir: Option.Option<string>;
  readonly workspaceRoot: Option.Option<string>;
}) {
  const desktop = yield* resolveDesktopApp(flags.baseDir);
  const path = yield* Path.Path;
  const rawWorkspaceRoot =
    Option.getOrUndefined(flags.workspaceRoot) ?? (yield* HostProcess.WorkingDirectory);
  const workspaceRoot = path.resolve(yield* expandHomePath(rawWorkspaceRoot));
  const response = yield* Effect.tryPromise({
    try: () =>
      sendDesktopAppActivationRequest({
        ...desktop,
        timeoutMs: DESKTOP_APP_ACTIVATION_TIMEOUT_MS["open-workspace"] + CLI_RESPONSE_MARGIN_MS,
        request: {
          version: DESKTOP_APP_ACTIVATION_PROTOCOL_VERSION,
          requestId: desktop.requestId,
          type: "open-workspace",
          workspaceRoot,
          platform: desktop.platform,
        },
      }),
    catch: (cause) =>
      new DesktopAppUnreachableError({
        candidateAddresses:
          desktop.fallbackAddress === undefined
            ? [desktop.address]
            : [desktop.address, desktop.fallbackAddress],
        requestId: desktop.requestId,
        workspaceRoot,
        cause,
      }),
  }).pipe(
    // A desktop app that is not running is an expected outcome: print its message, not a stack.
    Effect.catchIf(
      (error) => isSocketUnavailable(error.cause),
      (error) => Effect.fail(new CliError.UserError({ cause: error, userMessage: error.message })),
    ),
  );
  if (!response.ok) {
    return yield* new DesktopAppRequestFailedError({
      code: response.code,
      requestId: response.requestId,
      workspaceRoot,
      cause: response,
    });
  }
  if (!isWorkspaceOpened(response)) {
    return yield* new DesktopAppRequestFailedError({
      code: "invalid-request",
      requestId: response.requestId,
      workspaceRoot,
      cause: response,
    });
  }
  yield* Console.log(`Opened ${workspaceRoot} in Supaterm.`);
});

const addConnectionCommand = Command.make("add", {
  baseDir: baseDirFlag,
  invitation: Argument.String("invitation").pipe(
    Argument.withDescription(
      "A pairing link, or four words in quotes. Get one from `supaterm pair`, or Settings → Sharing & access → Pair a device.",
    ),
  ),
}).pipe(
  Command.withDescription("Connect the desktop app to another machine."),
  Command.withHandler(
    Effect.fn("cli.app.connection.add")(function* (flags) {
      const invitation = flags.invitation.trim();
      const payload = yield* Effect.try({
        try: () => {
          if (looksLikePairingWords(invitation)) return { pairingWords: invitation };
          resolveRemotePairingTarget({ pairingUrl: invitation });
          return { pairingUrl: invitation };
        },
        catch: () => new DesktopAppInvitationInvalidError({}),
      });
      const platform = yield* HostProcess.Platform;
      if (platform === "win32") return yield* new DesktopAppConnectionPlatformUnsupportedError({});
      const desktop = yield* resolveDesktopApp(flags.baseDir);
      const path = yield* Path.Path;
      const userId = yield* HostProcess.UserId;
      const response = yield* Effect.tryPromise({
        try: () =>
          sendDesktopAppActivationRequest({
            ...desktop,
            timeoutMs: DESKTOP_APP_ACTIVATION_TIMEOUT_MS["add-connection"] + CLI_RESPONSE_MARGIN_MS,
            verifyEndpoint: (address) => verifyDesktopAppControlSocket(path, address, userId),
            request: {
              version: DESKTOP_APP_ACTIVATION_PROTOCOL_VERSION,
              requestId: desktop.requestId,
              type: "add-connection",
              ...payload,
            },
          }),
        catch: (cause) =>
          new DesktopAppConnectionUnavailableError({ requestId: desktop.requestId, cause }),
      });
      if (!response.ok) {
        return yield* new DesktopAppConnectionFailedError({
          code: response.code,
          requestId: response.requestId,
          cause: response,
        });
      }
      if (!isConnectionAdded(response)) {
        return yield* new DesktopAppConnectionFailedError({
          code: "invalid-request",
          requestId: response.requestId,
          cause: response,
        });
      }
      yield* Console.log(`Connection is available in Supaterm (${response.environmentId}).`);
    }),
  ),
);

const connectionCommand = Command.make("connection").pipe(
  Command.withDescription("Manage the desktop app's connections."),
  Command.withSubcommands([addConnectionCommand]),
);

export const appCommand = Command.make("app", {
  baseDir: baseDirFlag,
  workspaceRoot: Argument.String("path").pipe(
    Argument.withDescription("Folder to open. Defaults to the current folder."),
    Argument.optional,
  ),
}).pipe(
  Command.withDescription(
    "Open a folder in the desktop app, or connect the app to another machine.",
  ),
  Command.withHandler(runAppCommand),
  Command.withSubcommands([connectionCommand]),
);
