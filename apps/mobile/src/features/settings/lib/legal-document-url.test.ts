import { describe, expect, it } from "vite-plus/test";

import { isLegalDocumentUrl, LEGAL_URL, legalDocumentForUrl } from "./legal-document-url";

describe("legal document links", () => {
  it("recognizes a linked policy by its site and path, even at a section anchor", () => {
    const link = new URL("security-policy/#reporting", LEGAL_URL);
    expect(legalDocumentForUrl(link.href)?.slug).toBe("security-policy");

    link.hostname = "example.invalid";
    expect(isLegalDocumentUrl(link.href)).toBe(false);
  });

  it("rejects a legal index outside the configured site", () => {
    expect(isLegalDocumentUrl("https://example.com/legal")).toBe(false);
  });
});
