import { marketingSiteUrl } from "../../../lib/marketingSite";

const PRIVACY_POLICY_URL = marketingSiteUrl("privacy-policy");
const SECURITY_POLICY_URL = marketingSiteUrl("security-policy");
const TERMS_OF_SERVICE_URL = marketingSiteUrl("terms-of-service");
export const LEGAL_URL = marketingSiteUrl("legal");

const ALLOWED_LEGAL_DOCUMENT_URLS = [
  LEGAL_URL,
  PRIVACY_POLICY_URL,
  TERMS_OF_SERVICE_URL,
  SECURITY_POLICY_URL,
] as const;

function webDocumentIdentity(value: string): string | null {
  try {
    const url = new URL(value);
    if (url.protocol !== "https:" && url.protocol !== "http:") return null;

    const pathname = url.pathname.replace(/\/+$/, "") || "/";
    return `${url.origin}${pathname}`;
  } catch {
    return null;
  }
}

const ALLOWED_LEGAL_DOCUMENT_IDENTITIES = new Set(
  ALLOWED_LEGAL_DOCUMENT_URLS.flatMap((url) => {
    const value = webDocumentIdentity(url);
    return value === null ? [] : [value];
  }),
);

export function isLegalDocumentUrl(value: string): boolean {
  const identity = webDocumentIdentity(value);
  return identity !== null && ALLOWED_LEGAL_DOCUMENT_IDENTITIES.has(identity);
}
