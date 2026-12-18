import { msg } from "gt-react-native";
import { marketingSiteUrl } from "../../../lib/marketingSite";

export const LEGAL_URL = marketingSiteUrl("legal");

export const LEGAL_DOCUMENTS = (
  [
    {
      slug: "privacy-policy",
      title: msg("Privacy Policy"),
      description: msg(
        "How Supaterm handles information, connected services, and your privacy choices.",
      ),
    },
    {
      slug: "terms-of-service",
      title: msg("Terms of Service"),
      description: msg(
        "The terms that govern your use of Supaterm and Supaterm-operated services.",
      ),
    },
    {
      slug: "security-policy",
      title: msg("Security Policy"),
      description: msg(
        "Our security practices, responsible disclosure process, and shared responsibilities.",
      ),
    },
  ] as const
).map((document) => ({ ...document, url: marketingSiteUrl(document.slug) }));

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

const LEGAL_INDEX = webDocumentIdentity(LEGAL_URL);
const DOCUMENTS_BY_URL = new Map(
  LEGAL_DOCUMENTS.map((document) => [webDocumentIdentity(document.url), document]),
);

export function isLegalIndexUrl(value: string): boolean {
  return webDocumentIdentity(value) === LEGAL_INDEX;
}

export function legalDocumentForUrl(value: string) {
  const identity = webDocumentIdentity(value);
  return identity === null ? undefined : DOCUMENTS_BY_URL.get(identity);
}

export function isLegalDocumentUrl(value: string): boolean {
  return isLegalIndexUrl(value) || legalDocumentForUrl(value) !== undefined;
}
