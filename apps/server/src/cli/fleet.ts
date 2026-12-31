import {
  AuthAccessReadScope,
  AuthAccessWriteScope,
  type AuthEnvironmentScope,
  AuthStandardClientScopes,
} from "@supaterm/contracts/auth";
import type { FleetMember, FleetView } from "@supaterm/contracts/fleet";
import { displayPairingWords } from "@supaterm/shared/iroh/protocol";
import * as Console from "effect/Console";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Redacted from "effect/Redacted";
import * as References from "effect/References";
import * as Schema from "effect/Schema";
import * as Argument from "effect/cli/Argument";
import * as Command from "effect/cli/Command";
import * as Flag from "effect/cli/Flag";
import * as GlobalFlag from "effect/cli/GlobalFlag";
import * as Prompt from "effect/cli/Prompt";

import * as EnvironmentAuth from "../auth/EnvironmentAuth.ts";
import * as ServerConfig from "../config.ts";
import { readLiveServerRuntimeState } from "../serverRuntimeState.ts";
import {
  authLocationFlags,
  type CliAuthLocationFlags,
  requireMatchingServerVersion,
  resolveCliAuthConfig,
  resolveCliWorktreeHome,
} from "./config.ts";
import { jsonFlag, printJson } from "./json.ts";
import * as RunningServer from "./runningServer.ts";
import { failServerNotRunning } from "./serverNotRunning.ts";

export class FleetCommandError extends Schema.TaggedError<FleetCommandError>()(
  "FleetCommandError",
  { detail: Schema.String },
) {
  override get message(): string {
    return this.detail;
  }
}

const locateServer = Effect.fn("cli.fleet.locateServer")(function* (flags: CliAuthLocationFlags) {
  const worktreeHome = yield* resolveCliWorktreeHome(flags.baseDir);
  const config = yield* resolveCliAuthConfig(
    { ...flags, baseDir: worktreeHome === undefined ? flags.baseDir : Option.some(worktreeHome) },
    yield* GlobalFlag.LogLevel,
    { quietLogs: true, prepareDirectories: false },
  );
  const running = yield* readLiveServerRuntimeState(config.serverRuntimeStatePath);
  if (Option.isNone(running)) {
    const notRunning = yield* failServerNotRunning({
      baseDir: config.baseDir,
      explicitBaseDir: flags.baseDir,
      inLinkedWorktree: worktreeHome !== undefined,
    }).pipe(Effect.flip);
    return yield* new FleetCommandError({
      detail: `Fleet needs Supaterm running, because only the running server holds this computer's Encrypted Relay.\n${notRunning.message}`,
    });
  }
  yield* requireMatchingServerVersion(running.value);
  return { config, origin: running.value.origin };
});

type FleetServer = Effect.Success<ReturnType<typeof locateServer>>;

const callFleet = <A, E, R>(
  server: FleetServer,
  scopes: ReadonlyArray<AuthEnvironmentScope>,
  call: (fleet: RunningServer.ServerClient["fleetAccess"]) => Effect.Effect<A, E, R>,
) =>
  RunningServer.serverClient(server.origin, scopes).pipe(
    Effect.flatMap((client) => call(client.fleetAccess)),
    Effect.scoped,
    Effect.provide(
      EnvironmentAuth.layerRuntime.pipe(
        Layer.provide(ServerConfig.layer(server.config)),
        Layer.provide(Layer.succeed(References.MinimumLogLevel, "Error")),
      ),
    ),
  );

const readState = (server: FleetServer) =>
  callFleet(server, [AuthAccessReadScope], (fleet) => fleet.state({ headers: {} }));

const NOT_IN_FLEET =
  "This computer is in no Fleet. Start one with `supaterm fleet invite`, or join one with `supaterm fleet join`.";

const isTerminal = () => process.stdin.isTTY === true && process.stdout.isTTY === true;

