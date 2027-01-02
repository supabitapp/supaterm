/**
 * `supaterm fleet` asks the running server for every change, since the server is the only writer
 * of its fleet records. Agents get no tool for any of it.
 */
import { AuthStandardClientScopes } from "@supaterm/contracts/auth";
import {
  FleetInviteInput,
  FleetJoinInput,
  isFleetError,
  type FleetCommand,
  type FleetInvitation,
  type FleetMember,
  type FleetMemberKind,
  type FleetSelfStatus,
  type FleetSnapshot,
  type FleetState,
} from "@supaterm/contracts/fleet";
import { isTailnetHost } from "@supaterm/shared/hostClassification";
import { displayPairingWords } from "@supaterm/shared/iroh/protocol";
import { buildPairingAppLink, buildPairingUrl } from "@supaterm/shared/remote";
import * as Cause from "effect/Cause";
import * as Console from "effect/Console";
import * as DateTime from "effect/DateTime";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as References from "effect/References";
import * as Schema from "effect/Schema";
import type * as Scope from "effect/Scope";
import * as Argument from "effect/cli/Argument";
import * as CliError from "effect/cli/CliError";
import * as Command from "effect/cli/Command";
import * as Flag from "effect/cli/Flag";
import * as GlobalFlag from "effect/cli/GlobalFlag";
import * as Prompt from "effect/cli/Prompt";
import * as HttpClientError from "effect/http/HttpClientError";

import * as EnvironmentAuth from "../auth/EnvironmentAuth.ts";
import * as ServerConfig from "../config.ts";
import { isLoopbackHost, renderTerminalQrCode } from "../startupAccess.ts";
import { baseDirFlag, requireMatchingServerVersion } from "./config.ts";
import { resolveHostCliHint } from "./invocation.ts";
import { jsonFlag, printJson } from "./json.ts";
import {
  discoverPairTarget,
  type DiscoveredPairTarget,
  makePairServerConfig,
  pairingWordsLine,
  resolveDirectPairingRoutes,
} from "./pair.ts";
import { RunningServerNoReplyError, serverClient } from "./runningServer.ts";

/** Joining can wait for the relay, the other computer and the first sync. */
const REQUEST_TIMEOUT = Duration.seconds(90);
const SLOW_REQUEST = Duration.seconds(2);

const refuse = (userMessage: string, cause: unknown = userMessage) =>
  Effect.fail(new CliError.UserError({ cause, userMessage }));

const connect = Effect.fn("cli.fleet.connect")(function* (
  target: DiscoveredPairTarget,
  baseDir: Option.Option<string>,
) {
  const { origin } = target.state;
  const context = yield* Effect.context<
    | EnvironmentAuth.EnvironmentAuth
    | Exclude<Effect.Services<ReturnType<typeof serverClient>>, Scope.Scope>
    | Effect.Services<ReturnType<typeof resolveHostCliHint>>
  >();
  /** Each command gets its own session, since a question in between can outlast one. */
  const manage = Effect.fn("cli.fleet.manage")(
    function* (command: FleetCommand, waitingFor?: string) {
      if (waitingFor !== undefined) {
        yield* Console.error(waitingFor).pipe(Effect.delay(SLOW_REQUEST), Effect.forkScoped);
      }
      const client = yield* serverClient(origin, AuthStandardClientScopes);
      return yield* client.fleet.manage({ headers: {}, payload: command });
    },
    Effect.timeout(REQUEST_TIMEOUT),
    Effect.scoped,
    Effect.catchIf(isFleetError, (error) => refuse(error.message, error)),
    Effect.catchIf(
      (cause) =>
        Cause.isTimeoutError(cause) ||
        (HttpClientError.isHttpClientError(cause) && cause.response === undefined),
      (cause) => Effect.fail(new RunningServerNoReplyError({ origin, cause })),
    ),
    Effect.provideContext(context),
  );
  /** A command to type next, for the same server as this one. */
  const hint = (subcommand: string, args?: ReadonlyArray<string>) =>
    resolveHostCliHint(`fleet ${subcommand}`, baseDir, args).pipe(Effect.provideContext(context));
  return { target, manage, hint };
});
type FleetServer = Effect.Success<ReturnType<typeof connect>>;

