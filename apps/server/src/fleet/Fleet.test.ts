import { expect, it } from "@effect/vitest";
import {
  FLEET_PAGE_MAX_BYTES,
  type FleetMemberStatus,
  isFleetError,
} from "@supaterm/contracts/fleet";
import { buildPairingUrl, resolveRemotePairingTarget } from "@supaterm/shared/remote";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Equal from "effect/Equal";
import * as Exit from "effect/Exit";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import * as FileSystem from "effect/FileSystem";
import * as NodeServices from "@effect/platform-node/NodeServices";
import * as Ref from "effect/Ref";
import * as Scope from "effect/Scope";
import * as Stream from "effect/Stream";

import { type Computer, installApp, joinFleet, startComputer } from "./Fleet.testkit.ts";

/** Waits for `computer` to hear of a change that makes `read` give `expected`. */
const settles = Effect.fnUntraced(function* <A, E, B extends A>(
  computer: Computer,
  expected: B,
  read: (computer: Computer) => Effect.Effect<A, E>,
) {
  let last: A | undefined;
  yield* Stream.merge(Stream.make(undefined), computer.membership.changes).pipe(
    Stream.mapEffect(() => read(computer).pipe(Effect.orDie)),
    Stream.tap((value) =>
      Effect.sync(() => {
        last = value;
      }),
    ),
    Stream.filter((value) => Equal.equals(value, expected)),
    Stream.runHead,
    Effect.timeoutOption(Duration.seconds(10)),
  );
  expect(last).toEqual(expected);
});
const knows = (computer: Computer, members: Record<string, FleetMemberStatus>) =>
  settles(computer, members, (reader) => reader.members);
const statusOf = (label: string) => (computer: Computer) =>
  computer.members.pipe(Effect.map((members) => members[label]));

const reasonOf = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
  effect.pipe(
    Effect.flip,
    Effect.map((error) => (isFleetError(error) ? error.reason : error)),
  );

const credentialOf = (link: string) => resolveRemotePairingTarget({ pairingUrl: link }).credential;
const fleetIdOf = (computer: Computer) =>
  computer.commands.show.pipe(Effect.map(({ fleet }) => fleet!.fleetId));
const sleep = (computer: Computer, asleep: boolean) => Ref.set(computer.asleep, asleep);

it.live("computers join through any member and keep each other up to date", () =>
  Effect.gen(function* () {
    const mac = yield* startComputer("mac");
    const linux = yield* startComputer("linux");
    const mini = yield* startComputer("mini");
    yield* joinFleet(mac, linux);
    // The founder is not needed for anyone to join.
    yield* sleep(mac, true);
    yield* joinFleet(linux, mini);
    const all = { mac: "active", linux: "active", mini: "active" } as const;
    yield* knows(mini, all);
    yield* knows(linux, all);
    expect(yield* mac.members).toEqual({ mac: "active", linux: "active" });

    yield* sleep(mac, false);
    yield* sleep(linux, true);
    yield* mini.sync.syncWith(yield* mini.enrollmentOf("mac"));
    expect(yield* mac.members).toEqual(all);

    const left = yield* mac.commands.leave;
    expect(left.delivered).toBe(true);
    yield* knows(mini, { mac: "departed", linux: "active", mini: "active" });
    expect((yield* mac.commands.show).fleet).toBeNull();
    yield* sleep(linux, false);
    yield* mini.sync.syncWith(yield* mini.enrollmentOf("linux"));
    expect(yield* linux.members).toEqual({ mac: "departed", linux: "active", mini: "active" });
  }).pipe(Effect.scoped),
);

it.live("an invitation admits one computer, once, and the same one again after a lost answer", () =>
  Effect.gen(function* () {
    const mac = yield* startComputer("mac");
    const linux = yield* startComputer("linux");
    const other = yield* startComputer("other");
    yield* mac.commands.create;
    const invitation = yield* mac.invitation("computer");
    expect(yield* linux.commands.preview(invitation)).toMatchObject({
      kind: "computer",
      label: "mac",
      computers: ["mac"],
    });
    expect(
      yield* reasonOf(
        mac.client.auth.token({
          payload: {
            grant_type: "urn:ietf:params:oauth:grant-type:token-exchange",
            subject_token: credentialOf(invitation),
            subject_token_type: "urn:supaterm:params:oauth:token-type:environment-bootstrap",
            requested_token_type: "urn:ietf:params:oauth:token-type:access_token",
          },
        }),
      ),
    ).toMatchObject({ _tag: "EnvironmentAuthInvalidError" });

    yield* linux.commands.join(invitation);
    const enrollment = yield* linux.enrollmentOf("linux");
    // The answer never arrived, so this computer does not know that it is in.
    yield* linux.membership.forget;
    yield* linux.commands.join(invitation);
    expect(yield* linux.enrollmentOf("linux")).toBe(enrollment);
    expect(yield* reasonOf(other.commands.join(invitation))).toBe("invitation-invalid");
    expect(yield* mac.enrollmentOf("linux")).toBe(enrollment);
    expect(
      (yield* mac.sql<{ n: number }>`
        SELECT COUNT(*) AS n FROM fleet_items WHERE type = 'approval'
      `)[0]?.n,
    ).toBe(1);
  }).pipe(Effect.scoped),
);

