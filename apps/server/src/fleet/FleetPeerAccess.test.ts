import { expect, it } from "@effect/vitest";
import { type AuthMcpClientAccess, AuthStandardClientScopes } from "@supaterm/contracts/auth";
import { ThreadId } from "@supaterm/contracts/baseSchemas";
import { OrchestratorMcpFailure } from "@supaterm/contracts/orchestratorMcp";
import { PEER_LINK_THREAD_HISTORY_ROUTE } from "@supaterm/contracts/peerLink";
import type { RuntimeMode } from "@supaterm/contracts/providerPolicy";
import { relayHttpBaseUrl, relayPublicKey } from "@supaterm/shared/relay/protocol";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Ref from "effect/Ref";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import * as Tool from "effect/ai/Tool";
import * as Toolkit from "effect/ai/Toolkit";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpRouter from "effect/http/HttpRouter";
import * as HttpServerRequest from "effect/http/HttpServerRequest";
import * as HttpServerResponse from "effect/http/HttpServerResponse";

import * as EnvironmentAuth from "../auth/EnvironmentAuth.ts";
import * as IrohHelperTestkit from "../iroh/IrohHelper.testkit.ts";
import * as McpHttpServer from "../mcp/McpHttpServer.ts";
import * as McpInvocationContext from "../mcp/McpInvocationContext.ts";
import * as McpToolAccess from "../mcp/McpToolAccess.ts";
import * as PeerClientPairing from "../peer/PeerClientPairing.ts";
import * as PeerLinks from "../peer/PeerLinks.ts";
import * as PeerMcpClient from "../peer/PeerMcpClient.ts";
import * as PeerThreadRelay from "../peer/PeerThreadRelay.ts";
import * as ManagedPolicy from "../policy/ManagedPolicy.ts";
import * as RelayCompanion from "../relay/RelayCompanion.ts";
import { type Computer, type ComputerOptions, joinFleet, startComputer } from "./Fleet.testkit.ts";
import * as FleetPeerAccess from "./FleetPeerAccess.ts";
import { fleetVisibility } from "./fleetVisibility.ts";

const Probe = Schema.Struct({ caller: Schema.String, mode: Schema.String });
const ProbeToolkit = Toolkit.make(
  Tool.make("probe", {
    description: "Reports the calling client and the mode it may start work in.",
    success: Probe,
    failure: OrchestratorMcpFailure,
    failureMode: "return",
    dependencies: [McpInvocationContext.McpInvocationContext],
  }),
);
const tools = McpHttpServer.toolkitRegistration(
  ProbeToolkit,
  McpToolAccess.toLayer(ProbeToolkit, {
    probe: McpToolAccess.reads(() =>
      McpInvocationContext.McpInvocationContext.pipe(
        Effect.map(({ client }) => ({
          caller: client?.label ?? "none",
          mode: McpInvocationContext.clientModeCeiling(client).runtimeMode,
        })),
      ),
    ),
  }),
);

/** A computer whose agents use the links of its own server, as the real one wires them. */
const startAgents = Effect.fn(function* (name: string, options: ComputerOptions = {}) {
  const computer = yield* startComputer(name, { tools, ...options });
  const context = yield* Layer.mergeAll(
    PeerMcpClient.layer,
    PeerThreadRelay.layer,
    PeerClientPairing.layer,
  ).pipe(
    Layer.provideMerge(PeerLinks.layer),
    Layer.provide(FleetPeerAccess.layer),
    Layer.provide(RelayCompanion.layer.pipe(Layer.provide(IrohHelperTestkit.layerTest))),
    Layer.provide(ManagedPolicy.layerTest()),
    Layer.provide(Layer.succeedContext(computer.context)),
    Layer.fresh,
    Layer.build,
  );
  const peers = Context.get(context, PeerMcpClient.PeerMcpClient);
  return {
    ...computer,
    links: Context.get(context, PeerLinks.PeerLinks),
    threads: Context.get(context, PeerThreadRelay.PeerThreadRelay),
    pairing: Context.get(context, PeerClientPairing.PeerClientPairing),
    probe: (target: Computer, runtimeMode: RuntimeMode = "full-access", linkedAt?: string) =>
      peers.call({
        environmentId: target.environmentId,
        tool: "probe",
        arguments: {},
        limits: { runtimeMode },
        ...(linkedAt === undefined ? {} : { linkedAt }),
        success: Probe,
      }),
  };
});
type Agents = Effect.Success<ReturnType<typeof startAgents>>;

