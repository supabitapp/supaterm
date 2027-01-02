import type { IrohRelayUrls } from "@supaterm/contracts/relay";
import {
  buildPairingUrl,
  getPairingTokenFromUrl,
  readHostedPairingRequest,
  type PairingFleetHint,
  readPairingAppLink,
  resolveRemotePairingTarget,
} from "@supaterm/shared/remote";

export interface RemotePairingForm {
  readonly host: string;
  readonly pairingCode: string;
  readonly pairingUrl: string;
}

export const emptyRemotePairingForm: RemotePairingForm = {
  host: "",
  pairingCode: "",
  pairingUrl: "",
};

export type InvitationInput = string | RemotePairingForm;

export function parsePairingUrlFields(
  input: InvitationInput,
  baseUrl: string,
): RemotePairingForm | null {
  if (typeof input !== "string") return input;
  const trimmed = readPairingAppLink(input.trim()) ?? input.trim();
  if (!trimmed) return null;
  try {
    const urlLikeInput =
      /^[a-zA-Z][a-zA-Z\d+.-]*:\/\//u.test(trimmed) || trimmed.startsWith("//")
        ? trimmed
        : `https://${trimmed}`;
    const url = new URL(urlLikeInput, baseUrl);
    const hosted = readHostedPairingRequest(url);
    const pairingCode = hosted?.token ?? getPairingTokenFromUrl(url);
    return pairingCode
      ? {
          host: hosted?.host ?? url.origin,
          pairingCode,
          pairingUrl: url.toString(),
        }
      : null;
  } catch {
    return null;
  }
}

/** The fleet a pasted invitation is for. Words say only once they have been joined. */
export function invitationFleet(input: InvitationInput): PairingFleetHint | undefined {
  if (typeof input === "string" || !input.pairingUrl) return undefined;
  try {
    return resolveRemotePairingTarget({ pairingUrl: input.pairingUrl }).fleet;
  } catch {
    return undefined;
  }
}

export function updateRemotePairingHost(
  form: RemotePairingForm,
  host: string,
  baseUrl: string,
): RemotePairingForm {
  return parsePairingUrlFields(host, baseUrl) ?? { ...form, host, pairingUrl: "" };
}

export function updateRemotePairingCode(
  form: RemotePairingForm,
  pairingCode: string,
  baseUrl: string,
): RemotePairingForm {
  return parsePairingUrlFields(pairingCode, baseUrl) ?? { ...form, pairingCode, pairingUrl: "" };
}

export function resolveRemotePairingForm(form: RemotePairingForm, irohRelayUrls?: IrohRelayUrls) {
  const host = form.host.trim();
  const pairingCode = form.pairingCode.trim();
  if (!host) throw new Error("Enter a backend host.");
  if (!pairingCode) throw new Error("Enter a pairing code.");
  const pairingUrl =
    form.pairingUrl ||
    (irohRelayUrls ? buildPairingUrl(host, pairingCode, { irohRelayUrls }) : undefined);
  return { host, pairingCode, ...(pairingUrl ? { pairingUrl } : {}) };
}
