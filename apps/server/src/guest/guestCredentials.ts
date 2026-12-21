import { GuestShareId, ThreadId } from "@supaterm/contracts";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { base64UrlDecodeUtf8, base64UrlEncode, timingSafeEqualBase64Url } from "../auth/utils.ts";
import * as PayloadSigner from "../auth/PayloadSigner.ts";
import { OrchestratorV2 } from "../orchestration-v2/Orchestrator.ts";

export interface GuestIdentity {
  readonly threadId: ThreadId;
  readonly shareId: GuestShareId;
  readonly endpointId?: string;
}

export type GuestPeer = Required<GuestIdentity>;
export type GuestSession = string | GuestPeer;

const SIGNING_SECRET_NAME = "guest-share-signing-key";
const INVITE_SIGNATURE_BYTES = 16;

const SessionClaims = Schema.Struct({
  kind: Schema.Literal("session"),
  threadId: ThreadId,
  shareId: GuestShareId,
});
type SessionClaims = typeof SessionClaims.Type;
const decodeSessionClaims = Schema.decodeUnknownOption(Schema.fromJsonString(SessionClaims));

export const makeGuestCredentials = Effect.gen(function* () {
  const orchestrator = yield* OrchestratorV2;
  const signer = yield* PayloadSigner.make(SIGNING_SECRET_NAME);
  /** A truncated HMAC keeps invite links short. 128 bits is still far beyond guessing range. */
  const inviteSignature = (shareId: string) =>
    signer.sign(`guest-invite:${shareId}`).pipe(
      Effect.orDie,
      Effect.map((signature) =>
        base64UrlEncode(Buffer.from(signature, "base64url").subarray(0, INVITE_SIGNATURE_BYTES)),
      ),
    );

  // Tokens are derived from the share id, so nothing secret is stored and replacing or closing
  // the share in the thread projection revokes every token for it. An invite is
  // `<shareId>.<signature>` and the thread is looked up by share id; a session token carries
  // signed claims.
  const signInvite = (shareId: GuestShareId) =>
    inviteSignature(shareId).pipe(Effect.map((signature) => `${shareId}.${signature}`));
  const signSession = (claims: SessionClaims) => {
    const payload = base64UrlEncode(JSON.stringify(claims));
    return signer.sign(payload).pipe(
      Effect.orDie,
      Effect.map((signature) => `${payload}.${signature}`),
    );
  };
  const splitToken = (token: string) => {
    const [payload, signature, extra] = token.split(".");
    return payload && signature && extra === undefined ? { payload, signature } : null;
  };
  const verifyInvite = Effect.fn("GuestShareService.verifyInvite")(function* (token: string) {
    const parts = splitToken(token);
    if (parts === null) return null;
    const expected = yield* inviteSignature(parts.payload);
    if (!timingSafeEqualBase64Url(parts.signature, expected)) {
      return null;
    }
    const shareId = GuestShareId.make(parts.payload);
    const threadId = yield* orchestrator.findGuestShareThreadId(shareId);
    return threadId === null ? null : { threadId, shareId };
  });
  // Untraced: runs on every guest request, like the Effect.map it replaced.
  const sessionIdentity = Effect.fnUntraced(function* (
    session: GuestSession,
  ): Effect.fn.Return<GuestIdentity | null> {
    if (typeof session !== "string") return session;
    const parts = splitToken(session);
    if (parts === null) return null;
    if (!(yield* signer.verify(parts.payload, parts.signature).pipe(Effect.orDie))) {
      return null;
    }
    return Option.getOrNull(decodeSessionClaims(base64UrlDecodeUtf8(parts.payload)));
  });

  const keyFor = (id: GuestShareId) =>
    signer.sign(`guest-endpoint-v1:${id}`).pipe(
      Effect.orDie,
      Effect.map((value) => Buffer.from(value, "base64url").toString("hex")),
    );
  return { signInvite, signSession, sessionIdentity, verifyInvite, keyFor };
});
