import { AuthMcpClientAccess } from "@supaterm/contracts/auth";
import { EnvironmentId } from "@supaterm/contracts/baseSchemas";
import { ENVIRONMENT_NAME_MAX_LENGTH } from "@supaterm/contracts/environment";
import {
  type PeerLinkCreateInput,
  type PeerLinkSummary,
  PeerLinkError,
  peerLinkFailureKind,
} from "@supaterm/contracts/peerLink";
import { normalizeIrohRelayUrls } from "@supaterm/contracts/relay";
import * as Console from "effect/Console";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as References from "effect/References";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as Stdio from "effect/Stdio";
import * as Stream from "effect/Stream";
import * as Argument from "effect/cli/Argument";
import * as CliError from "effect/cli/CliError";
import * as Command from "effect/cli/Command";
import * as Flag from "effect/cli/Flag";
import * as GlobalFlag from "effect/cli/GlobalFlag";

import * as ServerSecretStore from "../auth/ServerSecretStore.ts";
import * as ServerConfig from "../config.ts";
import * as ServerEnvironment from "../environment/ServerEnvironment.ts";
import { resolveServerEnvironmentLabel } from "../environment/ServerEnvironmentLabel.ts";
import * as IrohHelper from "../iroh/IrohHelper.ts";
import * as PeerLinks from "../peer/PeerLinks.ts";
import * as RelayCompanion from "../relay/RelayCompanion.ts";
import * as ManagedPolicy from "../policy/ManagedPolicy.ts";
import * as SqlitePersistence from "../persistence/Sqlite.ts";
import { expandHomePath } from "../os-jank.ts";
import * as ProcessRunner from "../processRunner.ts";
import {
  authLocationFlags,
  baseDirFlag,
  type CliAuthLocationFlags,
  resolveCliAuthConfig,
} from "./config.ts";
import { jsonFlag } from "./json.ts";
import { resolveSettingsPath } from "./settings.ts";
import { editSettingsObject, readSettingsObject } from "./settingsFile.ts";

const runWithPeerLinks = Effect.fn("environment.runWithPeerLinks")(function* <A, E>(
  flags: CliAuthLocationFlags,
  run: (links: PeerLinks.PeerLinks["Service"]) => Effect.Effect<A, E>,
  options?: { readonly quietLogs?: boolean },
) {
  const logLevel = yield* GlobalFlag.LogLevel;
  const config = yield* resolveCliAuthConfig(flags, logLevel, options);
  return yield* PeerLinks.PeerLinks.pipe(
    Effect.flatMap(run),
    Effect.catchIf(Schema.is(PeerLinkError), (error) =>
      Effect.fail(new CliError.UserError({ cause: error, userMessage: error.message })),
    ),
    Effect.provide(
      PeerLinks.layer.pipe(
        Layer.provide(
          Layer.mergeAll(
            ServerSecretStore.layer,
            SqlitePersistence.layerCliConfig,
            RelayCompanion.layer.pipe(Layer.provide(IrohHelper.layer)),
            ManagedPolicy.layer,
          ),
        ),
        Layer.provide(ServerEnvironment.layerCli.pipe(Layer.provide(ManagedPolicy.layer))),
        Layer.provide(ServerConfig.layer(config)),
        Layer.provide(
          Layer.succeed(References.MinimumLogLevel, options?.quietLogs ? "Error" : config.logLevel),
        ),
      ),
    ),
  );
});

const encodeLinks = Schema.encodeEffect(
  Schema.fromJsonString(Schema.Array(Schema.toEncoded(Schema.Unknown))),
);

const formatLinks = (links: ReadonlyArray<PeerLinkSummary>) =>
  links.length === 0
    ? "No linked environments.\n"
    : `${links
        .map(
          (link) =>
            `${link.label} (${link.environmentId})\n  ${link.status}, access ${link.access}, expires ${DateTime.formatIso(link.expiresAt)}\n  ${link.urls.join(", ")}${link.lastError === null ? "" : `\n  last error: ${link.lastError}`}`,
        )
        .join("\n\n")}\n`;