const confirm = Effect.fn("cli.fleet.confirm")(function* (message: string, yes: boolean) {
  if (yes) return true;
  if (!isTerminal()) {
    return yield* new FleetCommandError({
      detail: "Not a terminal, so nothing changed. Rerun with --yes to confirm from a script.",
    });
  }
  return yield* Prompt.run(Prompt.Confirm({ message, initial: false })).pipe(
    Effect.catchTags({ QuitError: () => Effect.succeed(false) }),
  );
});

const memberLine = (member: FleetMember, self: FleetView["self"]) =>
  `  ${member.key}  ${member.kind.padEnd(8)}  ${member.label}${member.key === self ? " (this computer)" : ""}`;

const formatStatus = (view: FleetView) => {
  if (view.state === null) return NOT_IN_FLEET;
  const members = view.state.members.map(({ member }) => member);
  const labelOf = (key: string) => members.find((member) => member.key === key)?.label ?? key;
  const waiting = view.state.removals.filter((removal) => removal.waitingFor.length > 0);
  return [
    "Fleet members:",
    ...members.map((member) => memberLine(member, view.self)),
    ...(waiting.length === 0
      ? []
      : [
          "Removals still waiting for computers:",
          ...waiting.map(
            (removal) =>
              `  ${removal.key}  ${removal.label}, removed by ${labelOf(removal.removedBy)}, waiting for ${removal.waitingFor.map(labelOf).join(", ")}`,
          ),
        ]),
  ].join("\n");
};

const findMember = Effect.fn("cli.fleet.findMember")(function* (view: FleetView, query: string) {
  if (view.state === null) return yield* new FleetCommandError({ detail: NOT_IN_FLEET });
  const members = view.state.members.map(({ member }) => member);
  const wanted = query.trim().toLowerCase();
  const byKey = members.find((member) => member.key === wanted);
  if (byKey !== undefined) return byKey;
  const named = members.filter((member) => member.label.toLowerCase() === wanted);
  if (named.length === 1) return named[0]!;
  return yield* new FleetCommandError({
    detail:
      named.length === 0
        ? `No Fleet member has the name or key ${query}. See \`supaterm fleet status\`.`
        : [
            `${named.length} Fleet members are called ${query}. Pass one key:`,
            ...named.map((member) => memberLine(member, view.self)),
          ].join("\n"),
  });
});

const showStatus = Effect.fn("cli.fleet.status")(function* (
  flags: CliAuthLocationFlags & { readonly json: boolean },
) {
  const view = yield* readState(yield* locateServer(flags));
  yield* flags.json ? printJson(view) : Console.log(formatStatus(view));
});

const statusFlags = { ...authLocationFlags, json: jsonFlag };

const yesFlag = Flag.Boolean("yes").pipe(
  Flag.withAlias("y"),
  Flag.withDescription("Don't ask first. Scripts need this."),
  Flag.withDefault(false),
);

const fleetStatusCommand = Command.make("status", statusFlags).pipe(
  Command.withDescription(
    "List the Fleet's computers and devices, and removals some computers have yet to apply.",
  ),
  Command.withHandler((flags) => showStatus(flags)),
);

const fleetInviteCommand = Command.make("invite", authLocationFlags).pipe(
  Command.withDescription(
    "Invite a computer or phone with four words or a link, good once for five minutes. Starts a Fleet the first time.",
  ),
  Command.withHandler(
    Effect.fn("cli.fleet.invite")(function* (flags) {
      const server = yield* locateServer(flags);
      const invitation = yield* callFleet(server, AuthStandardClientScopes, (fleet) =>
        fleet.invite({ headers: {} }),
      );
      yield* Console.log(
        [
          `Words: ${displayPairingWords(invitation.words)}`,
          `Link: ${invitation.invitationUrl}`,
          `Expires: ${DateTime.formatIso(invitation.expiresAt)}, or once someone joins with it.`,
          "",
          "Anyone who joins with it controls every Fleet computer and can add or remove devices.",
        ].join("\n"),
      );
    }),
  ),
);

