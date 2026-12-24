// Agents reach the HTTP MCP servers Supaterm signed in to through Supaterm's own endpoint,
// /mcp/up/<name>. Provider config holds only that URL and the session's Supaterm bearer; Supaterm adds
// the upstream's token on the last hop (McpGatewayHttp).
import type { McpHttpTransport, ResolvedMcpServer } from "@supaterm/contracts/agentTools";
import type { ThreadId } from "@supaterm/contracts/baseSchemas";
import type { ProviderInstanceId } from "@supaterm/contracts/providerInstance";
import type { McpProviderSessionTools } from "@supaterm/provider-core/server/mcpSession";
import * as Context from "effect/Context";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Ref from "effect/Ref";

import * as McpClientOAuth from "./McpClientOAuth.ts";
import type { McpThreadInvocationScope } from "./McpInvocationContext.ts";
import { parseCredentialDestination } from "./mcpUpstreamDestination.ts";
import { StdioRoutes, type StdioServer } from "./StdioMcp.ts";
import { agentTools } from "./resolveAgentTools.ts";

export const MCP_GATEWAY_PATH_PREFIX = "/mcp/up/";

export interface McpGatewayUpstream {
  readonly name: ResolvedMcpServer["name"];
  readonly transport: McpHttpTransport;
}

interface ThreadBinding {
  /** The provider session credential the routed URLs were issued with. */
  readonly credentialId: string;
  readonly providerInstanceId: ProviderInstanceId;
  readonly stdio: StdioRoutes;
  /** HTTP servers the gateway may sign in to, as configured, secrets materialized. */
  readonly candidates: ReadonlyMap<string, McpGatewayUpstream>;
  /** The subset the session was pointed at the gateway for. */
  readonly routed: ReadonlySet<string>;
  /** Upstream MCP session ids each routed server issued to this credential. */
  readonly sessions: Map<string, Set<string>>;
  readonly epochs: Map<string, Deferred.Deferred<void>>;
  /** Routed servers Supaterm holds no usable grant for, as the relay last found. */
  readonly signInRequired: Set<string>;
  /** Done once the binding is replaced or revoked; open relays end with it. */
  readonly revoked: Deferred.Deferred<void>;
}

export interface McpGatewayRouteInput {
  readonly enabled: boolean;
  readonly providerInstanceId: ProviderInstanceId;
  readonly threadId: ThreadId;
  readonly credentialId: string;
  /** Supaterm's own MCP endpoint, `…/mcp`, as the session reaches it. */
  readonly endpoint: string;
  readonly authorizationHeader: string;
  readonly tools: McpProviderSessionTools;
}

export interface McpGatewayRoute {
  readonly upstream: McpGatewayUpstream;
  /** Completes when the route stops being authorized: revoked, replaced, or settings changed. */
  readonly ended: Effect.Effect<void>;
  /** False once `ended` has completed. */
  readonly active: Effect.Effect<boolean>;
  readonly ownsSession: (sessionId: string) => boolean;
  readonly claimSession: (sessionId: string) => void;
  /** Records whether the upstream needs Supaterm to sign it in again. */
  readonly setSignInRequired: (required: boolean) => void;
  readonly dropSession: (sessionId: string) => void;
}

export class McpGateway extends Context.Service<
  McpGateway,
  {
    /**
     * Records the thread's upstreams and returns its tools with every server Supaterm holds a sign-in
     * for pointed at the gateway. Off, or for another provider, the tools come back unchanged.
     */
    readonly route: (input: McpGatewayRouteInput) => Effect.Effect<McpProviderSessionTools>;
    /** Command servers join once their adapter knows what environment the agent gives them. */
    readonly stdio: (
      threadId: ThreadId,
      credentialId: string,
    ) => Effect.Effect<StdioRoutes | undefined>;
    /** A server Supaterm itself signs in to for this thread's gateway sessions on this provider. */
    readonly signInTarget: (
      threadId: ThreadId,
      providerInstanceId: ProviderInstanceId,
      name: string,
    ) => Effect.Effect<McpGatewayUpstream | undefined>;
    /** The route a session credential holds to a server; undefined refuses the request. */
    readonly upstream: (
      scope: McpThreadInvocationScope,
      name: string,
    ) => Effect.Effect<McpGatewayRoute | undefined>;
    /** Whether the thread's routed server waits on a Supaterm sign-in. */
    readonly signInRequired: (threadId: ThreadId, name: string) => Effect.Effect<boolean>;
    /** Whether the thread's current route sends this server through the gateway. */
    readonly routes: (threadId: ThreadId, name: string) => Effect.Effect<boolean>;
    readonly forgetThread: (threadId: ThreadId) => Effect.Effect<void>;
    readonly revokeCredential: (credentialId: string) => Effect.Effect<void>;
    /**
     * Ends the HTTP relays and commands `allows` refuses. Undefined means it could not tell: current
     * work stops, and each new request is checked again.
     */
    readonly policyChanged: (
      allows: (
        threadId: ThreadId,
        server: McpGatewayUpstream | StdioServer,
      ) => Effect.Effect<boolean | undefined>,
    ) => Effect.Effect<void>;
    readonly serverChanged: (server: ResolvedMcpServer) => Effect.Effect<void>;
    /** Threads whose current route offers this server, routed through Supaterm or not yet. */
    readonly threadsOffering: (name: string) => Effect.Effect<ReadonlyArray<ThreadId>>;
  }
