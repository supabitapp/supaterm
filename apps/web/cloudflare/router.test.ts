import { readPairingAppLink, resolveRemotePairingTarget } from "@supaterm/shared/remote";
import { describe, expect, it } from "vite-plus/test";

import router from "./router";

const page = async (link: string) => {
  const html = await (await router.fetch(new Request(link))).text();
  const decode = (value: string | undefined) =>
    value?.replace(/&#(\d+);/g, (_, code: string) => String.fromCharCode(Number(code)));
  return {
    html,
    title: /<h1 id="title">([^<]*)<\/h1>/.exec(html)?.[1],
    prompt: decode(/<pre>([\s\S]*?)<\/pre>/.exec(html)?.[1]),
    details: decode(/<p class="details">([^<]*)<\/p>/.exec(html)?.[1]),
    open: decode(/id="open" class="[^"]*" href="([^"]*)"/.exec(html)?.[1]),
  };
};

const MAC = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)";

const runPairingPage = async (navigator: { userAgent: string; maxTouchPoints: number }) => {
  const link =
    "https://app.supaterm.com/pair?host=https%3A%2F%2Fdesktop.tailnet.ts.net%2F#token=pairing-token";
  const { html } = await page(link.split("#")[0]!);
  const script = /<script>([\s\S]*)<\/script>/.exec(html)![1]!;
  const elements = new Map<string, Record<string, unknown>>();
  const document = {
    getElementById: (id: string) => elements.get(id) ?? elements.set(id, {}).get(id),
  };
  new Function("document", "location", "navigator", script)(document, { href: link }, navigator);
  return elements.get("open")?.href as string;
};

describe("app.supaterm.com link forwarding", () => {
  it.each([
    [
      "https://app.supaterm.com/new?prompt=Fix%20the%20build&repo=owner/name&provider=codex&model=gpt-5.5",
      "Fix the build",
      "Repository owner/name · Model codex gpt-5.5",
      "supaterm://new?prompt=Fix%20the%20build&repo=owner/name&provider=codex&model=gpt-5.5",
    ],
    [
      "https://app.supaterm.com/new/?pr=owner/name/123&prompt=go",
      "go",
      "Pull request owner/name#123",
      "supaterm://new?pr=owner/name/123&prompt=go",
    ],
    [
      "https://app.supaterm.com/env-1/thread-1?prompt=go",
      "go",
      "Opens one of your threads.",
      "supaterm://threads/env-1/thread-1?prompt=go",
    ],
    [
      "https://app.supaterm.com/newton/thread-1?prompt=go",
      "go",
      "Opens one of your threads.",
      "supaterm://threads/newton/thread-1?prompt=go",
    ],
  ])("shows %s before opening it in the app", async (link, prompt, details, open) => {
    expect(await page(link)).toMatchObject({ title: "Open this prompt", prompt, details, open });
  });

  it("shows markup in a prompt as text", async () => {
    const { html, prompt } = await page(
      "https://app.supaterm.com/new?prompt=%3C/pre%3E%3Cscript%3Ealert(1)%3C/script%3E",
    );
    expect(prompt).toBe("</pre><script>alert(1)</script>");
    expect(html).not.toContain("<script>");
  });

  it("removes hidden characters and warns about them", async () => {
    const { html, prompt } = await page(
      "https://app.supaterm.com/new?prompt=Fix%E2%80%8B%E2%80%8Bthe%20build",
    );
    expect(prompt).toBe("Fixthe build");
    expect(html).toContain("Supaterm removed 2 hidden characters.");
  });

  it.each([
    ["https://app.supaterm.com/new?prompt=%E2%80%8B", "only hidden characters"],
    [`https://app.supaterm.com/new?prompt=${"a".repeat(8_001)}`, "longer than 8,000 characters"],
    ["https://app.supaterm.com/new", "This link has no prompt."],
  ])("refuses %s without an app link", async (link, message) => {
    const { html, title, open } = await page(link);
    expect(title).toBe("Could not open the link");
    expect(html).toContain(message);
    expect(open).toBeUndefined();
  });

  it("hands a pairing link and its fragment token to the desktop app", async () => {
    const open = await runPairingPage({ userAgent: MAC, maxTouchPoints: 0 });
    expect(resolveRemotePairingTarget({ pairingUrl: readPairingAppLink(open)! })).toMatchObject({
      credential: "pairing-token",
      httpBaseUrl: "https://desktop.tailnet.ts.net/",
    });
  });

  it.each([
    ["an iPhone", "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X)", 5],
    ["an Android phone", "Mozilla/5.0 (Linux; Android 15; Pixel 9)", 5],
    ["an iPad asking for desktop sites", MAC, 5],
  ])(
    "sends %s to Connect an environment to paste the pairing link",
    async (_, userAgent, maxTouchPoints) => {
      expect(await runPairingPage({ userAgent, maxTouchPoints })).toBe(
        "supaterm://connections/new",
      );
    },
  );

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