export class EnvironmentLinkUsageError extends Schema.TaggedError<EnvironmentLinkUsageError>()(
  "EnvironmentLinkUsageError",
  { detail: Schema.String },
) {
  override get message(): string {
    return this.detail;
  }

  override get [CliError.userMessage]() {
    return this.message;
  }
}

export class EnvironmentLinkBatchError extends Schema.TaggedError<EnvironmentLinkBatchError>()(
  "EnvironmentLinkBatchError",
  { failed: Schema.Number, total: Schema.Number },
) {
  override get message(): string {
    return `${this.failed} of ${this.total} environments were not linked.`;
  }

  override get [CliError.userMessage]() {
    return this.message;
  }
}

const LINK_BATCH_CONCURRENCY = 4;

type PeerRelays = Pick<PeerLinkCreateInput, "irohRelayUrls">;

const peerRelays = Effect.fnUntraced(function* (
  urls: ReadonlyArray<string>,
): Effect.fn.Return<PeerRelays, EnvironmentLinkUsageError> {
  if (urls.length === 0) return {};
  const irohRelayUrls = normalizeIrohRelayUrls(urls);
  if (irohRelayUrls === null)
    return yield* new EnvironmentLinkUsageError({
      detail: "--relay-url takes an https:// relay address.",
    });
  return { irohRelayUrls };
});

const FAILURE_KIND_LABELS = {
  unreachable: "unreachable",
  code_refused: "code refused",
  wrong_environment: "wrong environment answered",
  other: "failed",
} as const;

const linkBatchEntryName = (entry: { readonly line: number; readonly url: string }) => {
  const parsed = URL.parse(entry.url);
  return parsed !== null && (parsed.protocol === "https:" || parsed.protocol === "http:")
    ? parsed.origin
    : `line ${entry.line}`;
};

const parseLinkBatch = (text: string) =>
  text.split(/\r?\n/).flatMap((raw, index) => {
    const fields = raw.trim().split(/\s+/);
    if (raw.trim().length === 0 || raw.trim().startsWith("#")) return [];
    const [url, pairingCode] = fields;
    return [
      url !== undefined && pairingCode !== undefined && fields.length === 2
        ? { line: index + 1, url, pairingCode }
        : { line: index + 1, url: url ?? "", pairingCode: null },
    ];
  });

const linkBatch = Effect.fn("environment.linkBatch")(function* (
  links: PeerLinks.PeerLinks["Service"],
  text: string,
  access: AuthMcpClientAccess,
  relays: PeerRelays,
) {
  const entries = parseLinkBatch(text);
  if (entries.length === 0) {
    return yield* new EnvironmentLinkUsageError({
      detail: "Nothing to link: expected lines of `<url> <pairing-code>`.",
    });
  }
  const outcomes = yield* Effect.forEach(
    entries,
    (entry) =>
      entry.pairingCode === null
        ? Effect.succeed({
            linked: false,
            text: `line ${entry.line}: failed: expected \`<url> <pairing-code>\``,
          })
        : links
            .linkUnlessLinked({
              url: entry.url,
              pairingCode: entry.pairingCode,
              access,
              ...relays,
            })
            .pipe(
              Effect.map(({ link, alreadyLinked }) => ({
                linked: true,
                text: alreadyLinked
                  ? `${linkBatchEntryName(entry)}: already linked as ${link.label} (${link.environmentId}), left as it is`
                  : `${linkBatchEntryName(entry)}: linked ${link.label} (${link.environmentId}) with ${link.access} access`,
              })),
              Effect.catch((error) =>
                Effect.succeed({
                  linked: false,
                  text: `${linkBatchEntryName(entry)}: ${FAILURE_KIND_LABELS[peerLinkFailureKind(error)]}: ${error.message}`,
                }),
              ),
            ),
    { concurrency: LINK_BATCH_CONCURRENCY },
  );
  const failed = outcomes.filter((outcome) => !outcome.linked).length;
  yield* Console.log(
    `${outcomes.map((outcome) => outcome.text).join("\n")}\n\n${outcomes.length - failed} of ${outcomes.length} linked.\n`,
  );
  if (failed > 0) {
    return yield* new EnvironmentLinkBatchError({ failed, total: outcomes.length });
  }
});

