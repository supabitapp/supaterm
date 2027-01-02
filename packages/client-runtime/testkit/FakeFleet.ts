import type { EnvironmentId } from "@supaterm/contracts/baseSchemas";
import {
  FleetChallengeRequest,
  type FleetComputerSubject,
  type FleetEnrollmentId,
  FleetEnrollRequest,
  type FleetErrorReason,
  FleetExchangeRequest,
  type FleetExchangeResponse,
  FleetId,
  FleetInvitationRequest,
  type FleetItem,
  type FleetItemId,
  type FleetMemberKind,
  FleetPairingId,
  FleetSessionRequest,
  type FleetSubject,
  FleetSyncRequest,
} from "@supaterm/contracts/fleet";
import { WS_METHODS } from "@supaterm/contracts/rpc";
import { fleetPage } from "@supaterm/shared/fleet/exchange";
import { decideFleet } from "@supaterm/shared/fleet/membership";
import {
  admitFleetItems,
  fleetComputerSubject,
  fleetDigest,
  fleetItemId,
  type FleetProfileFact,
  fleetProofBytes,
  fleetPublicKey,
  signFleetBytes,
  type SignedFleetFact,
  signFleetItem,
  verifyFleetBytes,
} from "@supaterm/shared/fleet/records";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import type { FakeHost, HostHttpHandler } from "./FakeHost.ts";

const json = <S extends Schema.Top & { readonly DecodingServices: never }>(schema: S) =>
  Schema.decodeUnknownSync(Schema.fromJsonString(schema));
const decodeChallenge = json(FleetChallengeRequest);
const decodeInvitation = json(FleetInvitationRequest);
const decodeEnroll = json(FleetEnrollRequest);
const decodeSession = json(FleetSessionRequest);
const decodeSync = json(FleetSyncRequest);
const decodeExchange = Schema.decodeUnknownSync(FleetExchangeRequest);

const refuse = (reason: FleetErrorReason) =>
  Response.json({ _tag: "FleetError", reason, message: reason }, { status: 409 });

/**
 * A computer that keeps signed records and answers the fleet API, behind a `FakeHost`. Signing,
 * admission and membership are the real ones. Only storage and transport are in memory.
 */
export class FakeFleetComputer {
  readonly host: FakeHost;
  readonly secret: Uint8Array;
  subject: FleetComputerSubject;
  fleetId: FleetId | undefined;
  readonly addresses: Array<string>;
  readonly denied = new Set<FleetEnrollmentId>();
  /** Answers each `session` with this, whatever the records say. */
  refuseSessions: FleetErrorReason | undefined;
  /** Spends an invitation and then loses the answer. */
  loseNextEnrollAnswer = false;
  /** The most items one page holds. */
  pageSize = 128;
  exchanges = 0;
  subscriptions = 0;
  activeSubscriptions = 0;
  private facts = new Map<FleetItemId, SignedFleetFact>();
  private profiles = new Map<FleetEnrollmentId, FleetProfileFact>();
  private log: Array<{ readonly id: FleetItemId; readonly item: FleetItem }> = [];
  private sequence = 0;
  private sequences = new Map<FleetItemId, number>();
  private readonly invitations = new Map<
    string,
    { readonly kind: FleetMemberKind; redeemedBy?: FleetEnrollmentId }
  >();
  private readonly tokens = new Set<string>();
  private readonly watchers = new Set<() => void>();
  private challenges = 0;
  private revision = 0;

  constructor(host: FakeHost, seed: number, addresses: ReadonlyArray<string>) {
    this.host = host;
    this.secret = new Uint8Array(32).fill(seed);
    this.addresses = [...addresses];
    this.subject = this.newSubject("first");
    host.setAcceptedBearerTokens([]);
    this.serve();
  }

  get environmentId(): EnvironmentId {
    return this.host.environmentId;
  }

  newSubject(intent: string) {
    return fleetComputerSubject({
      publicKey: fleetPublicKey(this.secret),
      pairingId: FleetPairingId.make(`pairing-${intent}`.padEnd(16, "-")),
      environmentId: this.host.environmentId,
    });
  }

  get members() {
    return decideFleet(this.fleetId!, this.facts.values());
  }

  get digest() {
    return fleetDigest(this.log.map(({ id }) => id));
  }

  get items(): ReadonlyArray<FleetItem> {
    return this.log.map(({ item }) => item);
  }

  statusOf(subject: Pick<FleetSubject, "enrollmentId">) {
    return this.members.get(subject.enrollmentId)?.status;
  }

  /** Founds a fleet with this computer in it. */
  create() {
    const creation = signFleetItem(this.secret, {
      version: 1,
      type: "creation",
      subject: this.subject,
      issuedAt: 1,
    });
    this.fleetId = FleetId.make(fleetItemId(creation));
    this.apply([creation]);
    this.announce();
    return this;
  }