const pair = Effect.gen(function* () {
  const mac = yield* startAgents("mac");
  const linux = yield* startAgents("linux");
  yield* joinFleet(linux, mac);
  return { mac, linux };
});

const signIns = (computer: Computer) =>
  Ref.get(computer.requests).pipe(
    Effect.map((requests) => requests.filter((path) => path === "/api/fleet/peer").length),
  );
const storedGrants = ({ sql }: Computer) =>
  sql<{ secret_name: string }>`SELECT secret_name FROM fleet_peer_grants`;
const linkByHand = (from: Agents, to: Computer, access: AuthMcpClientAccess) =>
  to.auth
    .issuePairingCredential()
    .pipe(
      Effect.flatMap(({ credential }) =>
        from.links.link({ url: to.url, pairingCode: credential, access }),
      ),
    );
/** Runs `change`, then waits until the links it affects have followed. */
const followed = <A, E>({ links }: Agents, change: Effect.Effect<A, E>) =>
  Effect.gen(function* () {
    const next = yield* links.changes.pipe(
      Stream.runHead,
      Effect.timeout(Duration.seconds(10)),
      Effect.forkChild({ startImmediately: true }),
    );
    const result = yield* change;
    yield* Fiber.join(next);
    return result;
  }).pipe(Effect.scoped);
const endSessions = (computer: Computer) => computer.sessions.revokeFleet(() => true);

it.live("a fleet's computers are listed untouched, and signed in to once when first used", () =>
  Effect.gen(function* () {
    const { mac, linux } = yield* pair;
    const before = yield* signIns(linux);
    expect(yield* mac.links.list).toMatchObject([
      {
        environmentId: linux.environmentId,
        label: "linux",
        urls: [linux.url],
        access: "full-access",
        status: "reachable",
        fleet: true,
      },
    ]);
    expect(yield* mac.links.names).toEqual([
      { environmentId: linux.environmentId, label: "linux", fleet: true },
    ]);
    const limited = fleetVisibility(["orchestration:read"], mac.links);
    expect(limited.links(yield* mac.links.names)).toEqual([]);
    expect(yield* limited.environments([{ environmentId: linux.environmentId }])).toEqual([]);
    expect((yield* limited.requireReadable(linux.environmentId).pipe(Effect.flip)).reason).toBe(
      "unknown_link",
    );
    const full = fleetVisibility(AuthStandardClientScopes, mac.links);
    expect(full.links(yield* mac.links.names)).toHaveLength(1);
    yield* full.requireReadable(linux.environmentId);
    expect(Option.isSome(yield* mac.links.get(linux.environmentId))).toBe(true);
    expect(Option.isSome(yield* mac.links.summary(linux.environmentId))).toBe(true);
    expect(yield* signIns(linux)).toBe(before);
    expect(yield* storedGrants(mac)).toEqual([]);

    const first = yield* Effect.all(
      [mac.probe(linux), mac.probe(linux), mac.probe(linux), mac.probe(linux)],
      { concurrency: "unbounded" },
    );
    for (const answer of first) {
      expect(answer).toEqual({ caller: "Supaterm · mac", mode: "full-access" });
    }
    yield* mac.probe(linux);
    expect(yield* signIns(linux)).toBe(before + 1);
    // The agent's own mode still narrows a session with full access.
    expect((yield* mac.probe(linux, "auto")).mode).toBe("auto");
    // Each side works on the other.
    expect((yield* linux.probe(mac)).caller).toBe("Supaterm · linux");

    const refused = yield* mac.links.unlink(linux.environmentId).pipe(Effect.flip);
    expect(refused.message).toContain("fleet");
    const link = Option.getOrThrow(yield* mac.links.get(linux.environmentId));
    expect(
      yield* mac.links.setAutomaticMoves({ ...link, enabled: true }).pipe(
        Effect.flip,
        Effect.map(({ reason }) => reason),
      ),
    ).toBe("unknown_link");
    yield* mac.probe(linux);
  }).pipe(Effect.scoped),
);

