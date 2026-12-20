import { EnvironmentId } from "@supaterm/contracts";
import { describe, expect, it } from "@effect/vitest";
import * as Schema from "effect/Schema";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";

import {
  BearerConnectionCredential,
  BearerConnectionProfile,
  BearerConnectionRegistration,
  SshConnectionProfile,
  SshConnectionRegistration,
} from "../connection/catalog.ts";
import {
  BearerConnectionTarget,
  PrimaryConnectionTarget,
  SshConnectionTarget,
} from "../connection/model.ts";
import { makePullRequestRoutingPermissions } from "../connection/pullRequestRoutingPermissions.ts";
import {
  ConnectionCatalogDocument,
  EMPTY_CONNECTION_CATALOG_DOCUMENT,
  lastConnectedRoutesFromCatalog,
  registerConnectionInCatalog,
  removeConnectionFromCatalog,
  setRoutesInCatalog,
  setConnectionEnabledInCatalog,
  setConnectionPinnedInCatalog,
  setLastConnectedRouteInCatalog,
} from "./storageDocument.ts";

const decodeConnectionCatalogDocument = Schema.decodeUnknownEffect(ConnectionCatalogDocument);

const ENVIRONMENT_ID = EnvironmentId.make("environment-1");
const decodeCatalogDocument = Schema.decodeUnknownSync(ConnectionCatalogDocument);

const BEARER_TARGET = new BearerConnectionTarget({
  environmentId: ENVIRONMENT_ID,
  label: "Remote",
  connectionId: "bearer-1",
});
const BEARER_PROFILE = new BearerConnectionProfile({
  connectionId: BEARER_TARGET.connectionId,
  environmentId: ENVIRONMENT_ID,
  label: BEARER_TARGET.label,
  httpBaseUrl: "https://remote.example.test",
  wsBaseUrl: "wss://remote.example.test",
});
const BEARER_CREDENTIAL = new BearerConnectionCredential({
  token: "bearer-token",
});
const SSH_TARGET = new SshConnectionTarget({
  environmentId: ENVIRONMENT_ID,
  label: "SSH",
  connectionId: "ssh-1",
});
const SSH_PROFILE = new SshConnectionProfile({
  connectionId: SSH_TARGET.connectionId,
  environmentId: ENVIRONMENT_ID,
  label: SSH_TARGET.label,
  target: { alias: "work", hostname: "work.example.test", username: "maria", port: 22 },
});

