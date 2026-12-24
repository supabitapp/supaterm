/**
 * The server's `IssueTrackerHost`: standalone tracker credentials out of the secret store, one
 * per tracker account. The first account's name is stable across releases so a saved key
 * survives upgrades.
 *
 * @module issue/IssueTrackerHostLive
 */
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import type { IssueTrackerAccountId, IssueTrackerKind } from "@supaterm/contracts/issue";
import { SettingsSecretValue } from "@supaterm/contracts/settingsSecretValue";
import {
  IssueTrackerError,
  type IssueTrackerCredential,
} from "@supaterm/source-control-core/server/IssueTracker";
import * as IssueTrackerHost from "@supaterm/source-control-core/server/IssueTrackerHost";

import * as SecretResolver from "@supaterm/secret-provider-core/server/SecretResolver";
import { requireSettingsSecret } from "../secrets/settingsSecretValue.ts";
import * as ServerSecretStore from "../auth/ServerSecretStore.ts";

export function issueTrackerSecretName(
  tracker: IssueTrackerKind,
  accountId: IssueTrackerAccountId | null = null,
): string {
  const kind = Buffer.from(tracker, "utf8").toString("base64url");
  return accountId === null
    ? `issue-tracker-${kind}-token`
    : `issue-tracker-${kind}-account-${accountId}-token`;
}

const StoredCredential = Schema.fromJsonString(
  Schema.Struct({
    token: SettingsSecretValue,
    fields: Schema.Record(Schema.String, Schema.String),
  }),
);
export type StoredIssueTrackerCredential = typeof StoredCredential.Type;
const decodeStored = Schema.decodeUnknownOption(StoredCredential);
const encodeStored = Schema.encodeSync(StoredCredential);
const decoder = new TextDecoder();
const encoder = new TextEncoder();

/**
 * A key alone is stored as itself, which is how Linear's was saved before trackers had fields;
 * one with fields is stored as JSON, which no API key reads as.
 */
export function encodeIssueTrackerCredential(credential: StoredIssueTrackerCredential): Uint8Array {
  return encoder.encode(
    typeof credential.token === "string" &&
      !credential.token.startsWith("{") &&
      Object.keys(credential.fields).length === 0
      ? credential.token
      : encodeStored(credential),
  );
}

export function decodeIssueTrackerCredential(bytes: Uint8Array): StoredIssueTrackerCredential {
  const text = decoder.decode(bytes);
  return Option.getOrElse(decodeStored(text), () => ({ token: text, fields: {} }));
}

export const resolveIssueTrackerCredential = Effect.fn("IssueTrackerHost.resolveCredential")(
  function* (
    resolver: SecretResolver.SecretResolver["Service"],
    tracker: IssueTrackerKind,
    stored: StoredIssueTrackerCredential,
  ): Effect.fn.Return<IssueTrackerCredential, IssueTrackerError> {
    const token = yield* requireSettingsSecret(resolver, stored.token).pipe(
      Effect.mapError(
        (cause) =>
          new IssueTrackerError({
            tracker,
            operation: "readCredential",
            reason: "unauthenticated",
            detail: cause.message,
            cause,
          }),
      ),
    );
    return { token, fields: stored.fields };
  },
);

const make = Effect.gen(function* () {
  const resolver = yield* SecretResolver.SecretResolver;
  const secrets = yield* ServerSecretStore.ServerSecretStore;
  return IssueTrackerHost.IssueTrackerHost.of({
    credentials: {
      get: (tracker) =>
        Effect.flatMap(IssueTrackerHost.IssueTrackerAccount, (accountId) =>
          secrets.get(issueTrackerSecretName(tracker, accountId)),
        ).pipe(
          Effect.mapError(
            (cause) =>
              new IssueTrackerError({
                tracker,
                operation: "readCredential",
                reason: "failed",
                detail: "The stored credential could not be read.",
                cause,
              }),
          ),
          Effect.flatMap(
            Option.match({
              onNone: () => Effect.succeed(Option.none<IssueTrackerCredential>()),
              onSome: (bytes) =>
                resolveIssueTrackerCredential(
                  resolver,
                  tracker,
                  decodeIssueTrackerCredential(bytes),
                ).pipe(Effect.asSome),
            }),
          ),
        ),
    },
  });
});

export const layer = Layer.effect(IssueTrackerHost.IssueTrackerHost, make);