it.live("an app paired once signs in to a computer that only its records have reached", () =>
  Effect.gen(function* () {
    const mac = yield* startComputer("mac");
    const linux = yield* startComputer("linux");
    yield* joinFleet(mac, linux);
    yield* knows(mac, { mac: "active", linux: "active" });
    const fleetId = yield* fleetIdOf(mac);

    yield* sleep(mac, true);
    const phone = installApp("phone");
    const subject = phone.newSubject();
    const credential = credentialOf(yield* linux.invitation("app"));
    const paired = yield* phone.enroll(linux, credential, subject);
    expect(paired.session?.accessToken).toBeDefined();
    const again = yield* phone.enroll(linux, credential, subject).pipe(Effect.flip);
    // The invitation is spent, so only a retry that skips the preview gets the same answer.
    expect(isFleetError(again) && again.reason).toBe("invitation-invalid");
    yield* sleep(linux, true);
    yield* sleep(mac, false);

    expect(yield* reasonOf(phone.signIn(mac, fleetId, subject.enrollmentId))).toBe(
      "missing-evidence",
    );
    const session = yield* phone.signIn(mac, fleetId, subject.enrollmentId, paired.exchange.items);
    const state = yield* mac.client.auth.session({
      headers: { authorization: `Bearer ${session.accessToken}` },
    });
    expect(state.authenticated).toBe(true);
    const known = (yield* mac.commands.show).fleet?.members.find(
      (member) => member.enrollmentId === subject.enrollmentId,
    );
    expect(known?.status).toBe("active");
  }).pipe(Effect.scoped),
);

it.live(
  "signing out one app ends its sessions everywhere and leaves every other way in alone",
  () =>
    Effect.gen(function* () {
      const mac = yield* startComputer("mac");
      const linux = yield* startComputer("linux");
      yield* joinFleet(mac, linux);
      const fleetId = yield* fleetIdOf(mac);
      const pixel = installApp("pixel");
      const phone = installApp("phone");
      const pixelSubject = pixel.newSubject();
      const phoneSubject = phone.newSubject();
      yield* pixel.enroll(mac, credentialOf(yield* mac.invitation("app")), pixelSubject);
      yield* phone.enroll(mac, credentialOf(yield* mac.invitation("app")), phoneSubject);
      yield* knows(linux, {
        mac: "active",
        linux: "active",
        pixel: "active",
        phone: "active",
      });
      const pixelThere = yield* pixel.signIn(linux, fleetId, pixelSubject.enrollmentId);
      const phoneThere = yield* phone.signIn(linux, fleetId, phoneSubject.enrollmentId);
      const separate = yield* linux.auth.issueSession({ label: "paired by hand" });
      const signedIn = (token: string) =>
        linux.client.auth
          .session({ headers: { authorization: `Bearer ${token}` } })
          .pipe(Effect.map(({ authenticated }) => authenticated));
      expect(yield* signedIn(pixelThere.accessToken)).toBe(true);

      yield* mac.commands.remove(pixelSubject.enrollmentId);
      yield* settles(linux, false, () => signedIn(pixelThere.accessToken));
      expect(yield* signedIn(phoneThere.accessToken)).toBe(true);
      expect(yield* signedIn(separate.token)).toBe(true);
      expect(yield* reasonOf(pixel.signIn(linux, fleetId, pixelSubject.enrollmentId))).toBe(
        "removed",
      );
    }).pipe(Effect.scoped),
);