it.live("a computer that never heard of this one lets it in on its records", () =>
  Effect.gen(function* () {
    const { mac, linux } = yield* pair;
    yield* Ref.set(mac.asleep, true);
    const mini = yield* startAgents("mini");
    yield* joinFleet(linux, mini);
    yield* Ref.set(mac.asleep, false);
    expect((yield* mini.probe(mac)).caller).toBe("Supaterm · mini");
  }).pipe(Effect.scoped),
);

it.live("a limited link made by hand keeps its limits and outlives the fleet", () =>
  Effect.gen(function* () {
    const { mac, linux } = yield* pair;
    yield* linkByHand(mac, linux, "auto");
    const before = yield* signIns(linux);
    const listed = yield* mac.links.list;
    expect(listed).toMatchObject([{ access: "auto", status: "reachable" }]);
    expect(listed[0]).not.toHaveProperty("fleet");
    expect((yield* mac.probe(linux)).mode).toBe("auto");
    expect(yield* signIns(linux)).toBe(before);

    yield* followed(mac, mac.commands.remove(yield* mac.enrollmentOf("linux")));
    expect((yield* mac.probe(linux)).mode).toBe("auto");

    // Work sent under the limited link is refused once only another session could carry it.
    const mini = yield* startAgents("mini");
    yield* joinFleet(mac, mini);
    const limited = yield* linkByHand(mac, mini, "auto");
    const generation = DateTime.formatIso(limited.linkedAt);
    yield* mac.probe(mini, "full-access", generation);
    yield* mac.links.unlink(mini.environmentId);
    expect((yield* mac.probe(mini)).mode).toBe("full-access");
    const moved = yield* mac.probe(mini, "full-access", generation).pipe(Effect.flip);
    expect(moved.code).toBe("invalid_request");
  }).pipe(Effect.scoped),
);

it.live("an expired link made by hand gives way to the fleet, but not for its own work", () =>
  Effect.gen(function* () {
    const { mac, linux } = yield* pair;
    const limited = yield* linkByHand(mac, linux, "auto");
    yield* mac.sql`UPDATE peer_environment_links SET expires_at = '2020-01-01T00:00:00.000Z'`;
    expect(yield* mac.links.list).toMatchObject([{ fleet: true, access: "full-access" }]);
    expect((yield* mac.probe(linux)).mode).toBe("full-access");
    const own = yield* mac.links
      .resolve(linux.environmentId, { linkedAt: DateTime.formatIso(limited.linkedAt) })
      .pipe(Effect.flip);
    expect(own.reason).toBe("expired");
    expect((yield* mac.links.unlink(linux.environmentId)).removed).toBe(true);
    expect(yield* mac.links.list).toMatchObject([{ fleet: true }]);
  }).pipe(Effect.scoped),
);

it.live("removal stops the next call, and joining again starts a new session", () =>
  Effect.gen(function* () {
    const { mac, linux } = yield* pair;
    yield* mac.probe(linux);
    const [grant] = yield* storedGrants(mac);
    const token = mac.secrets.get(grant!.secret_name);
    expect(Option.isSome(yield* token)).toBe(true);

    yield* followed(
      mac,
      Effect.gen(function* () {
        yield* mac.commands.remove(yield* mac.enrollmentOf("linux"));
        const calls = (yield* Ref.get(linux.requests)).filter((path) => path === "/mcp").length;
        const refused = yield* mac.probe(linux).pipe(Effect.flip);
        expect(refused.message).toContain("linux was removed from this environment's fleet");
        const after = (yield* Ref.get(linux.requests)).filter((path) => path === "/mcp").length;
        expect(after).toBe(calls);
      }),
    );
    expect(yield* mac.links.list).toEqual([]);
    expect(yield* storedGrants(mac)).toEqual([]);
    expect(Option.isNone(yield* token)).toBe(true);

    yield* linux.commands.forget;
    yield* followed(mac, joinFleet(mac, linux));
    expect((yield* mac.probe(linux)).mode).toBe("full-access");

    yield* followed(mac, mac.commands.leave);
    expect(yield* mac.links.list).toEqual([]);
    expect(yield* storedGrants(mac)).toEqual([]);
    expect((yield* mac.probe(linux).pipe(Effect.flip)).code).toBe("invalid_request");
  }).pipe(Effect.scoped),
);

