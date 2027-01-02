// oxlint-disable-next-line effecttsgo/node-builtin-import -- AES-GCM uses the native cipher and authentication tag APIs.
import * as NodeCrypto from "node:crypto";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";

import type { PayloadSigner } from "../auth/PayloadSigner.ts";

const CIPHER = "aes-256-gcm";
const NONCE_BYTES = 12;
const TAG_BYTES = 16;

/**
 * History cursors name the row a page ends at, which can be one a guest does not see, so a guest
 * gets them sealed for its share. The same position always seals to the same text, as clients
 * compare cursors to see whether a page advanced.
 */
export function makeGuestCursors<E>(signer: PayloadSigner<E>) {
  const bytes = (payload: string) =>
    signer.sign(payload).pipe(Effect.map((signed) => Buffer.from(signed, "base64url")));
  const key = bytes("guest-cursor-key");

  const seal = Effect.fn("guestCursors.seal")(function* (shareId: string, cursor: string) {
    const nonce = (yield* bytes(`guest-cursor:${shareId}:${cursor}`)).subarray(0, NONCE_BYTES);
    const cipher = NodeCrypto.createCipheriv(CIPHER, yield* key, nonce);
    cipher.setAAD(Buffer.from(shareId));
    return Buffer.concat([
      nonce,
      cipher.update(cursor, "utf8"),
      cipher.final(),
      cipher.getAuthTag(),
    ]).toString("base64url");
  });

  const open = Effect.fn("guestCursors.open")(function* (shareId: string, sealed: string) {
    const secret = yield* key;
    return Option.liftThrowable(() => {
      const data = Buffer.from(sealed, "base64url");
      const decipher = NodeCrypto.createDecipheriv(CIPHER, secret, data.subarray(0, NONCE_BYTES), {
        authTagLength: TAG_BYTES,
      });
      decipher.setAAD(Buffer.from(shareId));
      decipher.setAuthTag(data.subarray(-TAG_BYTES));
      return (
        decipher.update(data.subarray(NONCE_BYTES, -TAG_BYTES), undefined, "utf8") +
        decipher.final("utf8")
      );
    })();
  });

  return { seal, open };
}
