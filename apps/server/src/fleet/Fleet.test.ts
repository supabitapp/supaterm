import { expect, it } from "@effect/vitest";
import { EnvironmentHttpApi } from "@supaterm/contracts/environmentHttp";
import type { FleetMember, FleetView } from "@supaterm/contracts/fleet";
import {
  fleetChangeWire,
  fleetMemberKey,
  readFleetInvitationUrl,
  signFleetProof,
  verifyFleetChange,
} from "@supaterm/shared/fleet";
import { type AuthEnvironmentScope, AuthStandardClientScopes } from "@supaterm/contracts/auth";
import { AuthSessionId } from "@supaterm/contracts/baseSchemas";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as Effect from "effect/Effect";
import * as Stream from "effect/Stream";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientRequest from "effect/http/HttpClientRequest";
import * as HttpApiClient from "effect/http-api/HttpApiClient";

import { makeWords, serveFleetHost, type FleetHost } from "./Fleet.testkit.ts";

const owner = { scopes: AuthStandardClientScopes };

const labels = (view: FleetView) =>
  (view.state?.members ?? []).map(({ member }) => member.label).toSorted();

const until = (host: FleetHost, holds: (view: FleetView) => boolean) =>
  host.fleet.changes.pipe(Stream.filter(holds), Stream.runHead);

const fleetSessions = (host: FleetHost, key: string) =>
  host.auth
    .listSessions()
    .pipe(
      Effect.map((sessions) => sessions.filter((session) => session.subject === `fleet:${key}`)),
    );

it.effect(
  "joins a computer and a phone, then cuts the phone off on a computer that learns of its removal",
  () =>
    Effect.scoped(
      Effect.gen(function* () {
        const words = makeWords();
        const macbook = yield* serveFleetHost("MacBook", words);
        const vps = yield* serveFleetHost("VPS", words);

        // An invitation hands out full access, so a narrower session cannot mint one.
        const narrow = yield* macbook.fleet.invite({ scopes: ["access:write"] }).pipe(Effect.flip);
        expect(narrow.reason).toBe("forbidden");
        const invitation = yield* macbook.fleet.invite(owner);
        const joined = yield* vps.fleet.join(invitation.words, owner);
        expect(labels(joined)).toEqual(["MacBook", "VPS"]);
        expect(labels(yield* macbook.fleet.view)).toEqual(["MacBook", "VPS"]);
        // The invitation was spent by the VPS, so nobody else gets in with it.
        const stranger = SecureRandom.randomBytesUnsafe(32);
        const spent = readFleetInvitationUrl(invitation.invitationUrl)!.token;
        const reused = yield* macbook.peers
          .join(macbook.peer, {
            invitation: spent,
            member: { kind: "device", key: fleetMemberKey(stranger), label: "Stranger" },
            signature: signFleetProof(stranger, "join", spent).signature,
          })
          .pipe(Effect.flip);
        expect(reused.reason).toBe("invitation_invalid");

        // A phone joins through the VPS: the MacBook that started the Fleet plays no part.
        const phone = SecureRandom.randomBytesUnsafe(32);
        const phoneMember: FleetMember = {
          kind: "device",
          key: fleetMemberKey(phone),
          label: "iPhone",
        };
        const second = readFleetInvitationUrl((yield* vps.fleet.invite(owner)).invitationUrl)!;
        const request = {
          invitation: second.token,
          member: phoneMember,
          signature: signFleetProof(phone, "join", second.token).signature,
        };
        const phoneChanges = yield* macbook.peers.join(vps.peer, request);
        // Asking again after a lost reply is answered as the member already added.
        expect((yield* macbook.peers.join(vps.peer, request)).length).toBe(phoneChanges.length);
        const fleetId = phoneChanges
          .map(verifyFleetChange)
          .find((change) => change?.body.fleetId === null)!.id;
        const signIn = (changes: typeof phoneChanges) =>
          macbook.peers.session(vps.peer, (challenge) => ({
            fleetId: fleetId as never,
            changes,
            proof: {
              key: phoneMember.key,
              challenge,
              signature: signFleetProof(phone, "session", challenge).signature,
            },
            label: "iPhone",
          }));
        const session = yield* signIn(phoneChanges);
        expect(session.token.length).toBeGreaterThan(0);
        expect(yield* fleetSessions(vps, phoneMember.key)).toHaveLength(1);

        // Both computers keep trading changes and link their agents to each other.
        yield* macbook.fleet.start;
        yield* vps.fleet.start;
        yield* until(macbook, (view) => labels(view).includes("iPhone"));

        yield* macbook.fleet.remove(phoneMember.key);
        yield* until(vps, (view) => !labels(view).includes("iPhone"));
        expect(yield* fleetSessions(vps, phoneMember.key)).toHaveLength(0);
        const confirmed = yield* until(macbook, (view) =>
          (view.state?.removals ?? []).every((removal) => removal.waitingFor.length === 0),
        );
        expect(confirmed._tag).toBe("Some");

        // The phone holds a valid key and every change, but is no longer let in.
        const refused = yield* signIn(
          phoneChanges.map((change) => fleetChangeWire(verifyFleetChange(change)!)),
        ).pipe(Effect.flip);
        expect(refused.reason).toBe("not_a_member");
        const linked = yield* Stream.concat(Stream.make(undefined), macbook.links.changes).pipe(
          Stream.mapEffect(() => macbook.links.get(vps.descriptor.environmentId)),
          Stream.filter((link) => link._tag === "Some"),
          Stream.runHead,
        );
        expect(
          linked._tag === "Some" && linked.value._tag === "Some"
            ? linked.value.value.access
            : undefined,
        ).toBe("approval-required");

        // A client of the MacBook opens the VPS through it, on a session the VPS ties to the MacBook.
        const macbookKey = (yield* macbook.fleet.view).self!;
        const vpsKey = (yield* vps.fleet.view).self!;
        const opened = yield* macbook.fleet.signIn(vpsKey, {
          scopes: AuthStandardClientScopes,
          sessionId: AuthSessionId.make("browser"),
        });
        expect(opened.environmentId).toBe(vps.descriptor.environmentId);
        expect(yield* fleetSessions(vps, macbookKey)).toHaveLength(1);

        // Nobody syncs with a removed computer, so the one that removed it tells it, and it leaves.
        yield* macbook.fleet.remove(vpsKey);
        yield* until(vps, (view) => view.self === null);
        expect(yield* fleetSessions(vps, macbookKey)).toHaveLength(0);
      }),
    ),
);