it.live("a session that ended is replaced once, and a refusal is not asked again", () =>
  Effect.gen(function* () {
    const { mac, linux } = yield* pair;
    yield* mac.probe(linux);
    const old = Option.getOrThrow(yield* mac.links.get(linux.environmentId));
    yield* endSessions(linux);
    expect((yield* mac.probe(linux)).mode).toBe("full-access");
    expect(yield* signIns(linux)).toBe(2);
    expect(yield* storedGrants(mac)).toHaveLength(1);
    const earlier = yield* mac
      .probe(linux, "full-access", DateTime.formatIso(old.linkedAt))
      .pipe(Effect.flip);
    expect(earlier.code).toBe("invalid_request");

    const [session] = yield* linux.auth
      .listSessions()
      .pipe(Effect.map((all) => all.filter(({ client }) => client.label === "Supaterm · mac")));
    yield* linux.auth.revokeSession(session!.sessionId);
    const denied = yield* mac.probe(linux).pipe(Effect.flip);
    expect(denied.code).toBe("capability_denied");
    expect(yield* signIns(linux)).toBe(3);
    expect(yield* storedGrants(mac)).toEqual([]);

    yield* linux.commands.allow(yield* linux.enrollmentOf("mac"));
    expect((yield* mac.probe(linux)).mode).toBe("full-access");
  }).pipe(Effect.scoped),
);

it.live("reading a thread and pairing a client start a new session too when theirs ended", () =>
  Effect.gen(function* () {
    const mac = yield* startAgents("mac");
    const linux = yield* startAgents("linux", {
      capabilities: { linkThreadStream: true, linkClientPairing: true },
      // It shares no thread, so an accepted session hears that the thread is gone.
      routes: HttpRouter.add(
        "GET",
        PEER_LINK_THREAD_HISTORY_ROUTE,
        Effect.gen(function* () {
          const auth = yield* EnvironmentAuth.EnvironmentAuth;
          const request = yield* HttpServerRequest.HttpServerRequest;
          const caller = yield* auth.authenticateMcpClient(request).pipe(Effect.option);
          return Option.isSome(caller)
            ? HttpServerResponse.jsonUnsafe({ error: "thread_not_found" }, { status: 404 })
            : HttpServerResponse.jsonUnsafe({ error: "unauthorized" }, { status: 401 });
        }),
      ),
    });
    yield* joinFleet(linux, mac);
    const { environmentId } = linux;
    yield* mac.probe(linux);

    yield* endSessions(linux);
    const read = yield* mac.threads
      .historyPage({ environmentId, threadId: ThreadId.make("thread:gone"), cursor: "start" })
      .pipe(Effect.flip);
    expect(read.reason).toBe("thread_not_found");
    expect(yield* signIns(linux)).toBe(2);

    yield* endSessions(linux);
    const paired = yield* mac.pairing.request({ environmentId }, mac.owner);
    expect(paired.type).toBe("credential");
    expect(yield* signIns(linux)).toBe(3);

    yield* endSessions(linux);
    yield* Ref.set(linux.asleep, true);
    expect((yield* mac.probe(linux).pipe(Effect.flip)).code).toBe("orchestration_error");
  }).pipe(Effect.scoped),
);

it.live("a computer behind the relay keeps its tunnel only while it is used and in the fleet", () =>
  Effect.gen(function* () {
    const relay = new URL(relayHttpBaseUrl(relayPublicKey(new Uint8Array(32).fill(7)))).origin;
    const mac = yield* startAgents("mac");
    const linux = yield* startAgents("linux", { relay });
    yield* joinFleet(mac, linux);
    expect(yield* mac.links.list).toMatchObject([{ urls: [relay], status: "reachable" }]);
    expect((yield* mac.probe(linux)).mode).toBe("full-access");
    const { url } = yield* mac.links.resolve(linux.environmentId);
    const ask = HttpClient.get(`${url}/.well-known/supaterm/environment`).pipe(
      Effect.provide(FetchHttpClient.layer),
      Effect.map(({ status }) => status),
      Effect.orElseSucceed(() => "closed" as const),
    );
    expect(yield* ask).toBe(200);
    yield* followed(mac, mac.commands.remove(yield* mac.enrollmentOf("linux")));
    expect(yield* ask).toBe("closed");
  }).pipe(Effect.scoped),
);
