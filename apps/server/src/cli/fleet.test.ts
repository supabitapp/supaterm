// oxlint-disable effecttsgo/node-builtin-import -- CLI integration exercises Node HTTP and filesystem boundaries.
import * as NodeHttp from "node:http";
import * as NodePath from "node:path";

import * as NodeServices from "@effect/platform-node/NodeServices";
import { EnvironmentId } from "@supaterm/contracts/baseSchemas";
import { ORCHESTRATION_PROTOCOL_VERSION } from "@supaterm/contracts/environment";
import {
  type FleetCommand,
  type FleetCommandResult,
  FleetEnrollmentId,
  FleetId,
  type FleetMember,
  type FleetState,
} from "@supaterm/contracts/fleet";
import { buildPairingAppLink, resolveRemotePairingTarget } from "@supaterm/shared/remote";
import { assert, expect, it } from "@effect/vitest";
import type * as Cause from "effect/Cause";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Queue from "effect/Queue";
import * as Terminal from "effect/Terminal";
import * as TestConsole from "effect/testing/TestConsole";

import { layerCliRuntime, runCliWith } from "../binCli.ts";
import { installApp, startComputer } from "../fleet/Fleet.testkit.ts";
import {
  makePersistedServerRuntimeState,
  persistServerRuntimeState,
} from "../serverRuntimeState.ts";
import { renderTerminalQrCode } from "../startupAccess.ts";

const layerCliTest = Layer.merge(layerCliRuntime, Layer.fresh(TestConsole.layer));

const makeHome = (origin?: string) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const home = yield* fs.makeTempDirectoryScoped({ prefix: "supaterm-fleet-cli-" });
    if (origin !== undefined) yield* recordServer(home, origin);
    return home;
  });

const recordServer = (home: string, origin: string) =>
  Effect.gen(function* () {
    yield* persistServerRuntimeState({
      path: NodePath.join(home, "userdata", "server-runtime.json"),
      state: yield* makePersistedServerRuntimeState({
        config: { host: "127.0.0.1", devUrl: undefined },
        port: Number(new URL(origin).port),
      }),
    });
  });

/** What one command printed, and the message of the error it ended with. */
const fleet = (home: string, ...[name, ...args]: ReadonlyArray<string>) =>
  Effect.gen(function* () {
    const before = (yield* TestConsole.logLines).length;
    const error = yield* runCliWith(["fleet", name!, "--base-dir", home, ...args], {
      version: "0.0.0",
    }).pipe(
      Effect.as(undefined),
      Effect.catch((failure) => Effect.succeed(failure)),
    );
    const output = (yield* TestConsole.logLines).slice(before).map(String).join("\n");
    return {
      output,
      error,
      message:
        error === undefined
          ? undefined
          : "userMessage" in error
            ? error.userMessage
            : error.message,
    };
  });

const withTerminal = (isTTY: boolean) =>
  Effect.acquireRelease(
    Effect.sync(() =>
      [process.stdin, process.stdout].map((stream) => {
        const descriptor = Object.getOwnPropertyDescriptor(stream, "isTTY");
        Object.defineProperty(stream, "isTTY", { configurable: true, value: isTTY });
        return { stream, descriptor };
      }),
    ),
    (saved) =>
      Effect.sync(() => {
        for (const { stream, descriptor } of saved) {
          if (descriptor === undefined) Reflect.deleteProperty(stream, "isTTY");
          else Object.defineProperty(stream, "isTTY", descriptor);
        }
      }),
  );

const answering = (key: string) =>
  Effect.provideService(
    Terminal.Terminal,
    Terminal.make({
      columns: Effect.succeed(80),
      rows: Effect.succeed(24),
      size: Queue.unbounded<Terminal.Size, Cause.Done>(),
      readInput: Effect.gen(function* () {
        const input = yield* Queue.unbounded<Terminal.UserInput, Cause.Done>();
        yield* Queue.offer(input, {
          input: Option.some(key),
          key: { name: key, ctrl: false, meta: false, shift: false },
        });
        return input;
      }),
      readLine: Effect.succeed(key),
      display: () => Effect.void,
    }),
  );

const startWithCli = (name: string) =>
  Effect.gen(function* () {
    const home = yield* makeHome();
    const computer = yield* startComputer(name, { home });
    yield* recordServer(home, computer.url);
    return { ...computer, home };
  });

