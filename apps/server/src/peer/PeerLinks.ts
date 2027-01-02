import {
  AuthMcpClientAccess,
  AuthMcpRegistrationError,
  AuthMcpTokenError,
  MCP_PEER_LINK_SOFTWARE_ID,
} from "@supaterm/contracts/auth";
import { EnvironmentId } from "@supaterm/contracts/baseSchemas";
import type { ExecutionEnvironmentCapabilities } from "@supaterm/contracts/environment";
import { EnvironmentHttpApi } from "@supaterm/contracts/environmentHttp";
import { managedCapabilityDenial } from "@supaterm/contracts/managedPolicy";
import {
  type PeerLink,
  type PeerLinkAutomaticMovesInput,
  type PeerLinkCreateInput,
  type PeerLinkName,
  type PeerLinkSummary,
  PeerLinkError,
} from "@supaterm/contracts/peerLink";
import { IrohRelayUrls } from "@supaterm/contracts/relay";
import * as NodeSqliteClient from "@supaterm/shared/nodeSqliteClient";
import * as Cause from "effect/Cause";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as Digest from "effect/crypto/Digest";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as DateTime from "effect/DateTime";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Base64Url from "effect/encoding/Base64Url";
import * as Hex from "effect/encoding/Hex";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Predicate from "effect/Predicate";
import * as PubSub from "effect/PubSub";
import * as RcMap from "effect/RcMap";
import * as Semaphore from "effect/Semaphore";
import * as Redacted from "effect/Redacted";
import * as Result from "effect/Result";
import * as Schedule from "effect/Schedule";
import * as Schema from "effect/Schema";
import type * as Scope from "effect/Scope";
import * as SqlClient from "effect/sql/SqlClient";
import * as Stream from "effect/Stream";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientError from "effect/http/HttpClientError";
import * as HttpApi from "effect/http-api/HttpApi";
import * as HttpApiClient from "effect/http-api/HttpApiClient";
import { isLocalLoopbackHost, isTailnetHost } from "@supaterm/shared/hostClassification";
import { isRelayAddress, relayAddressOf } from "@supaterm/shared/relay/protocol";
import * as HostProcess from "@supaterm/shared/HostProcess";

import * as ServerSecretStore from "../auth/ServerSecretStore.ts";
import * as ServerEnvironment from "../environment/ServerEnvironment.ts";
import * as ManagedLimits from "../policy/managedLimits.ts";
import * as ManagedPolicy from "../policy/ManagedPolicy.ts";
import * as RelayCompanion from "../relay/RelayCompanion.ts";
import { FleetPeers } from "./FleetPeers.ts";
import * as PeerNameLookup from "./PeerNameLookup.ts";

const PeerHttpApi = HttpApi.make(EnvironmentHttpApi.identifier)
  .add(EnvironmentHttpApi.groups.metadata)
  .add(EnvironmentHttpApi.groups.mcpOAuth)
  .annotateMerge(EnvironmentHttpApi.annotations);

/** The redirect registered for a link. Nothing ever listens there: the code comes back in the response. */
const LINK_REDIRECT_URI = "http://127.0.0.1/supaterm-peer-link";
/**
 * How long a peer's descriptor or MCP handshake may take before a route counts
 * as unreachable. A tailnet or relayed route to a machine that is waking up takes longer.
 */
export const probeTimeout = (origin: string) =>
  isLocalLoopbackHost(new URL(origin).hostname) ? Duration.seconds(3) : Duration.seconds(10);
/** How long a listing waits on a link's addresses; a real call still gives a waking peer `probeTimeout`. */
const LIST_PROBE_TIMEOUT = Duration.seconds(3);
/**
 * One failing peer holds up the whole listing, so this is shorter than a real call's retry delay.
 * It must still outlast a network drop of up to 0.4 s, or a live peer lists as unreachable.
 */
const LIST_PROBE_RETRY_DELAY = Duration.millis(500);

/** Node's TLS verification code in a failed request's cause chain, if any. */
const certificateErrorCode = (error: unknown) => {
  let current = error;
  for (let depth = 0; depth < 6 && Predicate.isObject(current); depth++) {
    if (
      Predicate.hasProperty(current, "code") &&
      typeof current.code === "string" &&
      /CERT|SELF_SIGNED|UNABLE_TO_(GET|VERIFY)|INVALID_(CA|PURPOSE)|PATH_LENGTH_EXCEEDED|HOSTNAME_MISMATCH/.test(
        current.code,
      )
    )
      return current.code;
    current = Predicate.hasProperty(current, "cause") ? current.cause : undefined;
  }
  return undefined;
};

/** One making of a link. Linking again makes another, with its own session on the peer. */
export type PeerLinkGeneration = Pick<PeerLink, "environmentId" | "linkedAt">;

/** A usable link: where to reach the peer and the token to send there. */
export interface ResolvedPeerLink {
  readonly link: PeerLink;
  /** The first address that answered as this peer. */
  readonly address: string;
  /** Where requests to that address go: itself, or this server's tunnel to a relay address. */
  readonly url: string;
  readonly token: string;
  /** What the peer said it can do when it answered. */
  readonly capabilities: ExecutionEnvironmentCapabilities;
}

/** What a link's session is called in the peer's Connections, before this environment's label. */
export const LINK_CLIENT_NAME_PREFIX = "Supaterm · ";

/** One owner holds every link's relay tunnel, so a tunnel outlives the client that asked for the link. */
const RELAY_LEASE_OWNER = "peer-links";
/** Held apart, so a computer leaving the fleet never closes the tunnel of a link made by hand. */
const FLEET_RELAY_LEASE_OWNER = "fleet-peers";

type Tunnels = Pick<RelayCompanion.RelayCompanionSession, "open">;

/**
 * Links from this environment to others. Linking signs this environment in to
 * the peer's `/mcp` as an outside agent with a pairing code from the peer, the
 * same MCP OAuth flow an outside agent uses, without a browser. The peer's
 * session token is kept in the server secret store; the table keeps the rest.
 */