const withFleetServer = Effect.fn("cli.fleet.withFleetServer")(function* <A, E, R>(
  flags: { readonly baseDir: Option.Option<string>; readonly json?: boolean },
  run: (server: FleetServer) => Effect.Effect<A, E, R>,
) {
  const logLevel = flags.json
    ? "Error"
    : Option.getOrElse(yield* GlobalFlag.LogLevel, () => "Warn" as const);
  const target = yield* discoverPairTarget(Option.getOrUndefined(flags.baseDir));
  yield* requireMatchingServerVersion(target.state);
  const config = yield* makePairServerConfig({ target, logLevel });
  return yield* connect(target, flags.baseDir).pipe(
    Effect.flatMap(run),
    Effect.provide(
      EnvironmentAuth.layerRuntime.pipe(
        Layer.provide(ServerConfig.layer(config)),
        Layer.provide(Layer.succeed(References.MinimumLogLevel, logLevel)),
      ),
    ),
  );
});

const isInteractive = () => Boolean(process.stdin.isTTY && process.stdout.isTTY);

const requireConfirmable = (yes: boolean) =>
  yes || isInteractive()
    ? Effect.void
    : refuse("Not a terminal, so nothing was changed. Run again with --yes to confirm.");

/** Asks unless `yes`. Says so when the answer leaves everything as it was. */
const confirm = Effect.fn("cli.fleet.confirm")(function* (yes: boolean, message: string) {
  yield* requireConfirmable(yes);
  if (yes) return true;
  const confirmed = yield* Prompt.run(Prompt.Confirm({ message, initial: false })).pipe(
    Effect.catchTags({ QuitError: () => Effect.succeed(false) }),
  );
  if (!confirmed) yield* Console.log("Nothing changed.");
  return confirmed;
});

/** Members choose their own names, so a name must not be able to steer the terminal. */
const nameOf = (label: string) => label.replace(/[\p{Cc}\p{Cf}\s]+/gu, " ").trim() || "(no name)";
const namesOf = (labels: ReadonlyArray<string>) => labels.map(nameOf).join(", ");

const MEMBER_STATUS = {
  active: "active",
  suspended: "on hold while removals conflict, and comes back by itself once they are settled",
  unapproved: "no longer approved, so invite it again",
  removed: "removed",
  departed: "left",
  "identity-lost": "lost the key it joined with",
} as const satisfies Record<FleetSelfStatus, string>;

const SELF_NEXT_STEP = {
  active: undefined,
  suspended: undefined,
  unapproved: "leave",
  removed: "forget",
  departed: "forget",
  "identity-lost": "forget",
} as const satisfies Record<FleetSelfStatus, "leave" | "forget" | undefined>;

const isCurrent = ({ status }: FleetMember) => status !== "removed" && status !== "departed";

/** An ID can start with a dash, which would otherwise read as a flag. */
const idArgs = (id: string) => (id.startsWith("-") ? ["--", id] : [id]);

const formatMembers = (title: string, fleet: FleetState, members: ReadonlyArray<FleetMember>) =>
  members.length === 0
    ? []
    : [
        "",
        title,
        ...members.flatMap((member) => {
          const isSelf = member.enrollmentId === fleet.self;
          const status = MEMBER_STATUS[isSelf ? fleet.selfStatus : member.status];
          return [
            `  ${nameOf(member.label)}${isSelf ? " (this computer)" : ""}: ${status}${member.deniedHere ? "; blocked on this computer only" : ""}`,
            `    ${member.enrollmentId}`,
          ];
        }),
      ];