it.live("a fleet is created, joined, managed and left from the terminal", () =>
  Effect.gen(function* () {
    yield* withTerminal(false);
    const office = yield* startWithCli("office");
    const studio = yield* startWithCli("studio");

    expect((yield* fleet(studio.home, "list")).output).toContain("not in a fleet");
    expect((yield* fleet(studio.home, "leave", "--yes")).message).toContain("not in a fleet");
    expect((yield* fleet(office.home, "create")).output).toContain("Created a fleet");
    const again = yield* fleet(office.home, "create");
    expect(again.error).toMatchObject({ _tag: "UserError", cause: { _tag: "FleetError" } });
    expect(again.message).toMatch(/already in a fleet/);

    const invited = yield* fleet(office.home, "invite");
    expect(invited.output).toContain("full access to every computer in the fleet");
    expect(invited.output).toContain("Encrypted Relay could not carry this invitation");
    expect(invited.output).toContain("Another computer cannot use this link.");
    expect(invited.output).not.toContain("On the other computer, run:");
    const link = /^Invitation link: (.+)$/m.exec(invited.output)?.[1] ?? "";
    const { fleet: created } = yield* office.commands.show;
    expect(resolveRemotePairingTarget({ pairingUrl: link })).toMatchObject({
      httpBaseUrl: `${office.url}/`,
      environmentId: office.environmentId,
      fleet: { kind: "computer", fleetId: created?.fleetId },
    });

    const unconfirmed = yield* fleet(studio.home, "join", link);
    expect(unconfirmed.message).toContain("Run again with --yes");
    const declined = yield* Effect.scoped(
      withTerminal(true).pipe(
        Effect.andThen(fleet(studio.home, "join", link).pipe(answering("n"))),
      ),
    );
    expect(declined.output).toContain("Computers in the fleet: office");
    expect(declined.output).toContain("full access to each other");
    expect(declined.output).toContain("Nothing changed.");
    expect((yield* studio.commands.show).fleet).toBeNull();

    const joined = yield* Effect.scoped(
      withTerminal(true).pipe(
        Effect.andThen(fleet(studio.home, "join", link).pipe(answering("y"))),
      ),
    );
    expect(joined.output).toContain("Joined the fleet. Computers in it: office, studio");
    expect(yield* office.members).toEqual({ office: "active", studio: "active" });
    expect((yield* fleet(studio.home, "join", link, "--yes")).message).toContain(
      "already in a fleet",
    );

    const phone = installApp("phone");
    const subject = phone.newSubject();
    const forApp = yield* fleet(office.home, "invite", "--app", "--no-relay");
    expect(forApp.output).toContain("including ones added later");
    expect(forApp.output).not.toContain("Encrypted Relay could not");
    const appLink = /^Pairing URL: (.+)$/m.exec(forApp.output)?.[1] ?? "";
    expect(forApp.output).toContain(renderTerminalQrCode(appLink));
    expect(forApp.output).toContain(`App link: ${buildPairingAppLink(appLink)}`);
    const target = resolveRemotePairingTarget({ pairingUrl: appLink });
    expect(target.fleet).toEqual({ kind: "app", fleetId: created?.fleetId });
    yield* phone.enroll(office, target.credential, subject);

    const removal = yield* fleet(office.home, "remove", "PHONE");
    expect(removal.message).toContain("Run again with --yes");
    expect(yield* office.members).toMatchObject({ phone: "active" });
    yield* fleet(office.home, "remove", "PHONE", "--yes");
    expect(yield* office.members).toMatchObject({ phone: "removed" });
    expect((yield* fleet(office.home, "remove", "office", "--yes")).message).toContain(
      "fleet leave",
    );

    expect((yield* fleet(studio.home, "forget")).message).toContain("fleet leave");
    const left = yield* fleet(studio.home, "leave", "--yes");
    expect(left.output).toContain("Your projects and threads are still here.");
    expect(left.output).not.toContain("No other computer has heard yet");
    expect(yield* office.members).toMatchObject({ studio: "departed" });

    const sessions = yield* office.auth.listSessions();
    expect(sessions.filter(({ subject: owner }) => owner === "cli")).toEqual([]);
  }).pipe(Effect.provide(Layer.merge(layerCliTest, NodeServices.layer)), Effect.scoped),
);