export class PeerLinks extends Context.Service<
  PeerLinks,
  {
    /** Why links are off here, when a managed policy switches them off; links stay unlinkable. */
    readonly disabled?: string | undefined;
    readonly link: (input: PeerLinkCreateInput) => Effect.Effect<PeerLink, PeerLinkError>;
    readonly linkUnlessLinked: (
      input: PeerLinkCreateInput,
    ) => Effect.Effect<{ readonly link: PeerLink; readonly alreadyLinked: boolean }, PeerLinkError>;
    readonly list: Effect.Effect<ReadonlyArray<PeerLinkSummary>, PeerLinkError>;
    /** Emits after a link is made or forgotten through this server, or the fleet's computers change. */
    readonly changes: Stream.Stream<void>;
    /** One link as `list` shows it, asking only that peer. */
    readonly summary: (
      environmentId: EnvironmentId,
    ) => Effect.Effect<Option.Option<PeerLinkSummary>, PeerLinkError>;
    /** The unexpired links' names, from what is stored, without asking any peer. */
    readonly names: Effect.Effect<ReadonlyArray<PeerLinkName>, PeerLinkError>;
    /** The stored link, without asking the peer whether it answers. */
    readonly get: (
      environmentId: EnvironmentId,
    ) => Effect.Effect<Option.Option<PeerLink>, PeerLinkError>;
    readonly setAutomaticMoves: (
      input: PeerLinkAutomaticMovesInput,
    ) => Effect.Effect<void, PeerLinkError>;
    /** Forgets the link here, then asks the peer to end the link's session. */
    readonly unlink: (
      environmentId: EnvironmentId,
    ) => Effect.Effect<{ readonly removed: boolean; readonly endedThere: boolean }, PeerLinkError>;
    /**
     * An address that answers as the linked peer, with its token, ready to call. With `linkedAt`,
     * only the link made then resolves: one made again since has another session there.
     */
    readonly resolve: (
      environmentId: EnvironmentId,
      options?: { readonly linkedAt?: string },
    ) => Effect.Effect<ResolvedPeerLink, PeerLinkError>;
    /**
     * The peer turned `link`'s token away. True when the link is the fleet's: its session is then
     * dropped, and resolving again starts another.
     */
    readonly refused: (link: PeerLink) => Effect.Effect<boolean, PeerLinkError>;
    /**
     * Records the outcome of a call, so listing shows whether the peer answered last time. Only
     * `link` takes it: a call made before the link was made again says nothing about the new one.
     */
    readonly recordOutcome: (
      link: PeerLinkGeneration,
      outcome: { readonly error: string | null },
    ) => Effect.Effect<void>;
    /** Records a later end the peer gives `link`'s session: using a link renews it there. */
    readonly recordExpiry: (
      link: PeerLinkGeneration,
      expiresAt: DateTime.Utc,
    ) => Effect.Effect<void>;
  }
>()("supaterm/peer/PeerLinks") {}

interface PeerLinkRow {
  readonly environment_id: string;
  readonly secret_name: string;
  readonly label: string;
  readonly urls_json: string;
  readonly access: string;
  readonly linked_at: string;
  readonly automatic_thread_moves: number;
  readonly expires_at: string;
  readonly last_reached_at: string | null;
  readonly last_error: string | null;
  readonly iroh_relay_urls_json: string | null;
}

const decodeUrls = Schema.decodeUnknownEffect(Schema.fromJsonString(Schema.Array(Schema.String)));
const encodeUrls = Schema.encodeEffect(Schema.fromJsonString(Schema.Array(Schema.String)));
const StoredRelays = Schema.NullOr(Schema.fromJsonString(IrohRelayUrls));
const decodeRelays = Schema.decodeEffect(StoredRelays);
const encodeRelays = Schema.encodeEffect(StoredRelays);
const decodeAccess = Schema.decodeUnknownEffect(AuthMcpClientAccess);

/** Fails with a fixed storage error that keeps its cause; the log gets the details. */
const failStorage = (cause: unknown) =>
  Effect.logWarning("Peer link storage failed", cause).pipe(
    Effect.andThen(
      Effect.fail(
        new PeerLinkError({
          reason: "storage",
          message:
            "Linked environments could not be read or saved here. The server log has details.",
          cause,
        }),
      ),
    ),
  );

/**
 * The base URL a peer is reached at, normalised to its origin. The pairing code and then the
 * link's token travel to it, so plain http is accepted only where the network already encrypts:
 * this machine, or a Tailscale address. A relay address is reached only through its tunnel.
 */
export const peerOrigin = Effect.fn("PeerLinks.peerOrigin")(function* (url: string) {
  const relay = relayAddressOf(url);
  if (relay !== null) return relay;
  const parsed = URL.parse(url);
  if (parsed === null || (parsed.protocol !== "https:" && parsed.protocol !== "http:")) {
    return yield* new PeerLinkError({
      reason: "unreachable",
      message: "That address is not an http or https address.",
    });
  }
  if (
    parsed.protocol === "http:" &&
    !isLocalLoopbackHost(parsed.hostname) &&
    !isTailnetHost(parsed.hostname)
  ) {
    return yield* new PeerLinkError({
      reason: "unreachable",
      message: `${parsed.origin} is plain http, which would send the link's credentials unencrypted. Use its https address, or its Tailscale address.`,
    });
  }
  return parsed.origin;
});

/** The system error under a failed connection, such as ECONNREFUSED or ENOTFOUND. */
const connectionCode = (cause: unknown) =>
  [cause, Predicate.hasProperty(cause, "cause") ? cause.cause : undefined]
    .map((error) => (Predicate.hasProperty(error, "code") ? error.code : undefined))
    .find(Predicate.isString);

/** What a silent linked peer reads as, wherever it is told. */
export const didNotAnswer = (peer: {
  readonly label: string;
  readonly urls: ReadonlyArray<string>;
}) => `${peer.label} did not answer at ${peer.urls.join(", ")}.`;

/**
 * No address of a linked peer answered as that peer. It names the peer and the addresses tried,
 * so a caller that says more about the failure builds its own sentence from them. Clients
 * receive it as the `PeerLinkError` it is.
 */
export class LinkedPeerSilent extends PeerLinkError.extend<LinkedPeerSilent>("LinkedPeerSilent")({
  label: Schema.String,
  urls: Schema.Array(Schema.String),
}) {
  static at(peer: { readonly label: string; readonly urls: ReadonlyArray<string> }) {
    return new LinkedPeerSilent({
      reason: "unreachable",
      message: didNotAnswer(peer),
      label: peer.label,
      urls: peer.urls,
    });
  }
}
export const isLinkedPeerSilent = Schema.is(LinkedPeerSilent);

/** Work sent under an earlier session with a peer, which the current one does not know. */
export const linkMadeAgain = (label: string) =>
  new PeerLinkError({
    reason: "unknown_link",
    message: `The link to ${label} was made again since this was first sent, so it is not sent under the new link.`,
  });