const formatFleet = Effect.fnUntraced(function* (
  { fleet, disabled }: FleetSnapshot,
  hint: FleetServer["hint"],
) {
  if (fleet === null) {
    return [
      "This computer is not in a fleet.",
      ...(disabled === undefined
        ? [
            "",
            `Start one: \`${yield* hint("create")}\``,
            `Join one: run \`supaterm fleet invite\` on a computer in it, then \`${yield* hint("join")}\` here.`,
          ]
        : [disabled]),
      "",
    ].join("\n");
  }
  // A computer that was removed still belongs at the top of its own list.
  const listed = (member: FleetMember) => isCurrent(member) || member.enrollmentId === fleet.self;
  const current = fleet.members.filter(listed);
  const next = SELF_NEXT_STEP[fleet.selfStatus];
  const blocked = current.find((member) => member.deniedHere);
  return [
    fleet.selfStatus === "active"
      ? "This computer is in a fleet."
      : `This computer has no fleet access: ${MEMBER_STATUS[fleet.selfStatus]}.`,
    ...(next === undefined
      ? []
      : [`Run \`${yield* hint(next)}\`, then join again with a new invitation.`]),
    ...(disabled === undefined ? [] : [disabled]),
    ...formatMembers(
      "Computers",
      fleet,
      current.filter(({ kind }) => kind === "computer"),
    ),
    ...formatMembers(
      "Apps",
      fleet,
      current.filter(({ kind }) => kind === "app"),
    ),
    ...formatMembers(
      "No longer in the fleet",
      fleet,
      fleet.members.filter((member) => !listed(member)),
    ),
    ...(blocked === undefined
      ? []
      : [
          "",
          `Let ${nameOf(blocked.label)} use this computer again: \`${yield* hint("allow", idArgs(blocked.enrollmentId))}\``,
        ]),
    "",
  ].join("\n");
});

const requireFleet = Effect.fnUntraced(function* ({ manage, hint }: FleetServer) {
  const { snapshot } = yield* manage({ type: "show" });
  if (snapshot.fleet !== null) return snapshot.fleet;
  return yield* refuse(
    `This computer is not in a fleet. Start one with \`${yield* hint("create")}\`.`,
  );
});

/** The one member with this ID or name. */
const findMember = Effect.fnUntraced(function* (
  members: ReadonlyArray<FleetMember>,
  wanted: string,
  noMatch: string,
) {
  const byId = members.find(({ enrollmentId }) => enrollmentId === wanted);
  if (byId !== undefined) return byId;
  const fold = (label: string) => nameOf(label).toLowerCase();
  const [match, ...others] = members.filter(({ label }) => fold(label) === fold(wanted));
  if (match === undefined) return yield* refuse(noMatch);
  if (others.length === 0) return match;
  return yield* refuse(
    [
      `More than one is called ${nameOf(wanted)}. Use its ID instead:`,
      ...[match, ...others].map(
        ({ enrollmentId, kind }) => `${idArgs(enrollmentId).join(" ")} (${kind})`,
      ),
    ].join("\n"),
  );
});

const yesFlag = Flag.Boolean("yes").pipe(
  Flag.withAlias("y"),
  Flag.withDescription("Don't ask."),
  Flag.withDefault(false),
);

const memberArgument = Argument.String("id-or-name").pipe(
  Argument.withDescription("Its ID, or its name if no other has the same one. See `fleet list`."),
);

const fleetCreateCommand = Command.make("create", { baseDir: baseDirFlag }).pipe(
  Command.withDescription("Start a fleet with this computer in it."),
  Command.withHandler((flags) =>
    withFleetServer(flags, ({ manage, hint }) =>
      Effect.gen(function* () {
        yield* manage({ type: "create" });
        yield* Console.log(
          [
            "Created a fleet with this computer in it.",
            "",
            `Add a computer: \`${yield* hint("invite")}\``,
            `Add an app: \`${yield* hint("invite", ["--app"])}\``,
            "",
          ].join("\n"),
        );
      }),
    ),
  ),
);

const INVITATION_GIVES = {
  computer:
    "The computer that joins gets full access to every computer in the fleet, and its agents can work on them.",
  app: "The app you pair gets full access to every computer in the fleet, including ones added later.",
} as const satisfies Record<FleetMemberKind, string>;

/** A computer never sends an invitation over plain HTTP that anyone on the network could read. */
const carriesComputerInvitation = (address: string) => {
  const url = new URL(address);
  return url.protocol === "https:" || isTailnetHost(url.hostname);
};