it.effect("lets only a session with full access here invite or join over HTTP", () =>
  Effect.scoped(
    Effect.gen(function* () {
      const host = yield* serveFleetHost("MacBook", makeWords());
      const clientWith = Effect.fnUntraced(function* (scopes: ReadonlyArray<AuthEnvironmentScope>) {
        const { token } = yield* host.auth.issueSession({ scopes, subject: "test", label: "test" });
        return yield* HttpApiClient.make(EnvironmentHttpApi, {
          baseUrl: host.origin,
          transformClient: HttpClient.mapRequest(HttpClientRequest.bearerToken(token)),
        });
      });

      const narrow = yield* clientWith(["access:read", "access:write"]);
      const invite = yield* narrow.fleetAccess.invite({ headers: {} }).pipe(Effect.flip);
      expect(invite).toMatchObject({ _tag: "FleetError", reason: "forbidden" });
      const join = yield* narrow.fleetAccess
        .join({ headers: {}, payload: { invitationUrl: "fleet-words-0" } })
        .pipe(Effect.flip);
      expect(join).toMatchObject({ _tag: "FleetError", reason: "forbidden" });
      expect(yield* narrow.fleetAccess.state({ headers: {} })).toEqual({ self: null, state: null });

      const full = yield* clientWith(AuthStandardClientScopes);
      yield* full.fleetAccess.invite({ headers: {} });
      expect(labels(yield* full.fleetAccess.state({ headers: {} }))).toEqual(["MacBook"]);
    }),
  ).pipe(Effect.provide(FetchHttpClient.layer)),
);
