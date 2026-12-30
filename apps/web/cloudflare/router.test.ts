import { promptLinkAppPath } from "@supaterm/shared/promptLinks";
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
const SAFARI = `${MAC} AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.0 Safari/605.1.15`;
const CHROME = `${MAC} AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Safari/537.36`;
const FIREFOX =
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 10.15; rv:146.0) Gecko/20100101 Firefox/146.0";
const ANDROID_CHROME =
  "Mozilla/5.0 (Linux; Android 15; Pixel 9) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Mobile Safari/537.36";

interface Browser {
  readonly userAgent: string;
  readonly maxTouchPoints?: number;
  readonly stored?: Map<string, string>;
  readonly getInstalledRelatedApps?: () => Promise<ReadonlyArray<unknown>>;
  /** The window loses focus before the page's timers run, as it does when Chrome asks or an app opens. */
  readonly appTakesFocus?: boolean;
  /** The person undoes the remembered choice before the page's timers run. */
  readonly forgets?: boolean;
}

/** Runs a page's script as a browser would, then lets its timers run. */
const runPageScript = async (link: string, browser: Browser) => {
  const { html } = await page(link.split("#")[0]!);
  const script = /<script>([\s\S]*)<\/script>/.exec(html)![1]!;
  const elements = new Map<string, Record<string, unknown>>(
    Array.from(html.matchAll(/ id="([^"]+)"/g), (match) => [match[1]!, {}]),
  );
  const element = (id: string) => {
    const found = elements.get(id);
    if (!found) throw new Error(`The page has no element with id ${id}.`);
    return found;
  };
  const stored = browser.stored ?? new Map<string, string>();
  const timers: Array<(() => void) | undefined> = [];
  const blurs: Array<() => void> = [];
  const { pathname, hash } = new URL(link);
  const location = {
    href: link,
    pathname,
    hash,
    replaced: undefined as string | undefined,
    replace(to: string) {
      this.replaced = to;
    },
  };
  new Function(
    "document",
    "location",
    "navigator",
    "window",
    "localStorage",
    "setTimeout",
    "clearTimeout",
    script,
  )(
    { getElementById: element, addEventListener: () => {} },
    location,
    browser,
    { addEventListener: (_: string, listener: () => void) => void blurs.push(listener) },
    {
      getItem: (key: string) => stored.get(key) ?? null,
      setItem: (key: string, value: string) => void stored.set(key, value),
      removeItem: (key: string) => void stored.delete(key),
    },
    (run: () => void) => timers.push(run) - 1,
    (timer: number | undefined) => void (timer === undefined || (timers[timer] = undefined)),
  );
  if (browser.appTakesFocus) for (const blur of blurs) blur();
  if (browser.forgets) (element("forget").onclick as () => void)();
  for (const run of timers) run?.();
  await Promise.resolve();
  return { element, location, stored };
};

const runPairingPage = async (navigator: { userAgent: string; maxTouchPoints: number }) =>
  (
    await runPageScript(
      "https://app.supaterm.com/pair?host=https%3A%2F%2Fdesktop.tailnet.ts.net%2F#token=pairing-token",
      navigator,
    )
  ).element("open").href as string;

