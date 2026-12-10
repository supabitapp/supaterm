import { promptLinkAppPath, promptLinkDeepLink } from "@supaterm/shared/promptLinks";
import { readPairingAppLink, resolveRemotePairingTarget } from "@supaterm/shared/remote";
import { describe, expect, it } from "vite-plus/test";

import router, { promptLinkTarget } from "./router";

const pageScript = async (response: Response) =>
  /<script>([\s\S]*)<\/script>/.exec(await response.text())![1]!;

const runPage = (script: string, href: string) => {
  const anchor = { href: "" };
  const location = { href, replace: (to: string) => (location.replaced = to), replaced: "" };
  new Function("document", "location", script)({ getElementById: () => anchor }, location);
  return { anchor: anchor.href, replaced: location.replaced };
};

describe("app.supaterm.com link forwarding", () => {
  it.each([
    "https://app.supaterm.com/new?prompt=Fix%20the%20build&repo=owner/name",
    "https://app.supaterm.com/new/?pr=owner/name/123&prompt=go",
    "https://app.supaterm.com/env-1/thread-1?prompt=go",
  ])("opens %s in the app as the desktop would", async (link) => {
    const expected = promptLinkDeepLink(promptLinkAppPath(link)!);
    expect(promptLinkTarget(new URL(link))).toBe(expected);
    const response = await router.fetch(new Request(link));
    expect(response.headers.get("Content-Type")).toBe("text/html; charset=utf-8");
    expect(runPage(await pageScript(response), link)).toEqual({
      anchor: expected,
      replaced: expected,
    });
  });

  it("hands a pairing link and its fragment token to the app", async () => {
    const link =
      "https://app.supaterm.com/pair?host=https%3A%2F%2Fdesktop.tailnet.ts.net%2F#token=pairing-token";
    const { replaced } = runPage(await pageScript(await router.fetch(new Request(link))), link);
    expect(resolveRemotePairingTarget({ pairingUrl: readPairingAppLink(replaced)! })).toMatchObject(
      { credential: "pairing-token", httpBaseUrl: "https://desktop.tailnet.ts.net/" },
    );
  });

  it.each([
    "https://app.supaterm.com/",
    "https://app.supaterm.com/settings/general",
    "https://app.supaterm.com/env-1/thread-1",
    "https://app.supaterm.com/pair#token=no-host",
  ])("sends %s to the website", async (link) => {
    const response = await router.fetch(new Request(link));
    expect(response.status).toBe(302);
    expect(response.headers.get("Location")).toBe("https://supaterm.com/");
  });
});