const ids = {
  self: "s".repeat(43),
  dashed: `-${"d".repeat(42)}`,
  twin: "t".repeat(43),
  old: "o".repeat(43),
};
const member = (
  enrollmentId: string,
  label: string,
  rest: Partial<FleetMember> = {},
): FleetMember => ({
  enrollmentId: FleetEnrollmentId.make(enrollmentId),
  kind: "computer",
  status: "active",
  label,
  joinedAt: 0,
  ...rest,
});
const fleetId = FleetId.make("f".repeat(43));
const fleetState = (rest: Partial<FleetState> = {}): FleetState => ({
  fleetId,
  self: FleetEnrollmentId.make(ids.self),
  selfStatus: "active",
  digest: "digest",
  members: [
    member(ids.self, "office"),
    member(ids.dashed, "laptop\u001b[2J", { status: "suspended", deniedHere: true }),
    member(ids.twin, "Laptop [2J", { kind: "app" }),
    member(ids.old, "attic", { status: "departed" }),
  ],
  ...rest,
});

/** A server that gives set answers, for states that take several computers or a relay to reach. */
const startAnswering = (
  answer: (command: FleetCommand) => Omit<FleetCommandResult, "invitation"> & {
    readonly invitation?: unknown;
  },
) =>
  Effect.gen(function* () {
    const commands: Array<FleetCommand> = [];
    const server = yield* Effect.acquireRelease(
      Effect.callback<NodeHttp.Server>((resume) => {
        const created = NodeHttp.createServer((request, response) => {
          let body = "";
          request.on("data", (chunk: Buffer) => {
            body += chunk.toString("utf8");
          });
          request.on("end", () => {
            response.writeHead(200, { "content-type": "application/json" });
            if (request.url !== "/api/fleet/manage") {
              response.end(
                JSON.stringify({
                  environmentId: "env-office",
                  label: "office",
                  platform: { os: "linux", arch: "x64" },
                  serverVersion: "0.0.1",
                  orchestrationProtocolVersion: ORCHESTRATION_PROTOCOL_VERSION,
                  capabilities: {},
                }),
              );
              return;
            }
            const command = JSON.parse(body) as FleetCommand;
            commands.push(command);
            response.end(JSON.stringify(answer(command)));
          });
        });
        created.listen(0, "127.0.0.1", () => resume(Effect.succeed(created)));
      }),
      (created) => Effect.sync(() => created.close()),
    );
    const address = server.address();
    if (address === null || typeof address === "string") return yield* Effect.die("no TCP address");
    return { home: yield* makeHome(`http://127.0.0.1:${address.port}`), commands };
  });

it.live("list and member commands tell apart members that look alike", () =>
  Effect.gen(function* () {
    const snapshot = { fleet: fleetState() };
    const { home, commands } = yield* startAnswering(() => ({ snapshot }));

    const { output } = yield* fleet(home, "list");
    expect(output).toContain(`  office (this computer): active\n    ${ids.self}`);
    expect(output).toContain("laptop [2J: on hold while removals conflict");
    expect(output).toContain("blocked on this computer only");
    expect(output).toContain("No longer in the fleet\n  attic: left");
    expect(output).toContain(`-- ${ids.dashed}`);
    expect(output).not.toContain("\u001b");
    expect(JSON.parse((yield* fleet(home, "list", "--json")).output)).toEqual(snapshot);

    const ambiguous = yield* fleet(home, "remove", "laptop [2J", "--yes");
    expect(ambiguous.message).toContain(`-- ${ids.dashed} (computer)`);
    expect(ambiguous.message).toContain(`${ids.twin} (app)`);
    expect((yield* fleet(home, "remove", "attic", "--yes")).message).toContain("Nothing in the");
    expect((yield* fleet(home, "allow", "office")).message).toContain("blocked on this computer");
    assert.deepEqual(
      commands.filter(({ type }) => type !== "show"),
      [],
    );

    yield* fleet(home, "remove", "--yes", "--", ids.dashed);
    yield* fleet(home, "allow", "laptop [2J");
    assert.deepEqual(
      commands.filter(({ type }) => type !== "show"),
      [
        { type: "remove", enrollmentId: FleetEnrollmentId.make(ids.dashed) },
        { type: "allow", enrollmentId: FleetEnrollmentId.make(ids.dashed) },
      ],
    );
  }).pipe(Effect.provide(Layer.merge(layerCliTest, NodeServices.layer)), Effect.scoped),
);