describe("ConnectionCatalogDocument", () => {
  it("persists learned relay metadata with its routes and keeps the paired credential", () => {
    const initial = registerConnectionInCatalog(
      EMPTY_CONNECTION_CATALOG_DOCUMENT,
      new BearerConnectionRegistration({
        target: BEARER_TARGET,
        profile: BEARER_PROFILE,
        credential: BEARER_CREDENTIAL,
      }),
    );
    const target = new BearerConnectionTarget({
      ...BEARER_TARGET,
      connectionId: `learned:relay@${BEARER_TARGET.connectionId}`,
    });
    const profile = new BearerConnectionProfile({
      ...BEARER_PROFILE,
      connectionId: target.connectionId,
      httpBaseUrl: `https://${"a".repeat(32)}.${"b".repeat(32)}.relay.supaterm.alt/`,
      relayUrl: "wss://relay-a.example",
      learned: true,
    });
    const added = setRoutesInCatalog(initial, ENVIRONMENT_ID, [BEARER_TARGET, target], [profile]);
    const moved = new BearerConnectionProfile({ ...profile, relayUrl: "wss://relay-b.example" });
    const updated = setRoutesInCatalog(added, ENVIRONMENT_ID, [BEARER_TARGET, target], [moved]);
    const restored = decodeCatalogDocument(JSON.parse(JSON.stringify(updated)));
    expect(restored.targets).toEqual([BEARER_TARGET, target]);
    expect(restored.profiles).toEqual([BEARER_PROFILE, moved]);
    expect(restored.credentials).toEqual(initial.credentials);
    expect(added.profiles).toEqual([BEARER_PROFILE, profile]);
    const withdrawn = setRoutesInCatalog(restored, ENVIRONMENT_ID, [BEARER_TARGET]);
    expect(withdrawn.profiles).toEqual([BEARER_PROFILE]);
    expect(withdrawn.credentials).toEqual(initial.credentials);
  });

  it("shares a marked relay profile with versions before and after this one", () => {
    const host = `${"a".repeat(32)}.${"b".repeat(32)}`;
    const previous = new BearerConnectionProfile({
      ...BEARER_PROFILE,
      httpBaseUrl: `https://${host}.relay.supaterm.alt/`,
      wsBaseUrl: `wss://${host}.relay.supaterm.alt/`,
      relayUrl: "wss://relay-a.example",
    });
    const iroh = {
      relayUrls: ["https://iroh.example/"],
      directAddrs: ["192.168.1.20:3773"],
    } as const;
    const marked = new BearerConnectionProfile({ ...previous, iroh });
    const stored = (profile: BearerConnectionProfile) =>
      JSON.parse(JSON.stringify({ ...EMPTY_CONNECTION_CATALOG_DOCUMENT, profiles: [profile] }));
    expect(decodeCatalogDocument(stored(previous)).profiles).toEqual([previous]);
    expect(decodeCatalogDocument(stored(marked)).profiles).toEqual([marked]);
    // The previous version reads this version's profile the way this one reads a
    // field it has never heard of: everything it knows, untouched.
    expect(stored(marked).profiles[0]).toEqual({ ...stored(previous).profiles[0], iroh });
    const fromNewer = stored(previous);
    fromNewer.profiles[0].addedByANewerVersion = { any: "shape" };
    expect(decodeCatalogDocument(fromNewer).profiles).toEqual([previous]);
    const reshaped = stored(marked);
    reshaped.profiles[0].iroh = { relayUrl: "https://iroh.example/" };
    const [unmarked] = decodeCatalogDocument(reshaped).profiles;
    expect(unmarked).toEqual(previous);
    expect(unmarked).not.toHaveProperty("iroh");
  });

  it("moves relay profiles saved under the legacy suffix to the current address", () => {
    const host = `${"a".repeat(32)}.${"b".repeat(32)}`;
    const relay = new BearerConnectionProfile({
      ...BEARER_PROFILE,
      httpBaseUrl: `https://${host}.relay.supaterm.alt/`,
      wsBaseUrl: `wss://${host}.relay.supaterm.alt/`,
    });
    const saved = JSON.parse(
      JSON.stringify({ ...EMPTY_CONNECTION_CATALOG_DOCUMENT, profiles: [relay] }).replaceAll(
        ".relay.supaterm.alt/",
        ".relay.supaterm.invalid/",
      ),
    );
    expect(decodeCatalogDocument(saved).profiles).toEqual([relay]);
  });

  it.effect("persists explicit GitHub trust and forgets it when a connection is removed", () =>
    Effect.gen(function* () {
      let document = EMPTY_CONNECTION_CATALOG_DOCUMENT;
      const entry = { target: BEARER_TARGET, profile: Option.some(BEARER_PROFILE), enabled: true };
      const storage = {
        read: Effect.sync(() => document.githubRoutingPermissions ?? []),
        write: (githubRoutingPermissions: NonNullable<typeof document.githubRoutingPermissions>) =>
          Effect.gen(function* () {
            document = yield* decodeConnectionCatalogDocument({
              ...document,
              githubRoutingPermissions,
            }).pipe(Effect.orDie);
          }),
      };
      const permissions = yield* makePullRequestRoutingPermissions(storage);
      expect(yield* permissions.get(entry)).toBe("off");
      yield* permissions.set(entry, "read");
      const restarted = yield* makePullRequestRoutingPermissions(storage);
      expect(yield* restarted.get(entry)).toBe("read");

      const changedEndpoint = {
        ...entry,
        profile: Option.some(
          new BearerConnectionProfile({
            ...BEARER_PROFILE,
            httpBaseUrl: "https://different.example.test",
          }),
        ),
      };
      expect(yield* restarted.get(changedEndpoint)).toBe("off");
      expect(
        yield* restarted.get({
          ...entry,
          profile: Option.some(
            new BearerConnectionProfile({
              ...BEARER_PROFILE,
              wsBaseUrl: "wss://different.example.test",
            }),
          ),
        }),
      ).toBe("off");
      expect(
        yield* restarted.get({
          target: SSH_TARGET,
          profile: Option.some(SSH_PROFILE),
          enabled: true,
        }),
      ).toBe("off");
      yield* restarted.set(entry, "read-write");
      expect(yield* restarted.get(entry)).toBe("read-write");
      yield* restarted.forget(ENVIRONMENT_ID);
      expect(yield* restarted.get(entry)).toBe("off");
      const afterRemoval = yield* makePullRequestRoutingPermissions(storage);
      expect(yield* afterRemoval.get(entry)).toBe("off");

      yield* permissions.set(entry, "read");
      document = removeConnectionFromCatalog(document, BEARER_TARGET);
      const afterCatalogRemoval = yield* makePullRequestRoutingPermissions(storage);
      expect(yield* afterCatalogRemoval.get(entry)).toBe("off");
    }),
  );

  it.effect("requires explicit trust for primary and SSH connections independently", () =>
    Effect.gen(function* () {
      const permissions = yield* makePullRequestRoutingPermissions({
        read: Effect.succeed([]),
        write: () => Effect.void,
      });
      const entries = [
        {
          target: new PrimaryConnectionTarget({
            environmentId: ENVIRONMENT_ID,
            label: "Local",
            httpBaseUrl: "http://localhost:3000",
            wsBaseUrl: "ws://localhost:3000",
          }),
          profile: Option.none(),
          enabled: true,
        },
        { target: SSH_TARGET, profile: Option.some(SSH_PROFILE), enabled: true },
      ];
      for (const entry of entries) {
        expect(yield* permissions.get(entry)).toBe("off");
        yield* permissions.set(entry, "read");
        expect(yield* permissions.get(entry)).toBe("read");
        yield* permissions.set(entry, "off");
        expect(yield* permissions.get(entry)).toBe("off");
      }
    }),
  );

  it("replaces obsolete connection metadata when an environment changes connection kind", () => {
    const bearer = registerConnectionInCatalog(
      EMPTY_CONNECTION_CATALOG_DOCUMENT,
      new BearerConnectionRegistration({
        target: BEARER_TARGET,
        profile: BEARER_PROFILE,
        credential: BEARER_CREDENTIAL,
      }),
    );
    const ssh = registerConnectionInCatalog(
      bearer,
      new SshConnectionRegistration({
        target: SSH_TARGET,
        profile: SSH_PROFILE,
        credential: BEARER_CREDENTIAL,
      }),
    );

    expect(ssh.targets).toEqual([SSH_TARGET]);
    expect(ssh.profiles).toEqual([SSH_PROFILE]);
    expect(ssh.credentials).toEqual([
      { connectionId: SSH_TARGET.connectionId, credential: BEARER_CREDENTIAL },
    ]);
  });

  it("removes every catalog record owned by an explicit disconnect", () => {
    const registered = registerConnectionInCatalog(
      EMPTY_CONNECTION_CATALOG_DOCUMENT,
      new BearerConnectionRegistration({
        target: BEARER_TARGET,
        profile: BEARER_PROFILE,
        credential: BEARER_CREDENTIAL,
      }),
    );

    expect(removeConnectionFromCatalog(registered, BEARER_TARGET)).toEqual(
      EMPTY_CONNECTION_CATALOG_DOCUMENT,
    );
  });

  it("decodes a document written before the disabled list existed", () => {
    const decoded = decodeCatalogDocument({
      schemaVersion: 1,
      targets: [],
      profiles: [],
      credentials: [],
    });

    expect(decoded.disabledEnvironmentIds).toEqual([]);
    expect(decoded.pinnedEnvironmentIds).toEqual([]);
  });

  it("pins saved and platform environments without touching records, and clears pin on removal", () => {
    const platformId = EnvironmentId.make("platform-1");
    const registered = registerConnectionInCatalog(
      EMPTY_CONNECTION_CATALOG_DOCUMENT,
      new BearerConnectionRegistration({
        target: BEARER_TARGET,
        profile: BEARER_PROFILE,
        credential: BEARER_CREDENTIAL,
      }),
    );

    const pinned = setConnectionPinnedInCatalog(registered, ENVIRONMENT_ID, true);
    expect(pinned.pinnedEnvironmentIds).toEqual([ENVIRONMENT_ID]);
    expect(pinned.targets).toEqual(registered.targets);
    expect(pinned.credentials).toEqual(registered.credentials);
    expect(setConnectionPinnedInCatalog(pinned, ENVIRONMENT_ID, true)).toBe(pinned);

    const withPlatform = setConnectionPinnedInCatalog(pinned, platformId, true);
    expect(withPlatform.pinnedEnvironmentIds).toEqual([ENVIRONMENT_ID, platformId]);

    expect(
      setConnectionPinnedInCatalog(withPlatform, platformId, false).pinnedEnvironmentIds,
    ).toEqual([ENVIRONMENT_ID]);
    expect(
      registerConnectionInCatalog(
        pinned,
        new BearerConnectionRegistration({
          target: BEARER_TARGET,
          profile: BEARER_PROFILE,
          credential: BEARER_CREDENTIAL,
        }),
      ).pinnedEnvironmentIds,
    ).toEqual([ENVIRONMENT_ID]);
    expect(removeConnectionFromCatalog(withPlatform, ENVIRONMENT_ID).pinnedEnvironmentIds).toEqual([
      platformId,
    ]);
  });

  it("drops retired relay targets and DPoP tokens from a stored catalog", () => {
    const schema = Schema.fromJsonString(ConnectionCatalogDocument);
    const relayEnvironmentId = "environment-relay";
    const decoded = Schema.decodeSync(schema)(
      JSON.stringify({
        schemaVersion: 1,
        targets: [
          { _tag: "RelayConnectionTarget", environmentId: relayEnvironmentId, label: "Relay" },
          {
            _tag: "BearerConnectionTarget",
            environmentId: ENVIRONMENT_ID,
            label: BEARER_TARGET.label,
            connectionId: BEARER_TARGET.connectionId,
          },
        ],
        profiles: [
          {
            _tag: "BearerConnectionProfile",
            connectionId: BEARER_PROFILE.connectionId,
            environmentId: ENVIRONMENT_ID,
            label: BEARER_PROFILE.label,
            httpBaseUrl: BEARER_PROFILE.httpBaseUrl,
            wsBaseUrl: BEARER_PROFILE.wsBaseUrl,
          },
        ],
        credentials: [
          {
            connectionId: BEARER_TARGET.connectionId,
            credential: { _tag: "BearerConnectionCredential", token: BEARER_CREDENTIAL.token },
          },
        ],
        remoteDpopTokens: [
          {
            _tag: "RemoteDpopAccessToken",
            environmentId: relayEnvironmentId,
            label: "Relay",
            accessToken: "dpop-token",
            expiresAtEpochMs: 1_000_000,
            dpopThumbprint: "thumbprint",
          },
        ],
        disabledEnvironmentIds: [],
      }),
    );

    expect(decoded.targets).toEqual([BEARER_TARGET]);
    expect(decoded.profiles).toEqual([BEARER_PROFILE]);
    expect(decoded.credentials).toEqual([
      { connectionId: BEARER_TARGET.connectionId, credential: BEARER_CREDENTIAL },
    ]);
    expect(Schema.encodeSync(schema)(decoded)).not.toContain("remoteDpopTokens");
  });

  it("re-pairs a retired relay environment as enabled", () => {
    const decoded = decodeCatalogDocument({
      schemaVersion: 1,
      targets: [{ _tag: "RelayConnectionTarget", environmentId: ENVIRONMENT_ID, label: "Relay" }],
      profiles: [],
      credentials: [],
      disabledEnvironmentIds: [ENVIRONMENT_ID],
    });

    const registered = registerConnectionInCatalog(
      decoded,
      new BearerConnectionRegistration({
        target: BEARER_TARGET,
        profile: BEARER_PROFILE,
        credential: BEARER_CREDENTIAL,
      }),
    );

    expect(registered.targets).toEqual([BEARER_TARGET]);
    expect(registered.disabledEnvironmentIds).toEqual([]);
  });

  it("switches a saved environment off and back on without touching its records", () => {
    const registered = registerConnectionInCatalog(
      EMPTY_CONNECTION_CATALOG_DOCUMENT,
      new BearerConnectionRegistration({
        target: BEARER_TARGET,
        profile: BEARER_PROFILE,
        credential: BEARER_CREDENTIAL,
      }),
    );

    const disabled = setConnectionEnabledInCatalog(registered, ENVIRONMENT_ID, false);
    expect(disabled.disabledEnvironmentIds).toEqual([ENVIRONMENT_ID]);
    expect(disabled.targets).toEqual(registered.targets);
    expect(disabled.credentials).toEqual(registered.credentials);
    expect(
      setConnectionEnabledInCatalog(disabled, ENVIRONMENT_ID, false).disabledEnvironmentIds,
    ).toEqual([ENVIRONMENT_ID]);

    expect(
      setConnectionEnabledInCatalog(disabled, ENVIRONMENT_ID, true).disabledEnvironmentIds,
    ).toEqual([]);
    expect(
      registerConnectionInCatalog(
        disabled,
        new BearerConnectionRegistration({
          target: BEARER_TARGET,
          profile: BEARER_PROFILE,
          credential: BEARER_CREDENTIAL,
        }),
      ).disabledEnvironmentIds,
    ).toEqual([ENVIRONMENT_ID]);
    expect(removeConnectionFromCatalog(disabled, BEARER_TARGET).disabledEnvironmentIds).toEqual([]);
  });

  it("remembers the last connected route and prunes it when removed or cleared", () => {
    const withRoutes = registerConnectionInCatalog(
      registerConnectionInCatalog(
        EMPTY_CONNECTION_CATALOG_DOCUMENT,
        new BearerConnectionRegistration({
          target: BEARER_TARGET,
          profile: BEARER_PROFILE,
          credential: BEARER_CREDENTIAL,
        }),
      ),
      new SshConnectionRegistration({
        target: SSH_TARGET,
        profile: SSH_PROFILE,
        credential: BEARER_CREDENTIAL,
      }),
      [BEARER_TARGET, SSH_TARGET],
    );

    const remembered = setLastConnectedRouteInCatalog(
      withRoutes,
      ENVIRONMENT_ID,
      SSH_TARGET.connectionId,
    );
    expect(lastConnectedRoutesFromCatalog(remembered).get(ENVIRONMENT_ID)).toBe(
      SSH_TARGET.connectionId,
    );
    expect(
      setLastConnectedRouteInCatalog(remembered, ENVIRONMENT_ID, SSH_TARGET.connectionId),
    ).toBe(remembered);
    expect(setLastConnectedRouteInCatalog(remembered, ENVIRONMENT_ID, "missing-route")).toBe(
      remembered,
    );

    // Dropping the remembered route clears its entry; keeping it preserves it.
    expect(
      lastConnectedRoutesFromCatalog(
        setRoutesInCatalog(remembered, ENVIRONMENT_ID, [SSH_TARGET]),
      ).get(ENVIRONMENT_ID),
    ).toBe(SSH_TARGET.connectionId);
    expect(
      lastConnectedRoutesFromCatalog(
        setRoutesInCatalog(remembered, ENVIRONMENT_ID, [BEARER_TARGET]),
      ).get(ENVIRONMENT_ID),
    ).toBeUndefined();

    // Clearing explicitly or removing the environment forgets it.
    expect(
      lastConnectedRoutesFromCatalog(
        setLastConnectedRouteInCatalog(remembered, ENVIRONMENT_ID, null),
      ).get(ENVIRONMENT_ID),
    ).toBeUndefined();
    expect(
      lastConnectedRoutesFromCatalog(removeConnectionFromCatalog(remembered, ENVIRONMENT_ID)).get(
        ENVIRONMENT_ID,
      ),
    ).toBeUndefined();
  });
});