/** Why `origin` did not answer as Supaterm, short enough for a toast. Never echoes a body. */
const probeFailure = (
  origin: string,
  error: HttpClientError.HttpClientError | Schema.SchemaError | Cause.TimeoutError,
  timeout: Duration.Duration,
) => {
  const unreachable = (message: string) => new PeerLinkError({ reason: "unreachable", message });
  const certificate = certificateErrorCode(error);
  if (certificate !== undefined) {
    return unreachable(`${origin} presented a certificate this machine rejected (${certificate}).`);
  }
  if (Cause.isTimeoutError(error)) {
    return unreachable(`${origin} did not answer within ${Duration.toSeconds(timeout)} seconds.`);
  }
  if (HttpClientError.isHttpClientError(error) && error.reason._tag === "TransportError") {
    const code = connectionCode(error.reason.cause);
    return unreachable(
      code === undefined ? `${origin} did not answer.` : `${origin} did not answer (${code}).`,
    );
  }
  return new PeerLinkError({
    reason: "not_a_supaterm_environment",
    message: `${origin} answered, but not as a Supaterm environment this version understands.`,
  });
};

/** Whether a host is this machine's own loopback. Tests serve their peers there, so they narrow it. */
export const LoopbackHost = Context.Reference<(host: string) => boolean>(
  "supaterm/peer/PeerLinks/LoopbackHost",
  { defaultValue: () => isLocalLoopbackHost },
);

/** Whether a peer holds a linked agent to its limits and keeps its work within its link. */
const linkLimitsHold = (peer: { readonly capabilities: ExecutionEnvironmentCapabilities }) =>
  peer.capabilities.mcpModeLimitHeader === true && peer.capabilities.linkFence === true;