>()("supaterm/mcp/McpGateway") {}

const asUpstream = (server: ResolvedMcpServer): McpGatewayUpstream | undefined =>
  server.transport.type === "http" && parseCredentialDestination(server.transport.url) !== undefined
    ? { name: server.name, transport: server.transport }
    : undefined;

/**
 * With the gateway on, every server the provider keeps for itself still loses a client secret
 * from settings: Supaterm alone decides where that may be sent, whatever the address or sign-in state.
 */
const withoutConfiguredSecret = (server: ResolvedMcpServer): ResolvedMcpServer => {
  if (server.transport.type !== "http" || server.transport.oauth?.clientSecret === undefined) {
    return server;
  }
  const { clientSecret: _secret, ...publicClient } = server.transport.oauth;
  return { name: server.name, transport: { ...server.transport, oauth: publicClient } };
};

const make = Effect.gen(function* () {
  const oauth = yield* McpClientOAuth.McpClientOAuth;
  const bindings = yield* Ref.make(new Map<ThreadId, ThreadBinding>());

  const revoke = (binding: ThreadBinding) => {
    binding.stdio.closeWhere(() => true);
    return Deferred.succeed(binding.revoked, undefined);
  };

  /** Removes bindings matching `drop` and ends their relays. */
  const removeWhere = (drop: (threadId: ThreadId, binding: ThreadBinding) => boolean) =>
    Ref.modify(bindings, (map) => {
      const removed: Array<ThreadBinding> = [];
      const next = new Map(map);
      for (const [threadId, binding] of map) {
        if (!drop(threadId, binding)) continue;
        next.delete(threadId);
        removed.push(binding);
      }
      return [removed, removed.length === 0 ? map : next] as const;
    }).pipe(
      Effect.flatMap((removed) =>
        Effect.forEach(removed, revoke, {
          discard: true,
        }),
      ),
    );

  const route = Effect.fn("McpGateway.route")(function* (input: McpGatewayRouteInput) {
    if (!input.enabled) {
      yield* removeWhere((threadId) => threadId === input.threadId);
      return input.tools;
    }
    const candidates = new Map<string, McpGatewayUpstream>();
    const routed = new Set<string>();
    const servers: Array<ResolvedMcpServer> = [];
    for (const server of input.tools.servers) {
      const upstream = asUpstream(server);
      if (upstream === undefined) {
        servers.push(withoutConfiguredSecret(server));
        continue;
      }
      candidates.set(server.name, upstream);
      if (!(yield* oauth.holdsToken(server))) {
        servers.push(withoutConfiguredSecret(server));
        continue;
      }
      routed.add(server.name);
      servers.push({
        name: server.name,
        transport: {
          type: "http",
          url: `${input.endpoint}/up/${server.name}`,
          headers: [{ name: "Authorization", value: input.authorizationHeader, sensitive: true }],
        },
      });
    }
    const freshRevoked = yield* Deferred.make<void>();
    const displaced = yield* Ref.modify(bindings, (map) => {
      const previous = map.get(input.threadId);
      const sameSession =
        previous?.credentialId === input.credentialId &&
        previous.providerInstanceId === input.providerInstanceId;
      if (sameSession && sameUpstreams(previous, candidates, routed))
        return [undefined, map] as const;
      const binding: ThreadBinding = {
        credentialId: input.credentialId,
        providerInstanceId: input.providerInstanceId,
        candidates,
        routed,
        stdio: sameSession ? previous.stdio : new StdioRoutes(),
        sessions: new Map(),
        epochs: new Map(),
        signInRequired: new Set(),
        revoked: freshRevoked,
      };
      return [{ previous, sameSession }, new Map(map).set(input.threadId, binding)] as const;
    });
    if (displaced?.previous) {
      // An HTTP sign-in can change mid-query. The CLI still has its original command URLs.
      yield* displaced.sameSession
        ? Deferred.succeed(displaced.previous.revoked, undefined)
        : revoke(displaced.previous);
    }
    return agentTools(servers, input.tools.disabledSkills, input.tools.disabledAgentMcpServers);
  });

  const signInTarget = Effect.fn("McpGateway.signInTarget")(function* (
    threadId: ThreadId,
    providerInstanceId: ProviderInstanceId,
    name: string,
  ) {
    const binding = (yield* Ref.get(bindings)).get(threadId);
    if (binding === undefined || binding.providerInstanceId !== providerInstanceId)
      return undefined;
    return binding.candidates.get(name);
  });

  const upstream = Effect.fn("McpGateway.upstream")(function* (
    scope: McpThreadInvocationScope,
    name: string,
  ) {
    const binding = (yield* Ref.get(bindings)).get(scope.thread.threadId);
    if (binding === undefined) return undefined;
    // A credential the thread has since replaced reaches nothing, even while it still resolves.
    if (binding.credentialId !== scope.thread.providerSessionId) return undefined;
    if (!binding.routed.has(name)) return undefined;
    const target = binding.candidates.get(name);
    if (target === undefined) return undefined;
    let serverEnded = binding.epochs.get(name);
    if (!serverEnded) {
      serverEnded = Deferred.makeUnsafe<void>();
      binding.epochs.set(name, serverEnded);
    }
    const sessions = binding.sessions.get(name) ?? new Set<string>();
    binding.sessions.set(name, sessions);
    return {
      upstream: target,
      ended: Effect.raceAll([Deferred.await(binding.revoked), Deferred.await(serverEnded)]),
      active: Effect.all([Deferred.isDone(binding.revoked), Deferred.isDone(serverEnded)]).pipe(
        Effect.map((done) => !done.some(Boolean)),
      ),
      ownsSession: (sessionId: string) => sessions.has(sessionId),
      claimSession: (sessionId: string) => void sessions.add(sessionId),
      setSignInRequired: (required: boolean) =>
        void (required ? binding.signInRequired.add(name) : binding.signInRequired.delete(name)),
      dropSession: (sessionId: string) => void sessions.delete(sessionId),
    } satisfies McpGatewayRoute;
  });

  const policyChanged = Effect.fn("McpGateway.policyChanged")(function* (
    allows: (
      threadId: ThreadId,
      server: McpGatewayUpstream | StdioServer,
    ) => Effect.Effect<boolean | undefined>,
  ) {
    for (const [threadId, binding] of yield* Ref.get(bindings)) {
      for (const [name, ended] of binding.epochs.entries().toArray()) {
        const server = binding.candidates.get(name);
        if (server && (yield* allows(threadId, server))) continue;
        if (binding.epochs.get(name) !== ended) continue;
        binding.epochs.delete(name);
        binding.sessions.delete(name);
        yield* Deferred.succeed(ended, undefined);
      }
      for (const command of binding.stdio.values().toArray()) {
        const allowed = yield* allows(threadId, command);
        if (allowed) continue;
        // Claude restarts without a route it lost. Other agents keep theirs, so only the process
        // stops: requests are refused until the server is switched on again.
        if (allowed === false && !command.shared) {
          binding.stdio.closeWhere((route) => route === command);
        } else yield* command.reset;
      }
    }
  });

  return McpGateway.of({
    route,
    stdio: Effect.fn("McpGateway.stdio")(function* (threadId, credentialId) {
      const binding = (yield* Ref.get(bindings)).get(threadId);
      return binding?.credentialId === credentialId ? binding.stdio : undefined;
    }),
    signInTarget,
    upstream,
    signInRequired: Effect.fn("McpGateway.signInRequired")(function* (
      threadId: ThreadId,
      name: string,
    ) {
      const binding = (yield* Ref.get(bindings)).get(threadId);
      return binding?.routed.has(name) === true && binding.signInRequired.has(name);
    }),
    routes: Effect.fn("McpGateway.routes")(function* (threadId: ThreadId, name: string) {
      return (yield* Ref.get(bindings)).get(threadId)?.routed.has(name) === true;
    }),
    forgetThread: Effect.fn("McpGateway.forgetThread")(function* (threadId: ThreadId) {
      yield* removeWhere((candidate) => candidate === threadId);
    }),
    revokeCredential: Effect.fn("McpGateway.revokeCredential")(function* (credentialId: string) {
      yield* removeWhere((_, binding) => binding.credentialId === credentialId);
    }),
    policyChanged,
    serverChanged: Effect.fn("McpGateway.serverChanged")((server: ResolvedMcpServer) => {
      const identity = McpClientOAuth.grantIdentity(server);
      return policyChanged((_, target) =>
        Effect.succeed(
          target.transport.type === "stdio" || McpClientOAuth.grantIdentity(target) !== identity,
        ),
      );
    }),
    threadsOffering: Effect.fn("McpGateway.threadsOffering")(function* (name: string) {
      return (yield* Ref.get(bindings))
        .entries()
        .filter(([, binding]) => binding.candidates.has(name))
        .map(([threadId]) => threadId)
        .toArray();
    }),
  });
});

function sameUpstreams(
  binding: ThreadBinding,
  candidates: ReadonlyMap<string, McpGatewayUpstream>,
  routed: ReadonlySet<string>,
) {
  if (binding.routed.size !== routed.size || binding.candidates.size !== candidates.size) {
    return false;
  }
  for (const name of routed) if (!binding.routed.has(name)) return false;
  for (const [name, upstream] of candidates) {
    const known = binding.candidates.get(name);
    if (known === undefined || JSON.stringify(known) !== JSON.stringify(upstream)) return false;
  }
  return true;
}

export const layer = Layer.effect(McpGateway, make);