  /** Lets another computer in, as if it had redeemed an invitation made here. */
  admit(other: FakeFleetComputer, intent = "first") {
    other.subject = other.newSubject(intent);
    other.fleetId = this.fleetId;
    this.approve(other.subject);
    other.apply(this.items);
    other.announce();
    this.apply(other.items);
    return this;
  }

  approve(subject: FleetSubject) {
    this.apply([
      signFleetItem(this.secret, {
        version: 1,
        type: "approval",
        fleetId: this.fleetId!,
        subject,
        issuer: this.subject.enrollmentId,
        support: this.support,
        issuedAt: 2 + this.log.length,
      }),
    ]);
  }

  /**
   * Signs a removal. Of itself, it is a departure, which nothing undoes. The approvals the other
   * had made stand, unless `unseen` says this computer knew of none.
   */
  remove(subject: Pick<FleetSubject, "enrollmentId">, options?: { readonly unseen: boolean }) {
    const known = [...this.facts.values()].flatMap(({ id, body }) =>
      options?.unseen !== true && body.type === "approval" && body.issuer === subject.enrollmentId
        ? [id]
        : [],
    );
    this.apply([
      signFleetItem(this.secret, {
        version: 1,
        type: "removal",
        fleetId: this.fleetId!,
        enrollmentId: subject.enrollmentId,
        issuer: this.subject.enrollmentId,
        support: this.support,
        known,
        issuedAt: 3,
      }),
    ]);
  }

  /** Signs a newer profile with the current addresses. */
  announce(label = this.host.descriptor.label) {
    this.revision += 1;
    this.apply([
      signFleetItem(this.secret, {
        version: 1,
        type: "profile",
        fleetId: this.fleetId!,
        enrollmentId: this.subject.enrollmentId,
        revision: this.revision,
        label,
        os: "linux",
        addresses: this.addresses,
      }),
    ]);
  }

  apply(items: ReadonlyArray<FleetItem>) {
    const before = this.digest;
    const { records, profiles } = admitFleetItems(this.fleetId!, this.facts, items);
    for (const fact of records) {
      this.facts.set(fact.id, fact);
      this.keep(fact.id, fact.item);
    }
    for (const fact of profiles) {
      const current = this.profiles.get(fact.body.enrollmentId);
      if (current !== undefined && current.body.revision >= fact.body.revision) continue;
      if (current !== undefined) this.log = this.log.filter(({ id }) => id !== current.id);
      this.profiles.set(fact.body.enrollmentId, fact);
      this.keep(fact.id, fact.item);
    }
    if (this.digest !== before) for (const notify of this.watchers) notify();
  }

  invite(kind: FleetMemberKind, credential: string) {
    this.invitations.set(credential, { kind });
  }

  /** Ends every session this computer gave out, as expiry does. */
  expireSessions() {
    this.tokens.clear();
    this.host.setAcceptedBearerTokens([]);
  }

  requestCount(path: string) {
    return this.host.httpRequests.filter(({ pathname }) => pathname === path).length;
  }

  get fleetRequestCount() {
    return this.host.httpRequests.filter(({ pathname }) => pathname.startsWith("/api/fleet/"))
      .length;
  }

  private keep(id: FleetItemId, item: FleetItem) {
    this.sequence += 1;
    this.sequences.set(id, this.sequence);
    this.log.push({ id, item });
  }

  private get support() {
    const support = [...this.facts.values()].find(
      ({ body }) =>
        body.type !== "removal" && body.subject.enrollmentId === this.subject.enrollmentId,
    );
    if (support === undefined) throw new Error("This computer is in no fleet.");
    return support.id;
  }

  private newChallenge() {
    this.challenges += 1;
    return `challenge-${this.environmentId}-${this.challenges}`;
  }

  private exchange(request: FleetExchangeRequest): FleetExchangeResponse {
    this.exchanges += 1;
    if (request.items.length > 0) this.apply(request.items);
    const held = new Set(this.log.map(({ id }) => id));
    const store = `store-${this.environmentId}`;
    const from = request.cursor?.store === store ? request.cursor.sequence : 0;
    const rest =
      request.digest === this.digest
        ? []
        : this.log.filter(({ id }) => this.sequences.get(id)! > from);
    const items = fleetPage(rest.slice(0, this.pageSize).map(({ item }) => item));
    const last = rest[items.length - 1];
    return {
      digest: this.digest,
      cursor: { store, sequence: last === undefined ? from : this.sequences.get(last.id)! },
      more: items.length < rest.length,
      items,
      want: request.offer.filter((id) => !held.has(id)),
    };
  }

  private issueToken() {
    const token = `fleet-token-${this.environmentId}-${this.tokens.size + 1}-${this.challenges}`;
    this.tokens.add(token);
    this.host.setAcceptedBearerTokens([...this.tokens]);
    return token;
  }