const directInvitation = Effect.fn("cli.fleet.directInvitation")(function* (
  { descriptor, ...target }: DiscoveredPairTarget,
  { kind, fleetId, credential }: FleetInvitation,
) {
  const { baseUrl, routes } = yield* resolveDirectPairingRoutes({ ...target, descriptor });
  const url = buildPairingUrl(baseUrl, credential, {
    environmentId: descriptor.environmentId,
    routes,
    fleet: { kind, fleetId },
  });
  const { protocol, hostname } = new URL(baseUrl);
  if (kind === "computer" && ![baseUrl, ...routes].some(carriesComputerInvitation)) {
    return {
      url,
      usable: false,
      note: "Another computer cannot use this link. Computers join over Encrypted Relay, Tailscale, or HTTPS.",
    };
  }
  if (isLoopbackHost(hostname) && routes.length === 0) {
    return { url, usable: false, note: "This link only works on this computer." };
  }
  return {
    url,
    usable: true,
    note:
      kind === "app" && protocol === "http:"
        ? "This link uses plain HTTP. Use it only on a trusted private network."
        : undefined,
  };
});

const fleetInviteCommand = Command.make("invite", {
  baseDir: baseDirFlag,
  app: Flag.Boolean("app").pipe(
    Flag.withoutNegation,
    Flag.withDescription("Invite a phone, browser, or desktop app instead of a computer."),
    Flag.withDefault(false),
  ),
  label: Flag.String("label").pipe(
    Flag.withSchema(FleetInviteInput.fields.label.schema),
    Flag.withDescription("Name to show for the invitation until it is used."),
    Flag.optional,
  ),
  noRelay: Flag.Boolean("no-relay").pipe(
    Flag.withDescription("Print only a direct link, without Encrypted Relay or the four words."),
    Flag.withDefault(false),
  ),
}).pipe(
  Command.withDescription(
    "Invite a computer, or an app with --app. It works once and gives full access to the whole fleet.",
  ),
  Command.withExamples([
    { command: "supaterm fleet invite", description: "Add a computer" },
    { command: "supaterm fleet invite --app", description: "Pair a phone, browser, or desktop" },
  ]),
  Command.withHandler((flags) =>
    withFleetServer(flags, ({ manage, target }) =>
      Effect.gen(function* () {
        const kind = flags.app ? "app" : "computer";
        const { invitation } = yield* manage(
          {
            type: "invite",
            kind,
            words: !flags.noRelay,
            ...Option.match(flags.label, { onNone: () => ({}), onSome: (label) => ({ label }) }),
          },
          "Preparing the invitation over Encrypted Relay…",
        );
        if (invitation === undefined) return yield* refuse("The server sent no invitation.");
        const { relay } = invitation;
        const link =
          relay?.pairingUrl === undefined
            ? yield* directInvitation(target, invitation)
            : { url: relay.pairingUrl, usable: true, note: undefined };
        const words = relay === undefined ? [] : [pairingWordsLine(relay.words)];
        const notes = [
          ...(relay === undefined && !flags.noRelay
            ? ["Encrypted Relay could not carry this invitation, so there are no pairing words."]
            : []),
          ...(link.note === undefined ? [] : [link.note]),
          ...(link.usable
            ? []
            : [
                flags.noRelay
                  ? "Run this again without --no-relay to use Encrypted Relay."
                  : "Run `supaterm status` to check that Encrypted Relay is on, then invite again.",
              ]),
        ].flatMap((note) => ["", `Note: ${note}`]);
        const expires = `Expires: ${DateTime.formatIso(invitation.expiresAt)}`;
        yield* Console.log(
          (kind === "app"
            ? [
                INVITATION_GIVES.app,
                "",
                renderTerminalQrCode(link.url),
                "",
                ...words,
                `Pairing URL: ${link.url}`,
                `App link: ${buildPairingAppLink(link.url)}`,
                expires,
                ...notes,
                "",
                "Scan the code in the mobile app, or use Connect an environment on the other device.",
                "",
              ]
            : [
                INVITATION_GIVES.computer,
                "",
                ...words,
                `Invitation link: ${link.url}`,
                expires,
                ...notes,
                ...(link.usable
                  ? [
                      "",
                      "On the other computer, run:",
                      `  supaterm fleet join "${relay === undefined ? link.url : displayPairingWords(relay.words)}"`,
                    ]
                  : []),
                "",
              ]
          ).join("\n"),
        );
      }),
    ),
  ),
);