it.live("signing out a browser ends the cookie that began its fleet pairing", () =>
  Effect.gen(function* () {
    const mac = yield* startComputer("mac");
    yield* mac.commands.create;
    const browser = installApp("browser");
    const subject = browser.newSubject();
    const cookie = yield* mac.auth.createBrowserSession(
      credentialOf(yield* mac.invitation("app")),
      { deviceType: "desktop" },
    );
    const verify = mac.sessions.verify(cookie.sessionToken);
    yield* verify;
    yield* browser.enroll(mac, credentialOf(yield* mac.invitation("app")), subject).pipe(
      Effect.provideService(FetchHttpClient.RequestInit, {
        headers: { cookie: `${mac.sessions.cookieName}=${cookie.sessionToken}`, origin: mac.url },
      }),
    );
    yield* verify;
    yield* mac.commands.remove(subject.enrollmentId);
    expect(yield* Effect.isFailure(verify)).toBe(true);
  }).pipe(Effect.scoped),
);

it.live("pairing the same installation again replaces its previous fleet access", () =>
  Effect.gen(function* () {
    const mac = yield* startComputer("mac");
    yield* mac.commands.create;
    const phone = installApp("phone");
    const original = phone.newSubject();
    const first = yield* phone.enroll(mac, credentialOf(yield* mac.invitation("app")), original);
    const replacement = phone.newSubject();
    yield* phone.enroll(mac, credentialOf(yield* mac.invitation("app")), replacement);
    expect((yield* mac.membership.view)?.enrollments.get(original.enrollmentId)?.status).toBe(
      "removed",
    );
    yield* mac.commands.remove(replacement.enrollmentId);
    expect(
      (yield* mac.client.auth.session({
        headers: { authorization: `Bearer ${first.session!.accessToken}` },
      })).authenticated,
    ).toBe(false);
    expect(yield* reasonOf(phone.signIn(mac, first.fleetId, original.enrollmentId))).toBe(
      "removed",
    );
  }).pipe(Effect.scoped),
);

it.live("revoking an app on one computer outlasts its next sign-in until it is allowed again", () =>
  Effect.gen(function* () {
    const mac = yield* startComputer("mac");
    yield* mac.commands.create;
    const fleetId = yield* fleetIdOf(mac);
    const phone = installApp("phone");
    const { enrollmentId } = phone.newSubject();
    const subject = phone.newSubject();
    yield* phone.enroll(mac, credentialOf(yield* mac.invitation("app")), subject);
    expect(enrollmentId).not.toBe(subject.enrollmentId);
    const [session] = (yield* mac.auth.listClientSessions(mac.owner.sessionId)).filter(
      (entry) => entry.fleetEnrollmentId === subject.enrollmentId,
    );
    expect(yield* mac.auth.revokeClientSession(mac.owner.sessionId, session!.sessionId)).toBe(true);
    expect(yield* reasonOf(phone.signIn(mac, fleetId, subject.enrollmentId))).toBe("denied-here");
    yield* mac.commands.allow(subject.enrollmentId);
    yield* phone.signIn(mac, fleetId, subject.enrollmentId);

    yield* mac.auth.revokeOtherClientSessions(mac.owner.sessionId);
    expect(yield* reasonOf(phone.signIn(mac, fleetId, subject.enrollmentId))).toBe("denied-here");
  }).pipe(Effect.scoped),
);

it.live("a proof works once, for one purpose, on one computer", () =>
  Effect.gen(function* () {
    const mac = yield* startComputer("mac");
    const linux = yield* startComputer("linux");
    yield* joinFleet(mac, linux);
    const fleetId = yield* fleetIdOf(mac);
    const phone = installApp("phone");
    const subject = phone.newSubject();
    const { exchange } = yield* phone.enroll(
      mac,
      credentialOf(yield* mac.invitation("app")),
      subject,
    );
    const evidence = exchange.items;
    const proof = yield* phone.prove(mac, "session", fleetId, subject.enrollmentId);
    yield* mac.client.fleet.session({ payload: { proof, evidence } });
    const refused = (computer: Computer, used: typeof proof) =>
      reasonOf(computer.client.fleet.session({ payload: { proof: used, evidence } }));
    expect(yield* refused(mac, proof)).toBe("proof-invalid");
    expect(
      yield* refused(mac, yield* phone.prove(mac, "sync", fleetId, subject.enrollmentId)),
    ).toBe("proof-invalid");
    expect(
      yield* refused(linux, yield* phone.prove(mac, "session", fleetId, subject.enrollmentId)),
    ).toBe("proof-invalid");
    expect(
      yield* reasonOf(
        mac.client.fleet.peer({
          payload: {
            proof: yield* phone.prove(mac, "peer", fleetId, subject.enrollmentId),
            evidence,
          },
        }),
      ),
    ).toBe("proof-invalid");
  }).pipe(Effect.scoped),
);

