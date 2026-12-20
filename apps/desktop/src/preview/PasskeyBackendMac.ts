import { getPublicSuffix } from "tldts";

import type { PasskeyBackend, PasskeyCeremonyContext } from "./PasskeyBackend.ts";
import { authenticatorDataFromAttestation } from "./PasskeyAttestation.ts";
import type { PasskeyCeremonyResult } from "./PasskeyBridge.ts";

const ES256 = -7;

const isPublicSuffix = (domain: string) =>
  domain !== "localhost" && getPublicSuffix(domain, { allowPrivateDomains: true }) === domain;

const nativeOptions = async (context: PasskeyCeremonyContext) => ({
  webauthn: await import("electron-webauthn"),
  options: {
    signal: context.signal,
    currentOrigin: context.origin,
    topFrameOrigin: context.origin,
    nativeWindowHandle: context.nativeWindowHandle,
    isPublicSuffix,
  },
});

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
    const result = await webauthn.createCredential(
      { ...publicKey, pubKeyCredParams: [{ type: "public-key", alg: ES256 }] },
      options,
    );
    if (!result.success) return { success: false, error: result.error };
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
    if (!result.success) return { success: false, error: result.error };
    if (allowed.length > 0 && !allowed.includes(result.data.credentialId)) {
      return { success: false, error: "NotAllowedError" };
    }
    return result;
  },
};
