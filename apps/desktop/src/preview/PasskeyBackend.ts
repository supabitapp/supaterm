import type { PasskeyCeremonyResult } from "./PasskeyBridge.ts";

export interface PasskeyCeremonyContext {
  readonly origin: string;
  readonly signal: AbortSignal;
  readonly nativeWindowHandle: Buffer;
}

export interface PasskeyBackend {
  readonly create: (
    publicKey: PublicKeyCredentialCreationOptions,
    context: PasskeyCeremonyContext,
  ) => Promise<PasskeyCeremonyResult>;
  readonly get: (
    publicKey: PublicKeyCredentialRequestOptions,
    context: PasskeyCeremonyContext,
  ) => Promise<PasskeyCeremonyResult>;
}