const THREAD_PATH = "/env-1/mcp%3Alaunch%3Aabc";
const WEB_ORIGIN = "https://box.tailnet.ts.net:4433";
const THREAD_LINK = `https://app.supaterm.com${THREAD_PATH}#at=${WEB_ORIGIN}`;
const APP_LINK = `supaterm://threads${THREAD_PATH}?at=${encodeURIComponent(WEB_ORIGIN)}`;
const WEB_LINK = `${WEB_ORIGIN}${THREAD_PATH}`;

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
    "https://app.supaterm.com/pair#token=no-host",
  ])("sends %s to the website", async (link) => {
    const response = await router.fetch(new Request(link));
    expect(response.status).toBe(302);
    expect(response.headers.get("Location")).toBe("https://supaterm.com/");
  });

  it("answers Apple and Google that the apps may open thread links, without a redirect", async () => {
    const fetchJson = async (path: string) => {
      const response = await router.fetch(new Request(`https://app.supaterm.com${path}`));
      expect(response.status).toBe(200);
      expect(response.headers.get("Content-Type")).toBe("application/json");
      return response.json();
    };
    const [details] = (await fetchJson("/.well-known/apple-app-site-association")).applinks.details;
    expect(details.appIDs).toEqual(
      expect.arrayContaining([
        "9ZLSJ2GN2B.com.supaterm.mobile",
        "48P5P2982K.com.supaterm.mobile",
        "9ZLSJ2GN2B.com.supaterm.desktop",
        "48P5P2982K.com.supaterm.desktop",
      ]),
    );
    expect(details.components).toContainEqual({ "/": "/settings/*", exclude: true });
    expect(details.components.at(-1)).toEqual({ "/": "/?*/?*" });
    expect(await fetchJson("/.well-known/assetlinks.json")).toMatchObject([
      {
        relation: ["delegate_permission/common.handle_all_urls"],
        target: { namespace: "android_app", package_name: "com.supaterm.mobile" },
      },
    ]);
  });

  it("offers a thread in the app and at the web address its link names", async () => {
    expect(await page(THREAD_LINK.split("#")[0]!)).toMatchObject({
      title: "Open this thread",
      open: `supaterm://threads${THREAD_PATH}`,
    });
    const { element, location } = await runPageScript(THREAD_LINK, { userAgent: SAFARI });
    expect(element("open").href).toBe(APP_LINK);
    expect(promptLinkAppPath(APP_LINK)).toBe(promptLinkAppPath(THREAD_LINK));
    expect(element("web")).toMatchObject({ href: WEB_LINK, hidden: false });
    expect(element("server").textContent).toBe(`Server: ${WEB_ORIGIN}`);
    expect(location).toMatchObject({ href: THREAD_LINK, replaced: undefined });
  });

  it.each(["javascript:alert(1)", "https://app.supaterm.com"])(
    "offers no browser link for the forged address %s",
    async (at) => {
      const { element, location } = await runPageScript(
        `https://app.supaterm.com${THREAD_PATH}#at=${at}`,
        { userAgent: CHROME },
      );
      expect(element("open").href).toBe(`supaterm://threads${THREAD_PATH}`);
      expect(element("web").href).toBeUndefined();
      expect(location.replaced).toBeUndefined();
    },
  );

  it("goes to the browser by itself only after this browser remembered that for the server", async () => {
    const stored = new Map<string, string>();
    const first = await runPageScript(THREAD_LINK, { userAgent: FIREFOX, stored });
    expect(first.location).toMatchObject({ href: THREAD_LINK, replaced: undefined });
    first.element("remember-box").checked = true;
    (first.element("web").onclick as () => void)();

    expect(
      (await runPageScript(THREAD_LINK, { userAgent: FIREFOX, stored })).location.replaced,
    ).toBe(WEB_LINK);
    const otherServer = THREAD_LINK.replace("box.", "other.");
    expect(
      (await runPageScript(otherServer, { userAgent: FIREFOX, stored })).location.replaced,
    ).toBeUndefined();

    const forgotten = await runPageScript(THREAD_LINK, {
      userAgent: FIREFOX,
      stored,
      forgets: true,
    });
    expect(forgotten.location.replaced).toBeUndefined();
    expect(
      (await runPageScript(THREAD_LINK, { userAgent: FIREFOX, stored })).location.replaced,
    ).toBe(undefined);
  });

  it.each([
    [
      "Chromium tries the app and says so while something takes focus",
      { userAgent: CHROME, appTakesFocus: true },
      false,
      APP_LINK,
      "Opening Supaterm…",
    ],
    [
      "Chromium says the app did not open when nothing took focus",
      { userAgent: CHROME },
      false,
      APP_LINK,
      "Supaterm did not open. Choose below.",
    ],
    [
      "Safari waits for a click",
      { userAgent: SAFARI },
      false,
      THREAD_LINK,
      "Open it in the Supaterm app or in your browser.",
    ],
    [
      "a remembered app opens and never gives way to the browser",
      { userAgent: SAFARI },
      true,
      APP_LINK,
      "Supaterm did not open. Choose below.",
    ],
  ])("%s", async (_, browser, remembersApp, href, said) => {
    const stored = new Map(remembersApp ? [[`supaterm:thread-link:${WEB_ORIGIN}`, "app"]] : []);
    const { location, element } = await runPageScript(THREAD_LINK, { ...browser, stored });
    expect(location).toMatchObject({ href, replaced: undefined });
    expect(element("description").textContent).toBe(said);
  });

  it("gives Android Chrome a link that falls back to the web address when the app is missing", async () => {
    const { element } = await runPageScript(THREAD_LINK, {
      userAgent: ANDROID_CHROME,
      getInstalledRelatedApps: async () => [],
    });
    expect(element("open").href).toBe(
      `intent://threads${THREAD_PATH}?at=${encodeURIComponent(WEB_ORIGIN)}#Intent;scheme=supaterm;package=com.supaterm.mobile;S.browser_fallback_url=${encodeURIComponent(WEB_LINK)};end`,
    );
    expect(element("open").className).toBe("button");
    expect(element("web").className).toBe("button primary");
  });
});