const make = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const secrets = yield* ServerSecretStore.ServerSecretStore;
  const random = yield* SecureRandom.SecureRandom;
  const digest = yield* Digest.Digest;
  const httpClient = yield* HttpClient.HttpClient;
  const environment = yield* ServerEnvironment.ServerEnvironment;
  const isOwnLoopback = yield* LoopbackHost;
  const relay = yield* RelayCompanion.RelayCompanion;
  const fleet = yield* FleetPeers;
  const managedPolicy = yield* ManagedPolicy.ManagedPolicy;
  // Existing links through the relay stay stored; they are unreachable while the policy holds.
  const relayRefused = ManagedLimits.allowsRelay(managedPolicy)
    ? undefined
    : new PeerLinkError({
        reason: "unreachable",
        message: ManagedLimits.refuseRelay(
          managedPolicy,
          "so this environment cannot reach linked environments through it",
        ).message,
      });

  const disabled = managedCapabilityDenial(managedPolicy.summary, "linkedEnvironments");

  /** A fresh name for one link's token; the row records it. */
  const newSecretName = random.randomBytes(16).pipe(
    Effect.map((bytes) => `peer-link-${Hex.encode(bytes)}`),
    Effect.orDie,
  );

  // Only the origin `peerOrigin` checked may receive a pairing code or token:
  // a redirect could forward them anywhere, including plain http.
  // Their connections look names up through the peer gate, so names the resolver does not
  // answer cannot hold up other outbound requests.
  const clock = yield* Clock.clockWith(Effect.succeed);
  const peerNameResolver =
    (yield* PeerNameLookup.Resolver) ??
    (yield* Effect.acquireRelease(
      Effect.all({
        executable: HostProcess.ExecutablePath,
        isExecutable: HostProcess.IsExecutable,
        environment: HostProcess.Environment,
        platform: HostProcess.Platform,
      }).pipe(Effect.map(PeerNameLookup.makeWorkerResolver)),
      (resolver) => Effect.sync(resolver.close),
    ));
  const peerNames = PeerNameLookup.make(peerNameResolver, () => clock.currentTimeMillisUnsafe());
  const peerFetch = yield* Effect.acquireRelease(
    Effect.sync(() => PeerNameLookup.makeFetch(peerNames.lookup)),
    (made) => Effect.promise(() => made.close()),
  );
  const peerHttpClient = HttpClient.transform(httpClient, (response) =>
    response.pipe(
      Effect.provideService(FetchHttpClient.RequestInit, { redirect: "manual" }),
      Effect.provideService(FetchHttpClient.Fetch, peerFetch.fetch),
    ),
  );

  const clientFor = (origin: string) =>
    HttpApiClient.make(PeerHttpApi, { baseUrl: origin }).pipe(
      Effect.provideService(HttpClient.HttpClient, peerHttpClient),
    );

  const linkTunnels: Tunnels = {
    open: (address, options) => relay.open(address, RELAY_LEASE_OWNER, options),
  };
  const fleetRelays = new Set<string>();
  const fleetTunnels: Tunnels = {
    open: (address, options) =>
      Effect.suspend(() => {
        fleetRelays.add(address);
        return relay.open(address, FLEET_RELAY_LEASE_OWNER, options);
      }),
  };

  /** Where requests to `address` go: itself, or this server's tunnel to a relay address. */
  const reach = (
    address: string,
    irohRelayUrls: IrohRelayUrls | undefined,
    tunnels = linkTunnels,
  ) => {
    if (!isRelayAddress(address)) return Effect.succeed(address);
    if (relayRefused !== undefined) return Effect.fail(relayRefused);
    return tunnels.open(address, irohRelayUrls && { iroh: { relayUrls: irohRelayUrls } }).pipe(
      Effect.mapError(
        (cause) =>
          new PeerLinkError({
            reason: "unreachable",
            message: `${address} did not answer through the relay.`,
            cause,
          }),
      ),
    );
  };

  /** The environment answering at `address`, or why nothing there answers as Supaterm. */
  const probe = (
    address: string,
    irohRelayUrls: IrohRelayUrls | undefined,
    retryDelay = Duration.seconds(1),
    tunnels = linkTunnels,
  ) => {
    const timeout = probeTimeout(address);
    return reach(address, irohRelayUrls, tunnels).pipe(
      Effect.flatMap(clientFor),
      Effect.flatMap((client) => client.metadata.descriptor()),
      // A brief network drop must not list a live peer as down; the timeout still bounds both tries.
      Effect.retry({
        times: 1,
        schedule: Schedule.spaced(retryDelay),
        while: (error) => certificateErrorCode(error) === undefined,
      }),
      Effect.timeout(timeout),
      // No cause: a decode error can carry the response body to the client.
      Effect.mapError((error) =>
        error._tag === "PeerLinkError" ? error : probeFailure(address, error, timeout),
      ),
    );
  };

  /** Whether `url` answers as `environmentId`, counting any failure as no. */
  const answersAs = Effect.fn("PeerLinks.answersAs")(function* (
    url: string,
    environmentId: EnvironmentId,
    irohRelayUrls: IrohRelayUrls | undefined,
    retryDelay?: Duration.Duration,
    tunnels?: Tunnels,
  ) {
    const found = yield* probe(url, irohRelayUrls, retryDelay, tunnels).pipe(Effect.option);
    return Option.filter(found, (peer) => peer.environmentId === environmentId);
  });

  const toLink = Effect.fn("PeerLinks.toLink")(function* (row: PeerLinkRow) {
    const irohRelayUrls = yield* decodeRelays(row.iroh_relay_urls_json);
    return {
      environmentId: EnvironmentId.make(row.environment_id),
      label: row.label,
      urls: yield* decodeUrls(row.urls_json),
      access: yield* decodeAccess(row.access),
      linkedAt: DateTime.makeUnsafe(row.linked_at),
      automaticThreadMoves: row.automatic_thread_moves === 1,
      expiresAt: DateTime.makeUnsafe(row.expires_at),
      lastReachedAt: row.last_reached_at === null ? null : DateTime.makeUnsafe(row.last_reached_at),
      lastError: row.last_error,
      ...(irohRelayUrls === null ? {} : { irohRelayUrls }),
    } satisfies PeerLink;
  }, Effect.catch(failStorage));

  const readRows = sql<PeerLinkRow>`
    SELECT * FROM peer_environment_links ORDER BY label, environment_id
  `.pipe(NodeSqliteClient.readOnly, Effect.catch(failStorage));

  const readRow = (environmentId: EnvironmentId) =>
    sql<PeerLinkRow>`
      SELECT * FROM peer_environment_links WHERE environment_id = ${environmentId}
    `.pipe(
      NodeSqliteClient.readOnly,
      Effect.catch(failStorage),
      Effect.map((rows) => Option.fromNullishOr(rows[0])),
    );

  /** Closes tunnels to relay addresses no stored link uses. */
  const releaseUnlinked = Effect.fn("PeerLinks.releaseUnlinked")(
    function* (addresses: ReadonlyArray<string>) {
      const relayAddresses = addresses.filter(isRelayAddress);
      if (relayAddresses.length === 0) return;
      const linked = new Set(
        (yield* Effect.forEach(yield* readRows, (row) => decodeUrls(row.urls_json))).flat(),
      );
      yield* Effect.forEach(
        relayAddresses.filter((address) => !linked.has(address)),
        (address) => relay.close(address, RELAY_LEASE_OWNER),
        { discard: true },
      );
    },
    Effect.ignore({ log: true }),
  );

  /** Signs in to the peer's `/mcp` with a pairing code: register, decide, exchange. */
  const signIn = Effect.fn("PeerLinks.signIn")(
    function* (origin: string, input: PeerLinkCreateInput, clientName: string) {
      const client = yield* clientFor(origin);
      // Only the peer's own refusals are rejections. A dropped connection or
      // an answer this version cannot read is classified below.
      const registered = yield* client.mcpOAuth
        .register({
          payload: {
            client_name: clientName,
            redirect_uris: [LINK_REDIRECT_URI],
            software_id: MCP_PEER_LINK_SOFTWARE_ID,
          },
        })
        .pipe(
          // A plain Schema.Error has no tag to catch by.
          Effect.catchIf(Schema.is(AuthMcpRegistrationError), (error) =>
            Effect.fail(
              new PeerLinkError({
                reason: "pairing_rejected",
                message: `The peer refused to register this environment: ${error.message}`,
              }),
            ),
          ),
        );
      const verifier = Base64Url.encode(yield* random.randomBytes(32));
      const challenge = Base64Url.encode(
        yield* digest.digest(Digest.sha256, new TextEncoder().encode(verifier)).pipe(Effect.orDie),
      );
      const state = Base64Url.encode(yield* random.randomBytes(16));
      const resource = `${origin}/mcp`;
      const decided = yield* client.mcpOAuth
        .decision({
          payload: {
            authorization: {
              response_type: "code",
              client_id: registered.client_id,
              redirect_uri: LINK_REDIRECT_URI,
              code_challenge: challenge,
              code_challenge_method: "S256",
              state: Redacted.make(state),
              resource,
            },
            decision: { _tag: "pairing-code", access: input.access, code: input.pairingCode },
          },
        })
        .pipe(
          Effect.catchTags({
            AuthMcpApprovalError: (error) =>
              Effect.fail(
                new PeerLinkError({ reason: "pairing_rejected", message: error.message }),
              ),
          }),
        );
      const redirect = URL.parse(decided.redirectTo);
      if (redirect === null) {
        return yield* new PeerLinkError({
          reason: "incompatible",
          message: `${origin} answered the sign-in with an address this version cannot read. Update both environments.`,
        });
      }
      const code = redirect.searchParams.get("code");
      if (code === null || redirect.searchParams.get("state") !== state) {
        return yield* new PeerLinkError({
          reason: "pairing_rejected",
          message:
            redirect.searchParams.get("error_description") ??
            "The peer did not approve the link. Check the pairing code and try again.",
        });
      }
      return yield* client.mcpOAuth
        .token({
          payload: {
            grant_type: "authorization_code",
            code: Redacted.make(code),
            redirect_uri: LINK_REDIRECT_URI,
            client_id: registered.client_id,
            code_verifier: Redacted.make(verifier),
            resource,
          },
        })
        .pipe(
          Effect.catchIf(Schema.is(AuthMcpTokenError), (error) =>
            Effect.fail(
              new PeerLinkError({
                reason: "pairing_rejected",
                message: `The peer refused the sign-in: ${error.message}`,
              }),
            ),
          ),
        );
    },
    (effect, origin, input) =>
      effect.pipe(
        // Endpoint errors are mapped above; what is left is the transport or an
        // answer this version cannot decode.
        Effect.catchTags({
          SchemaError: (cause) =>
            Effect.fail(
              new PeerLinkError({
                reason: "incompatible",
                message: `${origin} answered in a shape this version does not understand. Update both environments.`,
                cause,
              }),
            ),
          HttpClientError: (cause) =>
            Effect.fail(
              new PeerLinkError({
                reason: "unreachable",
                message: `${origin} stopped answering while linking.`,
                cause,
              }),
            ),
        }),
        // A refusal can quote what the peer was sent, and its words go on to the card and the
        // agent, so the pairing code is taken out of them here.
        Effect.mapError((error) =>
          input.pairingCode.length > 0 && error.message.includes(input.pairingCode)
            ? new PeerLinkError({
                reason: error.reason,
                message: error.message.replaceAll(input.pairingCode, "(the pairing code)"),
              })
            : error,
        ),
      ),
  );

  /**
   * The addresses that answer as `environmentId`, in the order given, with
   * what the first one answered. Addresses this environment would not send
   * credentials to are skipped; when none answers as it, the failure says why
   * for each.
   */
  const answeringAs = Effect.fn("PeerLinks.answeringAs")(function* (
    urls: ReadonlyArray<string>,
    environmentId: EnvironmentId,
    name: string,
    irohRelayUrls: IrohRelayUrls | undefined,
  ) {
    const checked = yield* Effect.forEach(
      urls,
      (url) =>
        Effect.gen(function* () {
          const origin = yield* peerOrigin(url);
          // Loopback is this machine, where anything may answer as the one picked.
          if (!isRelayAddress(origin) && isOwnLoopback(new URL(origin).hostname)) {
            return yield* new PeerLinkError({
              reason: "unreachable",
              message: `${origin} is this machine, not ${name}.`,
            });
          }
          const descriptor = yield* probe(origin, irohRelayUrls);
          if (descriptor.environmentId !== environmentId) {
            return yield* new PeerLinkError({
              reason: "unreachable",
              message: `${origin} answered as another environment, ${descriptor.label}.`,
              answeredAs: descriptor.label,
            });
          }
          return { origin, descriptor };
        }).pipe(Effect.result),
      { concurrency: "unbounded" },
    );
    const matching = checked.flatMap((result) =>
      Result.isSuccess(result) ? [result.success] : [],
    );
    const first = matching[0];
    if (first === undefined) {
      const failures = checked.flatMap((result) =>
        Result.isFailure(result) ? [result.failure] : [],
      );
      const answeredAs = failures.find((failure) => failure.answeredAs !== undefined)?.answeredAs;
      return yield* new PeerLinkError({
        reason: "unreachable",
        message: `This environment could not reach ${name}: ${failures.map((failure) => failure.message).join(" ")}`,
        ...(answeredAs === undefined ? {} : { answeredAs }),
      });
    }
    // Each address is kept once, even when two spellings share an origin.
    const origins = [...new Set(matching.map((found) => found.origin))];
    return { primary: first.origin, peer: first.descriptor, origins };
  });

  /** The peer at `url`, with every address checked for credentials first. */
  const answeringAt = Effect.fn("PeerLinks.answeringAt")(function* (
    urls: ReadonlyArray<string>,
    irohRelayUrls: IrohRelayUrls | undefined,
  ) {
    const origins = yield* Effect.forEach(urls, peerOrigin);
    const primary = origins[0]!;
    return { primary, peer: yield* probe(primary, irohRelayUrls), origins };
  });

  const changes = yield* PubSub.sliding<void>(1);
  const linkGates = yield* RcMap.make({ lookup: (_id: EnvironmentId) => Semaphore.make(1) });
  const saveLink = Effect.fn("PeerLinks.saveLink")(function* (
    input: PeerLinkCreateInput,
    { primary, peer, origins }: Effect.Success<ReturnType<typeof answeringAt>>,
    keepLinked: boolean,
  ) {
    const row = yield* readRow(peer.environmentId);
    const stored = Option.isSome(row) ? yield* toLink(row.value) : undefined;
    const current =
      stored !== undefined && DateTime.isGreaterThan(stored.expiresAt, yield* DateTime.now)
        ? stored
        : undefined;
    if (keepLinked && current !== undefined) return { link: current, alreadyLinked: true };
    if (
      input.expectedEnvironmentId === undefined &&
      current !== undefined &&
      !current.urls.includes(primary)
    ) {
      return yield* new PeerLinkError({
        reason: "pairing_rejected",
        message: `${primary} answers as ${current.label}, which is already linked at another address. If ${current.label} moved, forget that link first.`,
      });
    }
    const self = yield* environment.getDescriptor;
    if (peer.environmentId === self.environmentId) {
      return yield* new PeerLinkError({
        reason: "self",
        message: "That address is this environment.",
      });
    }
    if (!linkLimitsHold(peer)) {
      return yield* new PeerLinkError({
        reason: "incompatible",
        message: `${peer.label} runs a Supaterm version that cannot keep a linked agent's limits. Update it, then link again.`,
      });
    }
    const issued = yield* signIn(
      yield* reach(primary, input.irohRelayUrls),
      input,
      `${LINK_CLIENT_NAME_PREFIX}${self.label}`,
    );
    const irohRelayUrls = origins.some(isRelayAddress) ? input.irohRelayUrls : undefined;
    const now = yield* DateTime.now;
    const linked: PeerLink = {
      environmentId: peer.environmentId,
      label: peer.label,
      urls: origins,
      access: input.access,
      linkedAt: now,
      automaticThreadMoves: false,
      expiresAt: DateTime.add(now, { seconds: issued.expires_in }),
      lastReachedAt: now,
      lastError: null,
      ...(irohRelayUrls === undefined ? {} : { irohRelayUrls }),
    };
    // The token goes under a name of its own before the row points at it,
    // so the row and its token are replaced together.
    const secretName = yield* newSecretName;
    yield* secrets
      .set(secretName, new TextEncoder().encode(issued.access_token))
      .pipe(Effect.catch(failStorage));
    // A token no row names could never be removed.
    const previous = yield* Effect.gen(function* () {
      const urlsJson = yield* encodeUrls(origins).pipe(Effect.catch(failStorage));
      const relaysJson = yield* encodeRelays(irohRelayUrls ?? null).pipe(Effect.catch(failStorage));
      const previous = yield* readRow(peer.environmentId);
      yield* sql`
        INSERT INTO peer_environment_links (
          environment_id, secret_name, label, urls_json, access, linked_at, expires_at,
          last_reached_at, last_error, iroh_relay_urls_json
        ) VALUES (
          ${linked.environmentId}, ${secretName}, ${linked.label}, ${urlsJson}, ${linked.access},
          ${DateTime.formatIso(linked.linkedAt)}, ${DateTime.formatIso(linked.expiresAt)},
          ${DateTime.formatIso(now)}, NULL, ${relaysJson}
        )
        ON CONFLICT (environment_id) DO UPDATE SET
          secret_name = excluded.secret_name,
          iroh_relay_urls_json = excluded.iroh_relay_urls_json,
          label = excluded.label,
          urls_json = excluded.urls_json,
          access = excluded.access,
          linked_at = excluded.linked_at,
          automatic_thread_moves = 0,
          expires_at = excluded.expires_at,
          last_reached_at = excluded.last_reached_at,
          last_error = NULL
      `.pipe(Effect.catch(failStorage));
      yield* PubSub.publish(changes, undefined);
      return previous;
    }).pipe(Effect.onError(() => secrets.remove(secretName).pipe(Effect.ignore)));
    if (Option.isSome(previous) && previous.value.secret_name !== secretName) {
      const token = yield* secrets
        .get(previous.value.secret_name)
        .pipe(Effect.orElseSucceed(() => Option.none()));
      yield* secrets.remove(previous.value.secret_name).pipe(Effect.ignore);
      if (Option.isSome(token)) {
        yield* revokeAtPeer(
          peer.environmentId,
          previous.value.urls_json,
          previous.value.iroh_relay_urls_json,
          new TextDecoder().decode(token.value),
        );
      }
    }
    // A relay address the link no longer names would keep its tunnel until a restart.
    if (Option.isSome(previous)) {
      yield* decodeUrls(previous.value.urls_json).pipe(
        Effect.flatMap(releaseUnlinked),
        Effect.ignore,
      );
    }
    return { link: linked, alreadyLinked: false };
  });

  const linkAt = Effect.fn("PeerLinks.linkAt")(function* (
    input: PeerLinkCreateInput,
    urls: ReadonlyArray<string>,
    keepLinked: boolean,
  ) {
    // The user picked a machine: link through the addresses that answer as
    // it, so one that now answers as another never receives the pairing code.
    const target =
      input.expectedEnvironmentId === undefined
        ? yield* answeringAt(urls, input.irohRelayUrls)
        : yield* answeringAs(
            urls,
            input.expectedEnvironmentId,
            input.expectedLabel ?? input.expectedEnvironmentId,
            input.irohRelayUrls,
          );
    const gate = yield* RcMap.get(linkGates, target.peer.environmentId);
    return yield* gate.withPermits(1)(saveLink(input, target, keepLinked));
  }, Effect.scoped);

  const linkWith = Effect.fn("PeerLinks.linkWith")(function* (
    input: PeerLinkCreateInput,
    keepLinked: boolean,
  ) {
    if (disabled !== undefined) {
      return yield* new PeerLinkError({ reason: "disabled", message: disabled });
    }
    const urls = [input.url, ...(input.alternateUrls ?? [])];
    if (
      relayRefused !== undefined &&
      (input.irohRelayUrls !== undefined || urls.some(isRelayAddress))
    ) {
      return yield* relayRefused;
    }
    // A tunnel opened for an address that never became a link has no one to close it.
    return yield* linkAt(input, urls, keepLinked).pipe(
      Effect.ensuring(releaseUnlinked(urls.flatMap((url) => relayAddressOf(url) ?? []))),
    );
  });

  /** A peer's label follows its machine name, so the link takes the one its own address answers with. */
  const withLabel = (link: PeerLink, label: string) =>
    label === link.label || link.fleet === true
      ? Effect.succeed({ ...link, label })
      : sql`
          UPDATE peer_environment_links SET label = ${label}
          WHERE environment_id = ${link.environmentId}
        `.pipe(Effect.ignoreCause({ log: true }), Effect.as({ ...link, label }));

  const statusOf = Effect.fn("PeerLinks.statusOf")(function* (
    link: PeerLink,
    now: DateTime.Utc,
  ): Effect.fn.Return<PeerLinkSummary, never, Scope.Scope> {
    if (disabled !== undefined) {
      const status = expired(link, now) ? "expired" : "unreachable";
      return { ...link, status, lastError: disabled };
    }
    if (expired(link, now)) return { ...link, status: "expired" };
    // A race over no addresses never settles.
    if (link.urls.length === 0) return { ...link, status: "unreachable" };
    // Looking at the fleet keeps no tunnel open to a computer nothing here works on.
    const tunnels = link.fleet === true ? yield* relay.session : linkTunnels;
    const answered = yield* Effect.raceAll(
      link.urls.map((url) =>
        answersAs(
          url,
          link.environmentId,
          link.irohRelayUrls,
          LIST_PROBE_RETRY_DELAY,
          tunnels,
        ).pipe(Effect.flatMap(Effect.fromOption)),
      ),
    ).pipe(Effect.timeoutOption(LIST_PROBE_TIMEOUT), Effect.orElseSucceed(Option.none));
    if (Option.isNone(answered)) return { ...link, status: "unreachable" };
    return { ...(yield* withLabel(link, answered.value.label)), status: "reachable" };
  }, Effect.scoped);

  const expired = (link: PeerLink, now: DateTime.Utc) =>
    DateTime.isLessThanOrEqualTo(link.expiresAt, now);

  /** Every peer once. An unexpired link made by hand stands before the fleet, with its own access. */
  const allLinks = Effect.gen(function* () {
    const made = yield* Effect.forEach(yield* readRows, toLink);
    const shared = yield* fleet.links;
    const now = yield* DateTime.now;
    const sharedIds = new Set(shared.map((link) => link.environmentId));
    const kept = made.filter((link) => !expired(link, now) || !sharedIds.has(link.environmentId));
    const keptIds = new Set(kept.map((link) => link.environmentId));
    const links: ReadonlyArray<PeerLink> = [
      ...kept,
      ...shared.filter((link) => !keptIds.has(link.environmentId)),
    ];
    return links;
  });
  const fleetLink = (environmentId: EnvironmentId) =>
    fleet.links.pipe(
      Effect.map((shared) => shared.find((link) => link.environmentId === environmentId)),
    );

  const list: PeerLinks["Service"]["list"] = Effect.gen(function* () {
    const links = yield* allLinks;
    const now = yield* DateTime.now;
    return yield* Effect.forEach(links, (link) => statusOf(link, now), {
      concurrency: "unbounded",
    });
  });

  const names: PeerLinks["Service"]["names"] = Effect.gen(function* () {
    const links = yield* allLinks;
    const now = yield* DateTime.now;
    return links.flatMap((link) =>
      expired(link, now)
        ? []
        : [
            {
              environmentId: link.environmentId,
              label: link.label,
              ...(link.fleet === true ? { fleet: true as const } : {}),
            },
          ],
    );
  });

  const madeLink = Effect.fnUntraced(function* (environmentId: EnvironmentId) {
    const row = yield* readRow(environmentId);
    return Option.isSome(row) ? yield* toLink(row.value) : undefined;
  });

  const get: PeerLinks["Service"]["get"] = Effect.fn("PeerLinks.get")(function* (environmentId) {
    const made = yield* madeLink(environmentId);
    if (made !== undefined && !expired(made, yield* DateTime.now)) return Option.some(made);
    return Option.fromUndefinedOr((yield* fleetLink(environmentId)) ?? made);
  });

  const summary: PeerLinks["Service"]["summary"] = Effect.fn("PeerLinks.summary")(
    function* (environmentId) {
      const link = yield* get(environmentId);
      if (Option.isNone(link)) return Option.none();
      return Option.some(yield* statusOf(link.value, yield* DateTime.now));
    },
  );

  /** Best effort: a peer that is gone or too old to revoke lets its session expire instead. */
  const revokeAtPeer = Effect.fn("PeerLinks.revokeAtPeer")(
    function* (
      environmentId: EnvironmentId,
      urlsJson: string,
      relaysJson: string | null,
      token: string,
    ) {
      const urls = yield* decodeUrls(urlsJson);
      const irohRelayUrls = (yield* decodeRelays(relaysJson)) ?? undefined;
      // A race over no addresses never settles.
      if (urls.length === 0) return false;
      yield* Effect.raceAll(
        urls.map((url) =>
          // An address can change hands after linking; only the linked peer may see the token.
          answersAs(url, environmentId, irohRelayUrls).pipe(
            Effect.flatMap(Effect.fromOption),
            Effect.andThen(reach(url, irohRelayUrls)),
            Effect.flatMap(clientFor),
            Effect.flatMap((client) =>
              client.mcpOAuth
                .revoke({ payload: { token: Redacted.make(token) } })
                .pipe(Effect.timeout(probeTimeout(url))),
            ),
          ),
        ),
      );
      return true;
    },
    Effect.catchCause((cause) =>
      Effect.logDebug("The unlinked peer did not revoke the link's session", { cause }).pipe(
        Effect.as(false),
      ),
    ),
  );

  const unlink: PeerLinks["Service"]["unlink"] = Effect.fn("PeerLinks.unlink")(
    function* (environmentId) {
      const deleted = yield* sql<{
        secret_name: string;
        urls_json: string;
        iroh_relay_urls_json: string | null;
      }>`
        DELETE FROM peer_environment_links WHERE environment_id = ${environmentId}
        RETURNING secret_name, urls_json, iroh_relay_urls_json
      `.pipe(Effect.catch(failStorage));
      if (deleted.length > 0) yield* PubSub.publish(changes, undefined);
      else {
        const shared = yield* fleetLink(environmentId);
        if (shared !== undefined) {
          return yield* new PeerLinkError({
            reason: "unknown_link",
            message: `${shared.label} is in this environment's fleet, so there is no link to forget. Take it out of the fleet in Settings, or link it by hand with less access.`,
          });
        }
      }
      let endedThere = false;
      for (const row of deleted) {
        // Unreadable only skips the revocation; the secret is still removed below.
        const token = yield* secrets
          .get(row.secret_name)
          .pipe(
            Effect.catch((cause) =>
              Effect.logWarning("Could not read the unlinked peer's token", { cause }).pipe(
                Effect.as(Option.none()),
              ),
            ),
          );
        yield* secrets.remove(row.secret_name).pipe(Effect.catch(failStorage));
        if (Option.isSome(token)) {
          endedThere = yield* revokeAtPeer(
            environmentId,
            row.urls_json,
            row.iroh_relay_urls_json,
            new TextDecoder().decode(token.value),
          );
        }
        yield* decodeUrls(row.urls_json).pipe(Effect.flatMap(releaseUnlinked), Effect.ignore);
      }
      return { removed: deleted.length > 0, endedThere };
    },
  );

  /**
   * The token goes only to an address that still answers as this peer, so one that now answers as
   * another machine never receives it. The addresses race, so a silent one never delays one that
   * answers.
   */
  const answering = Effect.fn("PeerLinks.answering")(function* (link: PeerLink, tunnels: Tunnels) {
    const answered =
      link.urls.length === 0
        ? Option.none()
        : yield* Effect.raceAll(
            link.urls.map((url) =>
              answersAs(url, link.environmentId, link.irohRelayUrls, undefined, tunnels).pipe(
                Effect.flatMap(Effect.fromOption),
                Effect.map((peer) => ({ address: url, peer })),
              ),
            ),
          ).pipe(Effect.option);
    if (Option.isNone(answered)) return yield* LinkedPeerSilent.at(link);
    const { address, peer } = answered.value;
    // A link made before the peer had to fence linked work, or a peer moved
    // back to such a version, would carry work past those limits.
    if (!linkLimitsHold(peer)) {
      return yield* new PeerLinkError({
        reason: "incompatible",
        message: `${link.label} runs a Supaterm version that cannot keep a linked agent's limits. Update it, then link again.`,
      });
    }
    return {
      address,
      label: peer.label,
      url: yield* reach(address, link.irohRelayUrls, tunnels),
      capabilities: peer.capabilities,
    };
  });

  /** Closes the fleet's tunnels to addresses that no active computer has any more. */
  const releaseFleetRelays = Effect.gen(function* () {
    if (fleetRelays.size === 0) return;
    const current = new Set((yield* fleet.links).flatMap((link) => link.urls));
    for (const address of [...fleetRelays].filter((opened) => !current.has(opened))) {
      fleetRelays.delete(address);
      yield* relay.close(address, FLEET_RELAY_LEASE_OWNER);
    }
  }).pipe(Effect.ignore({ log: true }));
  yield* fleet.changes.pipe(
    Stream.runForEach(() =>
      releaseFleetRelays.pipe(Effect.andThen(PubSub.publish(changes, undefined))),
    ),
    Effect.forkScoped({ startImmediately: true }),
  );

  /** As `resolve`, for a computer no link made by hand leads to. */
  const resolveInFleet = Effect.fn("PeerLinks.resolveInFleet")(function* (
    environmentId: EnvironmentId,
    linkedAt: string | undefined,
  ) {
    const link = yield* fleetLink(environmentId);
    if (link?.urls.length === 0) {
      return yield* new PeerLinkError({
        reason: "unreachable",
        message: `${link.label} has no address this environment can use. Turn on Encrypted Relay there, or use its HTTPS or Tailscale address.`,
      });
    }
    const answered = link === undefined ? undefined : yield* answering(link, fleetTunnels);
    // Asked last, so a computer removed while it was being reached is refused.
    const granted = yield* fleet.grant(environmentId, linkedAt);
    if (answered === undefined || Option.isNone(granted)) return Option.none();
    return Option.some({
      ...answered,
      link: yield* withLabel(granted.value.link, answered.label),
      token: granted.value.token,
    });
  }, Effect.ensuring(releaseFleetRelays));

  const resolve: PeerLinks["Service"]["resolve"] = Effect.fn("PeerLinks.resolve")(
    function* (environmentId, options) {
      if (disabled !== undefined) {
        return yield* new PeerLinkError({ reason: "disabled", message: disabled });
      }
      const notLinked = new PeerLinkError({
        reason: "unknown_link",
        message: `This environment is not linked to ${environmentId}. supaterm_environment_links lists the linked ones.`,
      });
      let row = yield* readRow(environmentId);
      const made = Option.isSome(row) ? yield* toLink(row.value) : undefined;
      if (
        made === undefined ||
        (expired(made, yield* DateTime.now) &&
          options?.linkedAt !== DateTime.formatIso(made.linkedAt))
      ) {
        const shared = yield* resolveInFleet(environmentId, options?.linkedAt);
        if (Option.isSome(shared)) return shared.value;
      }
      if (Option.isNone(row) || made === undefined) return yield* notLinked;
      let link = made;
      let stored: Option.Option<Uint8Array> = Option.none();
      for (let attempt = 0; attempt < 2; attempt += 1) {
        if (
          options?.linkedAt !== undefined &&
          DateTime.formatIso(link.linkedAt) !== options.linkedAt
        ) {
          return yield* linkMadeAgain(link.label);
        }
        if (expired(link, yield* DateTime.now)) {
          return yield* new PeerLinkError({
            reason: "expired",
            message: `The link to ${link.label} expired. Link it again with a new pairing code from ${link.label}.`,
          });
        }
        stored = yield* secrets.get(row.value.secret_name).pipe(Effect.catch(failStorage));
        if (Option.isSome(stored)) break;
        const latest = yield* readRow(environmentId);
        // An unlink between the two reads removes the row before its secret.
        if (Option.isNone(latest)) return yield* notLinked;
        // A concurrent link renewal rotates the secret_name and removes the previous secret.
        if (latest.value.secret_name !== row.value.secret_name) {
          row = latest;
          link = yield* toLink(row.value);
          continue;
        }
        return yield* new PeerLinkError({
          reason: "unknown_link",
          message: `The link to ${link.label} lost its credential. Link it again.`,
        });
      }
      if (Option.isNone(stored)) {
        return yield* new PeerLinkError({
          reason: "unknown_link",
          message: `The link to ${link.label} lost its credential. Link it again.`,
        });
      }
      const answered = yield* answering(link, linkTunnels);
      return {
        ...answered,
        link: yield* withLabel(link, answered.label),
        token: new TextDecoder().decode(stored.value),
      };
    },
  );

  const recordOutcome: PeerLinks["Service"]["recordOutcome"] = (link, outcome) =>
    DateTime.now.pipe(
      Effect.flatMap((now) =>
        outcome.error === null
          ? sql`
              UPDATE peer_environment_links
              SET last_reached_at = ${DateTime.formatIso(now)}, last_error = NULL
              WHERE environment_id = ${link.environmentId}
                AND linked_at = ${DateTime.formatIso(link.linkedAt)}
            `
          : sql`
              UPDATE peer_environment_links SET last_error = ${outcome.error}
              WHERE environment_id = ${link.environmentId}
                AND linked_at = ${DateTime.formatIso(link.linkedAt)}
            `,
      ),
      Effect.ignoreCause({ log: true }),
      Effect.andThen(fleet.recordOutcome(link, outcome)),
    );

  const recordExpiry: PeerLinks["Service"]["recordExpiry"] = (link, expiresAt) =>
    sql`
      UPDATE peer_environment_links SET expires_at = ${DateTime.formatIso(expiresAt)}
      WHERE environment_id = ${link.environmentId}
        AND linked_at = ${DateTime.formatIso(link.linkedAt)}
        AND expires_at < ${DateTime.formatIso(expiresAt)}
    `.pipe(Effect.ignoreCause({ log: true }), Effect.andThen(fleet.recordExpiry(link, expiresAt)));

  const refused: PeerLinks["Service"]["refused"] = (link) =>
    link.fleet === true ? fleet.discard(link).pipe(Effect.as(true)) : Effect.succeed(false);

  const setAutomaticMoves: PeerLinks["Service"]["setAutomaticMoves"] = Effect.fn(
    "PeerLinks.setAutomaticMoves",
  )(function* ({ environmentId, linkedAt, enabled }) {
    const now = DateTime.formatIso(yield* DateTime.now);
    const updated = yield* sql`
        UPDATE peer_environment_links SET automatic_thread_moves = ${enabled ? 1 : 0}
        WHERE environment_id = ${environmentId} AND linked_at = ${DateTime.formatIso(linkedAt)}
          AND access = 'full-access' AND expires_at > ${now}
        RETURNING environment_id
      `.pipe(Effect.catch(failStorage));
    if (updated.length === 0) {
      const current = Option.getOrUndefined(yield* get(environmentId));
      if (current?.fleet === true) {
        return yield* new PeerLinkError({
          reason: "unknown_link",
          message: `${current.label} is in this environment's fleet. Threads move there only when someone confirms the move, unless you link it by hand.`,
        });
      }
      return yield* new PeerLinkError({
        reason: "unknown_link",
        message: "This full-access link has changed or expired. Refresh the linked environments.",
      });
    }
    yield* PubSub.publish(changes, undefined);
  });

  return PeerLinks.of({
    setAutomaticMoves,
    disabled,
    link: Effect.fn("PeerLinks.link")((input) =>
      linkWith(input, input.createOnly === true).pipe(Effect.map((result) => result.link)),
    ),
    linkUnlessLinked: Effect.fn("PeerLinks.linkUnlessLinked")((input) => linkWith(input, true)),
    list,
    changes: Stream.fromPubSub(changes),
    summary,
    names,
    get,
    unlink,
    resolve,
    refused,
    recordOutcome,
    recordExpiry,
  });
});

export const layer = Layer.effect(PeerLinks, make);
