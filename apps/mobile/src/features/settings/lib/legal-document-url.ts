import { msg } from "gt-react-native";
import { marketingSiteUrl } from "../../../lib/marketingSite";

export const LEGAL_URL = marketingSiteUrl("legal");

export const LEGAL_DOCUMENTS = [
  {
    url: marketingSiteUrl("privacy-policy"),
    title: msg("Privacy Policy"),
    description: msg(
      "How Supaterm handles information, connected services, and your privacy choices.",
    ),
  },
  {
    url: marketingSiteUrl("terms-of-service"),
    title: msg("Terms of Service"),
    description: msg("The terms that govern your use of Supaterm and Supaterm-operated services."),
  },
  {
    url: marketingSiteUrl("security-policy"),
    title: msg("Security Policy"),
    description: msg(
      "Our security practices, responsible disclosure process, and shared responsibilities.",
    ),
  },
] as const;

const ALLOWED_LEGAL_DOCUMENT_URLS = [LEGAL_URL, ...LEGAL_DOCUMENTS.map(({ url }) => url)];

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

export function isLegalIndexUrl(value: string): boolean {
  return webDocumentIdentity(value) === webDocumentIdentity(LEGAL_URL);
}

export function isLegalDocumentUrl(value: string): boolean {
  const identity = webDocumentIdentity(value);
  return identity !== null && ALLOWED_LEGAL_DOCUMENT_IDENTITIES.has(identity);
}