it.live(
  "conflicting removals suspend both sides, keep the office working, and keep local work",
  () =>
    Effect.gen(function* () {
      const mac = yield* startComputer("mac");
      const linux = yield* startComputer("linux");
      const office = yield* startComputer("office");
      yield* joinFleet(mac, linux);
      yield* joinFleet(mac, office);
      const everyone = { mac: "active", linux: "active", office: "active" } as const;
      for (const computer of [mac, linux, office]) yield* knows(computer, everyone);

      // Two halves that cannot hear each other each add a computer, which removes the other half.
      const mini = yield* startComputer("mini");
      const nas = yield* startComputer("nas");
      yield* sleep(linux, true);
      yield* sleep(office, true);
      yield* joinFleet(mac, mini);
      yield* mini.commands.remove(yield* mini.enrollmentOf("linux"));
      yield* settles(mac, "removed", statusOf("linux"));
      yield* sleep(mac, true);
      yield* sleep(mini, true);
      yield* sleep(linux, false);
      yield* joinFleet(linux, nas);
      yield* nas.commands.remove(yield* nas.enrollmentOf("mac"));
      yield* settles(linux, "removed", statusOf("mac"));

      for (const computer of [mac, mini, office]) yield* sleep(computer, false);
      yield* office.sync.syncWith(yield* office.enrollmentOf("mac"));
      yield* office.sync.syncWith(yield* office.enrollmentOf("linux")).pipe(Effect.exit);
      yield* knows(office, {
        mac: "suspended",
        linux: "suspended",
        mini: "suspended",
        nas: "suspended",
        office: "active",
      });
      expect(yield* mac.auth.listSessions()).not.toHaveLength(0);
    }).pipe(Effect.scoped),
);

it.live("a restarted computer keeps removals, and one without its key never acts as a member", () =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const home = yield* fs.makeTempDirectoryScoped({ prefix: "supaterm-fleet-home-" });
    const linux = yield* startComputer("linux");
    const first = yield* Scope.make();
    const phone = installApp("phone");
    const subject = phone.newSubject();
    const mac = yield* startComputer("mac", { home }).pipe(Scope.provide(first));
    yield* joinFleet(mac, linux);
    const fleetId = yield* fleetIdOf(mac);
    yield* phone.enroll(mac, credentialOf(yield* mac.invitation("app")), subject);
    const before = yield* mac.members;
    yield* mac.commands.remove(subject.enrollmentId);
    yield* Scope.close(first, Exit.void);

    const second = yield* Scope.make();
    const restarted = yield* startComputer("mac", { home }).pipe(Scope.provide(second));
    expect(yield* restarted.members).toEqual({ ...before, phone: "removed" });
    expect(yield* reasonOf(phone.signIn(restarted, fleetId, subject.enrollmentId))).toBe("removed");
    yield* restarted.secrets.remove("fleet-identity");
    yield* Scope.close(second, Exit.void);

    const copied = yield* startComputer("mac", { home });
    expect((yield* copied.commands.show).fleet?.selfStatus).toBe("identity-lost");
    expect(yield* reasonOf(copied.commands.invite({ kind: "app" }, copied.owner.sessionId))).toBe(
      "identity-lost",
    );
    yield* copied.commands.forget;
    yield* joinFleet(linux, copied);
    // The new enrollment retires the one whose key is gone.
    const macs = (yield* linux.commands.show).fleet!.members.filter(
      (member) => member.environmentId === copied.environmentId,
    );
    expect(macs.map(({ status }) => status).sort()).toEqual(["active", "removed"]);
  }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
);

it.live("repeats of an approval and idle checks cost almost nothing", () =>
  Effect.gen(function* () {
    const mac = yield* startComputer("mac");
    const linux = yield* startComputer("linux");
    yield* joinFleet(mac, linux);
    const view = (yield* mac.membership.view)!;
    const rows = mac.sql<{ n: number }>`SELECT COUNT(*) AS n FROM fleet_items`.pipe(
      Effect.map(([row]) => row!.n),
    );
    const before = yield* rows;
    const items = [...view.items.values()].map(({ body, signature }) => ({ body, signature }));
    for (let round = 0; round < 1_000; round += 1) yield* mac.membership.apply(items);
    expect(yield* rows).toBe(before);

    yield* linux.sync.syncWith(yield* linux.enrollmentOf("mac"));
    const asked = (yield* Ref.get(mac.requests)).length;
    yield* linux.sync.syncWith(yield* linux.enrollmentOf("mac"));
    expect((yield* Ref.get(mac.requests)).slice(asked)).toEqual([
      "/.well-known/supaterm/environment",
      "/api/fleet/challenge",
      "/api/fleet/sync",
    ]);
  }).pipe(Effect.scoped),
);