const decodeJoinInput = Schema.decodeUnknownOption(FleetJoinInput);

const fleetJoinCommand = Command.make("join", {
  baseDir: baseDirFlag,
  yes: yesFlag,
  invitation: Argument.String("invitation").pipe(
    Argument.withDescription("The invitation link in quotes, or the four words."),
    Argument.variadic({ min: 1 }),
  ),
}).pipe(
  Command.withDescription("Add this computer to a fleet with an invitation from a computer in it."),
  Command.withExamples([
    { command: 'supaterm fleet join "violin garden tiger lamp"' },
    { command: 'supaterm fleet join "<invitation link>"' },
  ]),
  Command.withHandler((flags) =>
    withFleetServer(flags, ({ manage, hint }) =>
      Effect.gen(function* () {
        const typed = decodeJoinInput({ invitation: flags.invitation.join(" ").trim() });
        if (Option.isNone(typed)) {
          return yield* refuse(
            "That is not a fleet invitation. Paste the whole link in quotes, or the four words.",
          );
        }
        const { invitation } = typed.value;
        yield* requireConfirmable(flags.yes);
        const { snapshot } = yield* manage({ type: "show" });
        if (snapshot.fleet !== null) {
          return yield* refuse(
            `This computer is already in a fleet. Leave it first with \`${yield* hint("leave")}\`.`,
          );
        }
        const waitingFor = "Reaching the other computer…";
        const { preview } = yield* manage({ type: "preview", invitation }, waitingFor);
        if (preview === undefined)
          return yield* refuse("The server could not read the invitation.");
        yield* Console.log(
          [
            `Invitation from ${nameOf(preview.label)}.`,
            `Computers in the fleet: ${namesOf(preview.computers)}`,
            "",
            "This computer and every computer in the fleet get full access to each other, and their agents can work on all of them.",
            "Apps paired with the fleet can use this computer too. The same goes for computers and apps added later.",
            "",
          ].join("\n"),
        );
        if (!(yield* confirm(flags.yes, "Join this fleet?"))) return;
        const joined = yield* manage({ type: "join", invitation }, waitingFor);
        const computers = (joined.snapshot.fleet?.members ?? []).filter(
          (member) => member.kind === "computer" && isCurrent(member),
        );
        yield* Console.log(
          `Joined the fleet. Computers in it: ${namesOf(computers.map(({ label }) => label))}\n`,
        );
      }),
    ),
  ),
);

const fleetListCommand = Command.make("list", { baseDir: baseDirFlag, json: jsonFlag }).pipe(
  Command.withDescription("Show the computers and apps in this computer's fleet."),
  Command.withHandler((flags) =>
    withFleetServer(flags, ({ manage, hint }) =>
      Effect.gen(function* () {
        const { snapshot } = yield* manage({ type: "show" });
        yield* flags.json
          ? printJson(snapshot)
          : Effect.flatMap(formatFleet(snapshot, hint), Console.log);
      }),
    ),
  ),
);

const fleetLeaveCommand = Command.make("leave", { baseDir: baseDirFlag, yes: yesFlag }).pipe(
  Command.withDescription("Take this computer out of its fleet. Keeps its projects and threads."),
  Command.withHandler((flags) =>
    withFleetServer(flags, (server) =>
      Effect.gen(function* () {
        const fleet = yield* requireFleet(server);
        yield* Console.log(
          "This computer and the rest of the fleet, apps included, lose access to each other. Your projects and threads stay here.\n",
        );
        if (!(yield* confirm(flags.yes, "Leave this fleet?"))) return;
        const { delivered } = yield* server.manage(
          { type: "leave" },
          "Telling another computer in the fleet…",
        );
        const someoneToTell = fleet.members.some(
          (member) =>
            member.kind === "computer" &&
            member.status === "active" &&
            member.enrollmentId !== fleet.self,
        );
        yield* Console.log(
          [
            "Left the fleet. Your projects and threads are still here.",
            ...(delivered === false && someoneToTell
              ? [
                  "No other computer has heard yet, so they still list this one. Keep Supaterm running here and it tells them once one answers.",
                ]
              : []),
            "",
          ].join("\n"),
        );
      }),
    ),
  ),
);