  private serve() {
    const on = (path: string, answer: (body: string) => Response) => {
      const handler: HostHttpHandler = ({ body }) => Effect.sync(() => answer(body ?? ""));
      this.host.setHttpHandler(`/api/fleet/${path}`, handler);
    };
    on("challenge", (body) => {
      const { fleetId, nonce } = decodeChallenge(body);
      const signed = fleetProofBytes({
        purpose: "host",
        fleetId,
        enrollmentId: this.subject.enrollmentId,
        audience: this.environmentId,
        challenge: nonce,
      });
      return Response.json({
        challenge: this.newChallenge(),
        host:
          fleetId === this.fleetId
            ? {
                enrollmentId: this.subject.enrollmentId,
                signature: signFleetBytes(this.secret, signed),
              }
            : null,
      });
    });
    on("invitation", (body) => {
      const invitation = this.invitations.get(decodeInvitation(body).credential);
      if (invitation === undefined || invitation.redeemedBy !== undefined)
        return refuse("invitation-invalid");
      return Response.json({
        fleetId: this.fleetId,
        kind: invitation.kind,
        environmentId: this.environmentId,
        label: this.host.descriptor.label,
        computers: [this.host.descriptor.label],
      });
    });
    on("enroll", (body) => {
      const { credential, subject, proof, profile } = decodeEnroll(body);
      const invitation = this.invitations.get(credential);
      if (invitation === undefined) return refuse("invitation-invalid");
      if (invitation.redeemedBy !== undefined && invitation.redeemedBy !== subject.enrollmentId)
        return refuse("invitation-invalid");
      if (!this.proves("join", proof, subject)) return refuse("proof-invalid");
      if (invitation.redeemedBy === undefined) {
        invitation.redeemedBy = subject.enrollmentId;
        this.approve(subject);
        this.apply([profile]);
      }
      if (this.loseNextEnrollAnswer) {
        this.loseNextEnrollAnswer = false;
        return new Response("lost", { status: 502 });
      }
      const own = this.profiles.get(this.subject.enrollmentId);
      return Response.json({
        fleetId: this.fleetId,
        exchange: {
          digest: this.digest,
          cursor: { store: `store-${this.environmentId}`, sequence: 0 },
          more: true,
          items: [
            ...[...this.facts.values()].flatMap(({ item, body }) =>
              body.type === "removal" ? [] : [item],
            ),
            ...(own === undefined ? [] : [own.item]),
          ],
          want: [],
        },
        session: { accessToken: this.issueToken(), expiresIn: 3_600 },
      });
    });
    on("session", (body) => {
      const { proof, evidence } = decodeSession(body);
      if (this.refuseSessions !== undefined) return refuse(this.refuseSessions);
      this.apply(evidence);
      const member = this.members.get(proof.enrollmentId);
      if (member === undefined) return refuse("missing-evidence");
      if (!this.proves("session", proof, member.subject)) return refuse("proof-invalid");
      if (member.status === "departed") return refuse("removed");
      if (member.status !== "active") return refuse(member.status);
      if (this.denied.has(proof.enrollmentId)) return refuse("denied-here");
      return Response.json({ accessToken: this.issueToken(), expiresIn: 3_600 });
    });
    on("sync", (body) => {
      const { proof, exchange } = decodeSync(body);
      const member = this.members.get(proof.enrollmentId);
      if (member === undefined || !this.proves("sync", proof, member.subject))
        return refuse("missing-evidence");
      return Response.json({
        exchange: this.exchange(exchange),
        challenge: this.newChallenge(),
      });
    });
    this.host.setRpcHandler(WS_METHODS.fleetSubscribe, ({ socket, request, interrupted }) => {
      const publish = () =>
        socket.sendChunk(request.id, [
          {
            fleet:
              this.fleetId === undefined
                ? null
                : {
                    fleetId: this.fleetId,
                    self: this.subject.enrollmentId,
                    selfStatus: this.statusOf(this.subject) ?? "unapproved",
                    digest: this.digest,
                    members: [],
                  },
          },
        ]);
      this.subscriptions += 1;
      this.activeSubscriptions += 1;
      this.watchers.add(publish);
      publish();
      return Deferred.await(interrupted).pipe(
        Effect.ensuring(
          Effect.sync(() => {
            this.activeSubscriptions -= 1;
            this.watchers.delete(publish);
          }),
        ),
      );
    });
    this.host.setRpcHandler(WS_METHODS.fleetExchange, ({ socket, request }) =>
      Effect.sync(() =>
        socket.sendExitSuccess(request.id, this.exchange(decodeExchange(request.payload))),
      ),
    );
  }

  private proves(
    purpose: "join" | "session" | "sync",
    proof: FleetSessionRequest["proof"],
    subject: FleetSubject,
  ) {
    return (
      proof.enrollmentId === subject.enrollmentId &&
      verifyFleetBytes(
        subject.publicKey,
        fleetProofBytes({
          purpose,
          fleetId: this.fleetId!,
          enrollmentId: proof.enrollmentId,
          audience: this.environmentId,
          challenge: proof.challenge,
        }),
        proof.signature,
      )
    );
  }
}