const fleetJoinCommand = Command.make("join", {
  ...authLocationFlags,
  invitation: Argument.String("words-or-link").pipe(
    Argument.withDescription(
      "The four words or the link from `supaterm fleet invite`. Leave it out to type it privately.",
    ),
    Argument.variadic(),
  ),
}).pipe(
  Command.withDescription("Join a Fleet with an invitation from one of its computers."),
  Command.withHandler(
    Effect.fn("cli.fleet.join")(function* (flags) {
      const server = yield* locateServer(flags);
      const given = flags.invitation.join(" ").trim();
      if (given === "" && !isTerminal()) {
        return yield* new FleetCommandError({
          detail: "Not a terminal, so nothing to type into. Pass the words or link instead.",
        });
      }
      const invitation =
        given !== ""
          ? Option.some(given)
          : yield* Prompt.run(
              Prompt.Hidden({ message: "Invitation words or link (hidden as you type)" }),
            ).pipe(
              Effect.map((typed) => Option.some(Redacted.value(typed).trim())),
              Effect.catchTags({ QuitError: () => Effect.succeed(Option.none<string>()) }),
            );
      if (Option.isNone(invitation) || invitation.value === "") {
        return yield* Console.log("Did not join a Fleet.");
      }
      const view = yield* callFleet(server, AuthStandardClientScopes, (fleet) =>
        fleet.join({ headers: {}, payload: { invitationUrl: invitation.value } }),
      );
      yield* Console.log(`Joined the Fleet.\n${formatStatus(view)}`);
    }),
  ),
);

const fleetRemoveCommand = Command.make("remove", {
  ...authLocationFlags,
  member: Argument.String("member").pipe(
    Argument.withDescription("A member's key, or its name when no other member has it."),
  ),
  yes: yesFlag,
}).pipe(
  Command.withDescription(
    "Remove a computer or device. Each Fleet computer cuts it off once it hears of the removal.",
  ),
  Command.withHandler(
    Effect.fn("cli.fleet.remove")(function* (flags) {
      const server = yield* locateServer(flags);
      const view = yield* readState(server);
      const member = yield* findMember(view, flags.member);
      const self = member.key === view.self;
      const confirmed = yield* confirm(
        self
          ? `${member.label} is this computer. Leave the Fleet?`
          : `Remove ${member.label} from the Fleet? It loses access to every Fleet computer.`,
        flags.yes,
      );
      if (!confirmed) return yield* Console.log("Left as is.");
      yield* callFleet(server, [AuthAccessWriteScope], (fleet) =>
        fleet.remove({ headers: {}, payload: { key: member.key } }),
      );
      yield* Console.log(
        self
          ? "Left the Fleet."
          : `Removed ${member.label}. Fleet computers stop letting it in as they hear of it; \`supaterm fleet status\` lists any that have not yet.`,
      );
    }),
  ),
);

const fleetLeaveCommand = Command.make("leave", { ...authLocationFlags, yes: yesFlag }).pipe(
  Command.withDescription("Take this computer out of its Fleet."),
  Command.withHandler(
    Effect.fn("cli.fleet.leave")(function* (flags) {
      const server = yield* locateServer(flags);
      if ((yield* readState(server)).state === null) {
        return yield* new FleetCommandError({ detail: NOT_IN_FLEET });
      }
      const confirmed = yield* confirm(
        "Leave the Fleet? Its computers and devices stop opening this one, and this one stops opening them.",
        flags.yes,
      );
      if (!confirmed) return yield* Console.log("Left as is.");
      yield* callFleet(server, [AuthAccessWriteScope], (fleet) => fleet.leave({ headers: {} }));
      yield* Console.log("Left the Fleet.");
    }),
  ),
);

export const fleetCommand = Command.make("fleet", statusFlags).pipe(
  Command.withDescription(
    "Group your computers and phones so each can open every Fleet computer, without an account.",
  ),
  Command.withHandler((flags) => showStatus(flags)),
  Command.withSubcommands([
    fleetStatusCommand,
    fleetInviteCommand,
    fleetJoinCommand,
    fleetRemoveCommand,
    fleetLeaveCommand,
  ]),
);