const fleetRemoveCommand = Command.make("remove", {
  baseDir: baseDirFlag,
  yes: yesFlag,
  member: memberArgument,
}).pipe(
  Command.withDescription("Remove another computer or an app from the whole fleet."),
  Command.withHandler((flags) =>
    withFleetServer(flags, (server) =>
      Effect.gen(function* () {
        const fleet = yield* requireFleet(server);
        const member = yield* findMember(
          fleet.members.filter(isCurrent),
          flags.member,
          `Nothing in the fleet is called ${nameOf(flags.member)}. See \`${yield* server.hint("list")}\`.`,
        );
        if (member.enrollmentId === fleet.self) {
          return yield* refuse(
            `That is this computer. To take it out, run \`${yield* server.hint("leave")}\`.`,
          );
        }
        const name = nameOf(member.label);
        yield* Console.log(
          `${
            member.kind === "computer"
              ? `${name} and the rest of the fleet lose access to each other. Its projects and threads stay on it.`
              : `${name} is signed out of every computer in the fleet.`
          }\nA computer that is asleep applies this once it hears of it.\n`,
        );
        if (!(yield* confirm(flags.yes, `Remove ${name} from the fleet?`))) return;
        yield* server.manage({ type: "remove", enrollmentId: member.enrollmentId });
        yield* Console.log(`Removed ${name} from the fleet.\n`);
      }),
    ),
  ),
);

const fleetAllowCommand = Command.make("allow", {
  baseDir: baseDirFlag,
  member: memberArgument,
}).pipe(
  Command.withDescription(
    "Let a computer or app use this computer again after its access here was revoked.",
  ),
  Command.withHandler((flags) =>
    withFleetServer(flags, (server) =>
      Effect.gen(function* () {
        const fleet = yield* requireFleet(server);
        const member = yield* findMember(
          fleet.members.filter((member) => member.deniedHere && isCurrent(member)),
          flags.member,
          `Nothing called ${nameOf(flags.member)} is blocked on this computer. See \`${yield* server.hint("list")}\`.`,
        );
        yield* server.manage({ type: "allow", enrollmentId: member.enrollmentId });
        yield* Console.log(`${nameOf(member.label)} can use this computer again.\n`);
      }),
    ),
  ),
);

const fleetForgetCommand = Command.make("forget", { baseDir: baseDirFlag }).pipe(
  Command.withDescription(
    "Clear a fleet that removed this computer, or whose key it lost, so it can join again. Use leave otherwise.",
  ),
  Command.withHandler((flags) =>
    withFleetServer(flags, (server) =>
      Effect.gen(function* () {
        const fleet = yield* requireFleet(server);
        if (SELF_NEXT_STEP[fleet.selfStatus] !== "forget") {
          return yield* refuse(
            `The fleet still counts this computer as a member. Run \`${yield* server.hint("leave")}\` instead, so the other computers know it left.`,
          );
        }
        yield* server.manage({ type: "forget" });
        yield* Console.log(
          [
            "Forgot the fleet. Your projects and threads are still here, and this computer can join again.",
            ...(fleet.selfStatus === "identity-lost"
              ? ["The other computers still list it. Remove the old entry on one of them."]
              : []),
            "",
          ].join("\n"),
        );
      }),
    ),
  ),
);

export const fleetCommand = Command.make("fleet").pipe(
  Command.withDescription(
    "Link your computers so each app pairs once and agents can work on all of them.",
  ),
  Command.withSubcommands([
    fleetCreateCommand,
    fleetInviteCommand,
    fleetJoinCommand,
    fleetListCommand,
    fleetLeaveCommand,
    fleetRemoveCommand,
    fleetAllowCommand,
    fleetForgetCommand,
  ]),
);