it.live("four words that open only once still allow a look before joining", () =>
  Effect.gen(function* () {
    const mac = yield* startComputer("mac");
    yield* mac.commands.create;
    const invitation = yield* mac.invitation("computer");
    let opened = 0;
    const linux = yield* startComputer("linux", {
      words: () => {
        opened += 1;
        return opened === 1 ? Promise.resolve(invitation) : Promise.reject(new Error("used"));
      },
    });
    const words = "violin garden tiger lamp";
    expect((yield* linux.commands.preview(words)).computers).toEqual(["mac"]);
    yield* linux.commands.join(words);
    expect(yield* linux.members).toEqual({ mac: "active", linux: "active" });
  }).pipe(Effect.scoped),
);

it.live("a removed computer learns only that it is out", () =>
  Effect.gen(function* () {
    const mac = yield* startComputer("mac");
    const linux = yield* startComputer("linux");
    yield* joinFleet(mac, linux);
    yield* sleep(linux, true);
    yield* mac.commands.remove(yield* mac.enrollmentOf("linux"));
    const phone = installApp("phone");
    yield* phone.enroll(mac, credentialOf(yield* mac.invitation("app")), phone.newSubject());
    yield* linux.sync.syncWith(yield* linux.enrollmentOf("mac"));
    expect((yield* linux.commands.show).fleet?.selfStatus).toBe("removed");
    expect(yield* linux.members).toEqual({ mac: "active", linux: "removed" });
    expect(yield* reasonOf(linux.commands.invite({ kind: "app" }, linux.owner.sessionId))).toBe(
      "removed",
    );
    yield* linux.commands.leave;
    expect((yield* linux.commands.show).fleet).toBeNull();
  }).pipe(Effect.scoped),
);

it.live("an app on hold can still hear what settles it", () =>
  Effect.gen(function* () {
    const mac = yield* startComputer("mac");
    yield* mac.commands.create;
    const phone = installApp("phone");
    const subject = phone.newSubject();
    yield* phone.enroll(mac, credentialOf(yield* mac.invitation("app")), subject);
    const fleetId = yield* fleetIdOf(mac);
    const proof = yield* phone.prove(mac, "sync", fleetId, subject.enrollmentId);
    const { exchange } = yield* mac.client.fleet.sync({
      payload: { proof, exchange: { fleetId, digest: "", cursor: null, offer: [], items: [] } },
    });
    expect(exchange.items.length).toBeGreaterThan(2);
  }).pipe(Effect.scoped),
);

it.live("limited links, strangers and other fleets get nothing", () =>
  Effect.gen(function* () {
    const mac = yield* startComputer("mac");
    const linux = yield* startComputer("linux");
    yield* mac.commands.create;
    yield* linux.commands.create;
    const limited = yield* mac.auth.issueSession({ scopes: ["access:read", "access:write"] });
    expect(
      yield* mac.client.fleet
        .manage({
          headers: { authorization: `Bearer ${limited.token}` },
          payload: { type: "show" },
        })
        .pipe(Effect.flip),
    ).toMatchObject({ _tag: "EnvironmentScopeRequiredError" });
    const ordinary = yield* mac.auth.issuePairingCredential();
    const phone = installApp("phone");
    expect(yield* reasonOf(phone.enroll(mac, ordinary.credential, phone.newSubject()))).toBe(
      "invitation-invalid",
    );
    expect(yield* reasonOf(linux.commands.join(yield* mac.invitation("computer")))).toBe(
      "already-in-fleet",
    );
    const fleetId = yield* fleetIdOf(mac);
    const invitation = yield* mac.invitation("computer");
    yield* linux.commands.leave;
    expect(
      yield* reasonOf(
        linux.commands.join(
          buildPairingUrl(mac.url, credentialOf(invitation), {
            fleet: {
              kind: "computer",
              fleetId: (yield* fleetIdOf(mac)).replace(/^./u, "_") as typeof fleetId,
            },
          }),
        ),
      ),
    ).toBe("invitation-invalid");
    const page = yield* mac.membership.exchange({
      fleetId,
      digest: "",
      cursor: null,
      offer: [],
      items: [],
    });
    expect(JSON.stringify(page).length).toBeLessThan(FLEET_PAGE_MAX_BYTES);
  }).pipe(Effect.scoped),
);
