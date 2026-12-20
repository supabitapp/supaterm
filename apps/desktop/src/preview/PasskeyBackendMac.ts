import type { CreateCredentialErrorResult, GetCredentialErrorResult } from "electron-webauthn";
import { getPublicSuffix } from "tldts";

import type { PasskeyBackend, PasskeyCeremonyContext } from "./PasskeyBackend.ts";
import { authenticatorDataFromAttestation } from "./PasskeyAttestation.ts";
import type { PasskeyCeremonyResult } from "./PasskeyBridge.ts";

const ES256 = -7;

const isPublicSuffix = (domain: string) =>
  domain !== "localhost" && getPublicSuffix(domain, { allowPrivateDomains: true }) === domain;

const nativeOptions = async (context: PasskeyCeremonyContext) => ({
  webauthn: await import("electron-webauthn").catch(() => undefined),
  options: {
    signal: context.signal,
    currentOrigin: context.origin,
    topFrameOrigin: context.origin,
    nativeWindowHandle: context.nativeWindowHandle,
    isPublicSuffix,
  },
});

const nativeFailure = (
  result: CreateCredentialErrorResult | GetCredentialErrorResult,
): PasskeyCeremonyResult =>
  result.errorObject?.message ===
  "electron-webauthn is only available on macOS. Install @electron-webauthn/macos on Darwin hosts."
    ? { useBrowser: true }
    : { success: false, error: result.error };

const isBufferSource = (value: unknown): value is BufferSource =>
  value instanceof ArrayBuffer || ArrayBuffer.isView(value);

const toBase64Url = (value: BufferSource) =>
  Buffer.from(
    ArrayBuffer.isView(value)
      ? new Uint8Array(value.buffer, value.byteOffset, value.byteLength)
      : new Uint8Array(value),
  ).toString("base64url");

export const macPasskeyBackend: PasskeyBackend = {
  create: async (publicKey, context): Promise<PasskeyCeremonyResult> => {
    const params: unknown = publicKey.pubKeyCredParams;
    if (params !== undefined && !Array.isArray(params))
      return { success: false, error: "TypeError" };
    const allowsEs256 =
      params === undefined ||
      params.length === 0 ||
      params.some(
        (param: unknown) =>
          typeof param === "object" &&
          param !== null &&
          "type" in param &&
          param.type === "public-key" &&
          "alg" in param &&
          param.alg === ES256,
      );
    if (!allowsEs256) return { success: false, error: "NotSupportedError" };
    const { webauthn, options } = await nativeOptions(context);
    if (!webauthn) return { useBrowser: true };
    const { user } = publicKey;
    const result = await webauthn.createCredential(
      {
        ...publicKey,
        user: user?.displayName === "" ? { ...user, displayName: user.name } : user,
        pubKeyCredParams: [{ type: "public-key", alg: ES256 }],
      },
      options,
    );
    if (!result.success) return nativeFailure(result);
    const authData = authenticatorDataFromAttestation(
      Buffer.from(result.data.attestationObject, "base64url"),
    );
    if (!authData) return { success: false, error: "NotAllowedError" };
    return {
      success: true,
      data: {
        ...result.data,
        authData: Buffer.from(authData).toString("base64url"),
        transports: [],
      },
    };
  },
  get: async (publicKey, context): Promise<PasskeyCeremonyResult> => {
    const { webauthn, options } = await nativeOptions(context);
    if (!webauthn) return { useBrowser: true };
    const credentials = publicKey.allowCredentials ?? [];
    if (!Array.isArray(credentials)) return { success: false, error: "TypeError" };
    const allowed = credentials
      .filter((credential) => credential?.type === "public-key" && isBufferSource(credential.id))
      .map((credential) => toBase64Url(credential.id));
    if (credentials.length && !allowed.length) return { success: false, error: "NotAllowedError" };
    const result = await webauthn.getCredential(
      { ...publicKey, rpId: publicKey.rpId ?? new URL(context.origin).hostname },
      options,
    );
    if (!result.success) return nativeFailure(result);
    if (allowed.length > 0 && !allowed.includes(result.data.credentialId)) {
      return { success: false, error: "NotAllowedError" };
    }
    return result;
  },
};