it.live("a removed computer is told to forget its fleet, and one that left waits to be heard", () =>
  Effect.gen(function* () {
    const removed = yield* startAnswering(() => ({
      snapshot: { fleet: fleetState({ selfStatus: "identity-lost" }) },
    }));
    expect((yield* fleet(removed.home, "list")).output).toMatch(/Run `.*fleet forget/);
    expect((yield* fleet(removed.home, "forget")).output).toContain("Remove the old entry");
    expect(removed.commands.at(-1)).toEqual({ type: "forget" });

    const asleep = member(ids.twin, "studio");
    const leaving = yield* startAnswering(({ type }) => ({
      snapshot: {
        fleet:
          type === "leave" ? null : fleetState({ members: [member(ids.self, "office"), asleep] }),
      },
      ...(type === "leave" ? { delivered: false } : {}),
    }));
    expect((yield* fleet(leaving.home, "leave", "--yes")).output).toContain(
      "No other computer has heard yet",
    );
  }).pipe(Effect.provide(Layer.merge(layerCliTest, NodeServices.layer)), Effect.scoped),
);

it.live("an invitation the relay carries shows its words and link", () =>
  Effect.gen(function* () {
    const pairingUrl = `https://${"11".repeat(16)}.${"22".repeat(16)}.relay.supaterm.alt/pair#token=PAIRCODE&iroh=&fleet=computer.${fleetId}`;
    const expiresAt = "2026-01-01T00:05:00.000Z";
    const { home, commands } = yield* startAnswering((command) => ({
      snapshot: { fleet: fleetState() },
      invitation: {
        id: "link-1",
        kind: command.type === "invite" ? command.kind : "computer",
        fleetId,
        credential: "PAIRCODE",
        expiresAt,
        relay: { id: "link-1", words: "violin-garden-tiger-lamp", pairingUrl, expiresAt },
      },
    }));
    const { output } = yield* fleet(home, "invite", "--label", "attic");
    expect(output).toContain("Pairing words: violin garden tiger lamp");
    expect(output).toContain(`Invitation link: ${pairingUrl}`);
    expect(output).toContain(`Expires: ${expiresAt}`);
    expect(output).toContain('supaterm fleet join "violin garden tiger lamp"');
    expect(output).not.toContain("Note:");
    yield* fleet(home, "invite", "--app", "--no-relay");
    expect(commands).toEqual([
      { type: "invite", kind: "computer", words: true, label: "attic" },
      { type: "invite", kind: "app", words: false },
    ]);

    const joining = yield* startAnswering(({ type }) => ({
      snapshot: { fleet: type === "join" ? fleetState() : null },
      ...(type === "preview"
        ? {
            preview: {
              fleetId,
              kind: "computer" as const,
              environmentId: EnvironmentId.make("env-studio"),
              label: "studio",
              computers: ["studio"],
            },
          }
        : {}),
    }));
    yield* fleet(joining.home, "join", "--yes", "violin", "garden", "tiger", "lamp");
    const invitation = "violin garden tiger lamp";
    expect(joining.commands).toEqual([
      { type: "show" },
      { type: "preview", invitation },
      { type: "join", invitation },
    ]);
  }).pipe(Effect.provide(Layer.merge(layerCliTest, NodeServices.layer)), Effect.scoped),
);

it.effect("every fleet command needs the running server", () =>
  Effect.gen(function* () {
    const home = yield* makeHome();
    for (const args of [["create"], ["list", "--json"], ["leave", "--yes"]]) {
      const { error, message } = yield* fleet(home, ...args);
      expect(error).toMatchObject({ _tag: "CliServerNotRunningError" });
      expect(message).toContain(`serve --base-dir ${home}`);
    }
    const fs = yield* FileSystem.FileSystem;
    expect(yield* fs.readDirectory(home)).toEqual([]);
  }).pipe(Effect.provide(Layer.merge(layerCliTest, NodeServices.layer)), Effect.scoped),
);
