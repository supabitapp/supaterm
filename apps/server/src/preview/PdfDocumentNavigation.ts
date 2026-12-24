import * as Function from "effect/Function";
import type { CDPSession } from "playwright-core";
import { rawAsset } from "../rawAsset.ts";

const pdfDocumentTemplate = rawAsset("preview/pdfDocument.raw.html");

const escapeHtml = (value: string) =>
  value.replaceAll("&", "&amp;").replaceAll('"', "&quot;").replaceAll("<", "&lt;");

export const isPdfAssetUrl = (url: string) => {
  const { pathname } = new URL(url);
  return pathname.startsWith("/api/assets/") && /\.pdf$/i.test(pathname);
};

/**
 * A session has one `Fetch.enable`, so HTTP auth challenges share it. Chromium
 * raises `Fetch.authRequired` only for requests a pattern intercepts.
 */
export async function installPdfDocumentNavigation(
  cdp: CDPSession,
  { handleAuthRequests }: { readonly handleAuthRequests: boolean },
) {
  const nativeViewer = await cdp.send("Runtime.evaluate", {
    expression: "navigator.pdfViewerEnabled",
    returnByValue: true,
  });
  const interceptPdfs = nativeViewer.result?.value !== true;
  if (!interceptPdfs && !handleAuthRequests) return;
  const { frameTree } = await cdp.send("Page.getFrameTree");

  cdp.on("Fetch.requestPaused", (event) => {
    const { requestId, request, frameId } = event;
    const proceed = () => cdp.send("Fetch.continueRequest", { requestId });
    void (async () => {
      if (
        !interceptPdfs ||
        request.method !== "GET" ||
        frameId !== frameTree.frame.id ||
        !isPdfAssetUrl(request.url)
      ) {
        await proceed();
        return;
      }
      const status = event.responseStatusCode;
      if (status === undefined || (status >= 300 && status < 400)) {
        await proceed();
        return;
      }
      const contentType = event.responseHeaders
        ?.find((header) => header.name.toLowerCase() === "content-type")
        ?.value.split(";", 1)[0]
        ?.trim()
        .toLowerCase();
      if (status < 200 || status >= 300 || contentType !== "application/pdf") {
        await cdp.send("Fetch.failRequest", { requestId, errorReason: "Failed" });
        return;
      }
      const name = escapeHtml(
        decodeURIComponent(new URL(request.url).pathname.split("/").at(-1) ?? "PDF"),
      );
      await cdp.send("Fetch.fulfillRequest", {
        requestId,
        responseCode: 200,
        responseHeaders: [
          { name: "Content-Type", value: "text/html; charset=utf-8" },
          { name: "Cache-Control", value: "no-store" },
          { name: "Content-Security-Policy", value: "default-src 'none'; sandbox" },
          { name: "X-Content-Type-Options", value: "nosniff" },
        ],
        body: Buffer.from(pdfDocumentTemplate.replaceAll("__name__", () => name)).toString(
          "base64",
        ),
      });
    })().catch(() => proceed().catch(Function.constVoid));
  });

  await cdp.send("Fetch.enable", {
    patterns: [
      ...(interceptPdfs
        ? [
            {
              urlPattern: "*/api/assets/*",
              resourceType: "Document",
              requestStage: "Response",
            } as const,
          ]
        : []),
      ...(handleAuthRequests
        ? [{ urlPattern: "*", resourceType: "Document", requestStage: "Request" } as const]
        : []),
    ],
    handleAuthRequests,
  });
}