const readLinkBatch = Effect.fn("environment.readLinkBatch")(function* (from: string) {
  if (from === "-") {
    return yield* Stdio.Stdio.pipe(
      Effect.flatMap((stdio) => stdio.stdin.pipe(Stream.decodeText(), Stream.mkString)),
    );
  }
  const fs = yield* FileSystem.FileSystem;
  return yield* fs.readFileString(yield* expandHomePath(from));
});

const environmentLinkCommand = Command.make("link", {
  ...authLocationFlags,
  url: Argument.String("url").pipe(
    Argument.withDescription(
      "The other environment's address: HTTPS, Tailscale, localhost, or Encrypted Relay.",
    ),
    Argument.optional,
  ),
  alternateUrl: Flag.String("url").pipe(
    Flag.withDescription("Another address for it, tried after the first. Repeat for more."),
    Flag.atLeast(0),
  ),
  pairingCode: Flag.String("pairing-code").pipe(
    Flag.withDescription("A pairing code from running `supaterm pair` there."),
    Flag.optional,
  ),
  relayUrl: Flag.String("relay-url").pipe(
    Flag.withDescription("The relay it uses, if that isn't Supaterm's. Repeat for more."),
    Flag.atLeast(0),
  ),
  from: Flag.String("from").pipe(
    Flag.withDescription(
      "Link several from a file with one `<url> <pairing-code>` per line, or - for stdin. Skips ones already linked.",
    ),
    Flag.optional,
  ),
  access: Flag.Literals("access", AuthMcpClientAccess.literals).pipe(
    Flag.withDescription("The most agents here may do there. Defaults to approval-required."),
    Flag.withDefault("approval-required" as const),
  ),
}).pipe(
  Command.withDescription(
    "Link another environment so agents here can work there. To revoke it there, open Settings → Sharing & access → Authorized clients.",
  ),
  Command.withHandler((flags) =>
    Effect.gen(function* () {
      const relays = yield* peerRelays(flags.relayUrl);
      if (Option.isSome(flags.from)) {
        if (
          Option.isSome(flags.url) ||
          Option.isSome(flags.pairingCode) ||
          flags.alternateUrl.length > 0
        ) {
          return yield* new EnvironmentLinkUsageError({
            detail: "--from takes its addresses and pairing codes from the file.",
          });
        }
        const text = yield* readLinkBatch(flags.from.value);
        return yield* runWithPeerLinks(flags, (links) =>
          linkBatch(links, text, flags.access, relays),
        );
      }
      if (Option.isNone(flags.url) || Option.isNone(flags.pairingCode)) {
        return yield* new EnvironmentLinkUsageError({
          detail: "Give an address and --pairing-code, or --from <file>.",
        });
      }
      const url = flags.url.value;
      const pairingCode = flags.pairingCode.value;
      return yield* runWithPeerLinks(flags, (links) =>
        Effect.gen(function* () {
          const linked = yield* links.link({
            url,
            alternateUrls: flags.alternateUrl,
            pairingCode,
            access: flags.access,
            ...relays,
          });
          yield* Console.log(
            `Linked ${linked.label} (${linked.environmentId}) with ${linked.access} access, until ${DateTime.formatIso(linked.expiresAt)}.\n`,
          );
        }),
      );
    }),
  ),
);

const environmentListCommand = Command.make("list", { ...authLocationFlags, json: jsonFlag }).pipe(
  Command.withDescription(
    "Check environments linked by hand. Use supaterm fleet list for fleet members.",
  ),
  Command.withHandler((flags) =>
    runWithPeerLinks(
      flags,
      (links) =>
        Effect.gen(function* () {
          const listed = yield* links.list;
          yield* Console.log(flags.json ? `${yield* encodeLinks(listed)}\n` : formatLinks(listed));
        }),
      { quietLogs: flags.json },
    ),
  ),
);

const environmentUnlinkCommand = Command.make("unlink", {
  ...authLocationFlags,
  environmentId: Argument.String("environment-id").pipe(
    Argument.withDescription("Environment id, from `supaterm environment list`."),
    Argument.withSchema(Schema.String.pipe(Schema.decodeTo(Schema.toType(EnvironmentId)))),
  ),
}).pipe(
  Command.withDescription(
    "Remove a linked environment. Also ends the session there if it answers.",
  ),
  Command.withHandler((flags) =>
    runWithPeerLinks(flags, (links) =>
      Effect.gen(function* () {
        const { removed, endedThere } = yield* links.unlink(flags.environmentId);
        yield* Console.log(
          !removed
            ? `No linked environment ${flags.environmentId}.\n`
            : endedThere
              ? `Forgot ${flags.environmentId} and ended its session there.\n`
              : `Forgot ${flags.environmentId}. It did not answer, so revoke it in that environment's Sharing & access to end its session there.\n`,
        );
      }),
    ),
  ),
);

export class EnvironmentNameUsageError extends Schema.TaggedError<EnvironmentNameUsageError>()(
  "EnvironmentNameUsageError",
  { detail: Schema.String },
) {
  override get message(): string {
    return this.detail;
  }

  override get [CliError.userMessage]() {
    return this.message;
  }
}

/**
 * Writes `environmentName` in settings.json, so it works with the server stopped; a running
 * server reads the file as it is saved and renames itself on every connected client.
 */
const environmentNameCommand = Command.make("name", {
  baseDir: baseDirFlag,
  reset: Flag.Boolean("reset").pipe(
    Flag.withDescription("Go back to the machine's name."),
    Flag.withDefault(false),
  ),
  name: Argument.String("name").pipe(
    Argument.withDescription("New name. Leave it out to show the current one."),
    Argument.optional,
  ),
}).pipe(
  Command.withDescription("Show or change this environment's name on every device."),
  Command.withHandler((flags) =>
    Effect.gen(function* () {
      const settingsPath = yield* resolveSettingsPath(flags.baseDir);
      const name = Option.map(flags.name, (value) => value.trim());
      if (flags.reset && Option.isSome(name)) {
        return yield* new EnvironmentNameUsageError({
          detail: "Pass a name or --reset, not both.",
        });
      }
      if (flags.reset) {
        yield* editSettingsObject(settingsPath, ({ environmentName: _name, ...rest }) => rest);
        yield* Console.log("This environment uses its machine name again.\n");
        return;
      }
      if (Option.isNone(name)) {
        const { settings } = yield* readSettingsObject(settingsPath);
        const saved =
          typeof settings.environmentName === "string" ? settings.environmentName.trim() : "";
        if (saved.length > 0) {
          yield* Console.log(`${saved}\n`);
          return;
        }
        const machineName = yield* resolveServerEnvironmentLabel({ cwdBaseName: "" }).pipe(
          Effect.provide(ProcessRunner.layer),
        );
        yield* Console.log(`${machineName} (the machine name)\n`);
        return;
      }
      if (name.value.length === 0 || name.value.length > ENVIRONMENT_NAME_MAX_LENGTH) {
        return yield* new EnvironmentNameUsageError({
          detail: `Use a name of 1 to ${ENVIRONMENT_NAME_MAX_LENGTH} characters, or --reset for the machine name.`,
        });
      }
      yield* editSettingsObject(settingsPath, (settings) => ({
        ...settings,
        environmentName: name.value,
      }));
      yield* Console.log(`Renamed this environment to ${name.value}.\n`);
    }),
  ),
);

export const environmentCommand = Command.make("environment").pipe(
  Command.withAlias("env"),
  Command.withDescription("Name this environment, or link others so agents here can work there."),
  Command.withSubcommands([
    environmentNameCommand,
    environmentLinkCommand,
    environmentListCommand,
    environmentUnlinkCommand,
  ]),
);
