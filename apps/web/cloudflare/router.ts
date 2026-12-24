import {
  NON_THREAD_SEGMENTS,
  PROMPT_LINK_ORIGIN,
  THREAD_LINK_WEB_ORIGIN_PARAM,
  parseNewThreadLink,
  parseThreadLinkPrompt,
  promptLinkAppPath,
  promptLinkDeepLink,
  promptLinkRepositoryName,
  type LinkedPrompt,
  type PromptLinkRepository,
  type PromptLinkSourceControl,
} from "@supaterm/shared/promptLinks";

const SITE_URL = "https://supaterm.com/";
const ANDROID_PACKAGE = "com.supaterm.mobile";
// Either team may sign a release (docs/operations/03_release.md), so the apps of both are named.
const APPLE_TEAMS = ["9ZLSJ2GN2B", "48P5P2982K"];
const APPLE_BUNDLES = ["com.supaterm.mobile", "com.supaterm.desktop"];
// Play App Signing's certificate, which signs what phones install, not the upload key.
const ANDROID_FINGERPRINT =
  "B8:93:89:BC:21:EE:5E:3F:60:0C:EB:CC:15:63:60:E9:9F:D9:60:50:B3:9F:B2:BE:07:ED:AC:EA:91:E6:A4:6F";

const json = (type: string, body: unknown) => ({ type, body: JSON.stringify(body) });

// Apple and Google fetch the two association files themselves and refuse a redirect.
const FILES: Readonly<Record<string, { readonly type: string; readonly body: string }>> = {
  "/.well-known/apple-app-site-association": json("application/json", {
    applinks: {
      details: [
        {
          appIDs: APPLE_BUNDLES.flatMap((bundle) => APPLE_TEAMS.map((team) => `${team}.${bundle}`)),
          components: [
            ...[...NON_THREAD_SEGMENTS].map((segment) => ({ "/": `/${segment}/*`, exclude: true })),
            { "/": "/?*/?*" },
          ],
        },
      ],
    },
  }),
  "/.well-known/assetlinks.json": json("application/json", [
    {
      relation: ["delegate_permission/common.handle_all_urls"],
      target: {
        namespace: "android_app",
        package_name: ANDROID_PACKAGE,
        sha256_cert_fingerprints: [ANDROID_FINGERPRINT],
      },
    },
  ]),
  "/manifest.webmanifest": json("application/manifest+json", {
    name: "Supaterm",
    related_applications: [{ platform: "play", id: ANDROID_PACKAGE }],
  }),
};

// The app checks the host against the source control it knows. Here any host is shown.
const anyHostRepository = (value: string): PromptLinkRepository | null => {
  const url = URL.canParse(value) ? new URL(value) : null;
  const path = url?.pathname.replace(/^\/+|\/+$/g, "").replace(/\.git$/, "");
  return url && path ? { host: url.host.toLowerCase(), path, url: `${url.origin}/${path}` } : null;
};

const sourceControl: PromptLinkSourceControl = {
  repository: anyHostRepository,
  pullRequest: (value) => {
    const match = /^(.+?)\/(?:-\/)?(?:pull|pulls|merge_requests|pull-requests)\/(\d+)\b/.exec(
      value.trim(),
    );
    const repository = match?.[1] ? anyHostRepository(match[1]) : null;
    return repository && match?.[2] ? { repository, number: Number(match[2]), url: value } : null;
  },
};

const escapeHtml = (value: string) =>
  value.replace(/[&<>"']/g, (character) => `&#${character.charCodeAt(0)};`);

type Page =
  | {
      readonly kind: "prompt";
      readonly target: string;
      readonly prompt: LinkedPrompt | null;
      readonly details: string;
    }
  | { readonly kind: "thread"; readonly target: string }
  | { readonly kind: "pairing" }
  | { readonly kind: "error"; readonly message: string };

function linkPage(url: URL): Page | null {
  const appPath = promptLinkAppPath(`${PROMPT_LINK_ORIGIN}${url.pathname}${url.search}`);
  if (appPath === null) return null;
  const target = promptLinkDeepLink(appPath);
  const { pathname } = new URL(appPath, PROMPT_LINK_ORIGIN);
  if (pathname !== "/new") {
    if (!url.searchParams.has("prompt")) {
      return { kind: "thread", target: promptLinkDeepLink(pathname) };
    }
    const prompt = parseThreadLinkPrompt(url.search);
    return prompt.ok
      ? { kind: "prompt", target, prompt: prompt.value, details: "Opens one of your threads." }
      : { kind: "error", message: prompt.error };
  }
  const link = parseNewThreadLink(url.search, sourceControl);
  if (!link.ok) return { kind: "error", message: link.error };
  if (link.value.kind === "pull-request") {
    const { repository, number } = link.value.pullRequest;
    return {
      kind: "prompt",
      target,
      prompt: link.value.prompt,
      details: `Pull request ${promptLinkRepositoryName(repository)}#${number}`,
    };
  }
  const { repository, provider, model } = link.value;
  const details = [
    repository ? `Repository ${promptLinkRepositoryName(repository)}` : "No project",
    ...(provider ? [`Model ${model ? `${provider} ${model}` : provider}`] : []),
  ];
  return { kind: "prompt", target, prompt: link.value.prompt, details: details.join(" · ") };
}

const STYLE = `
:root{--bg:#fafafa;--card:#fff;--fg:#171717;--muted:#737373;--border:#e5e5e5;--primary:#171717;--primary-fg:#fafafa;--hover:#f0f0f0;--danger:#b42318;--danger-bg:#fef3f2;--danger-border:#fecdca}
@media (prefers-color-scheme:dark){:root{--bg:#0a0a0a;--card:#161616;--fg:#fafafa;--muted:#a3a3a3;--border:#2a2a2a;--primary:#fafafa;--primary-fg:#171717;--hover:#222;--danger:#fda29b;--danger-bg:#2a1512;--danger-border:#55201b}}
*{box-sizing:border-box}
body{margin:0;min-height:100vh;display:grid;place-items:center;padding:24px;background:var(--bg);color:var(--fg);font:14px/1.5 ui-sans-serif,system-ui,-apple-system,"Segoe UI",sans-serif;-webkit-font-smoothing:antialiased}
main{width:100%;max-width:440px;padding:28px;background:var(--card);border:1px solid var(--border);border-radius:16px;box-shadow:0 1px 2px rgb(0 0 0/.04),0 16px 40px -16px rgb(0 0 0/.16)}
.brand{display:flex;align-items:center;gap:8px;margin-bottom:28px;font-size:15px;font-weight:600}
.brand img{border-radius:6px;user-select:none}
h1{margin:0;font-size:20px;font-weight:600;letter-spacing:-.01em;text-wrap:balance}
p{margin:6px 0 0;color:var(--muted);text-wrap:pretty}
.actions{display:flex;flex-wrap:wrap;gap:8px;margin-top:24px}
.button{display:inline-flex;align-items:center;justify-content:center;height:36px;padding:0 14px;border:0;border-radius:9px;background:none;color:var(--fg);font:inherit;font-weight:500;text-decoration:none;cursor:pointer;transition-property:background-color,transform;transition-duration:150ms;transition-timing-function:ease-out}
.button:active{transform:scale(.97)}
@media (hover:hover){.button:hover{background:var(--hover)}}
.primary,.primary:hover{background:var(--primary);color:var(--primary-fg)}
main:has(#web){max-width:484px}
.remember{display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:12px;margin-top:16px;color:var(--muted);font-size:13px}
.remember label{display:flex;align-items:center;gap:8px;cursor:pointer}
.remember input{margin:0;accent-color:var(--primary)}
.forget{padding:0;border:0;background:none;color:inherit;font:inherit;text-decoration:underline;cursor:pointer}
[hidden]{display:none}
pre{margin:20px 0 0;max-height:288px;overflow:auto;padding:12px;border:1px solid var(--border);border-radius:10px;background:var(--bg);font:13px/1.5 ui-monospace,SFMono-Regular,Menlo,monospace;white-space:pre-wrap;overflow-wrap:anywhere}
.details{margin-top:10px;font-size:12px}
.alert{margin-top:20px;padding:10px 12px;border:1px solid var(--danger-border);border-radius:10px;background:var(--danger-bg)}
.alert strong{display:block;font-weight:600;color:var(--danger)}
.alert p{margin-top:2px;color:var(--fg)}
@media (pointer:coarse),(max-width:480px){.actions{flex-direction:column}.button{height:44px}}
`;

const hiddenAlert = (count: number) =>
  count === 0
    ? ""
    : `<div class="alert"><strong>This prompt had hidden characters, it may be malicious</strong><p>Supaterm removed ${count} hidden ${count === 1 ? "character" : "characters"}. Read the prompt before you send it.</p></div>`;

const content = (page: Page) => {
  switch (page.kind) {
    case "prompt":
      return `<h1 id="title">Open this prompt</h1>
  <p id="description">It opens as a draft. Nothing runs until you press Send.</p>
  ${hiddenAlert(page.prompt?.hiddenCharacters ?? 0)}
  ${page.prompt ? `<pre>${escapeHtml(page.prompt.text)}</pre>` : ""}
  <p class="details">${escapeHtml(page.details)}</p>
  <div class="actions">
    <a id="open" class="button primary" href="${escapeHtml(page.target)}">Open in Supaterm</a>
    <a class="button" href="${SITE_URL}download">Get Supaterm</a>
  </div>`;
    case "thread":
      return `<h1 id="title">Open this thread</h1>
  <p id="description">It opens in the Supaterm app.</p>
  <p id="server" class="details" hidden></p>
  <div class="actions">
    <a id="open" class="button primary" href="${escapeHtml(page.target)}">Open in Supaterm</a>
    <a id="web" class="button" hidden>Open in browser</a>
    <a id="get" class="button" href="${SITE_URL}download">Get Supaterm</a>
  </div>
  <div id="remember" class="remember" hidden>
    <label><input id="remember-box" type="checkbox">Remember for this server</label>
    <button id="forget" class="forget" type="button" hidden>Stop opening in the app</button>
  </div>`;
    case "pairing":
      return `<h1 id="title">Pair with Supaterm</h1>
  <p id="description">Supaterm asks before it adds this computer.</p>
  <div class="actions">
    <button id="copy" class="button primary" type="button" hidden>Copy link</button>
    <a id="open" class="button primary" href="${SITE_URL}">Open in Supaterm</a>
    <a class="button" href="${SITE_URL}download">Get Supaterm</a>
  </div>`;
    case "error":
      return `<h1 id="title">Could not open the link</h1>
  <p id="description">${escapeHtml(page.message)}</p>
  <div class="actions"><a class="button" href="${SITE_URL}download">Get Supaterm</a></div>`;
  }
};

// A pairing token rides in the fragment, which never reaches this worker, so the page builds
// the pairing app link from its own address. Mobile pairs only from Connect an environment, so phones
// copy the link and open that screen. iPadOS Safari reports a Mac user agent, so touch support
// tells it apart.
const PAIRING_SCRIPT = `
const ua = navigator.userAgent;
const phone = /Android|iPhone|iPad/.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1);
const open = document.getElementById("open");
if (phone) {
  const copy = document.getElementById("copy");
  document.getElementById("title").textContent = "Pair in the Supaterm app";
  document.getElementById("description").textContent = "Copy this link, then paste it into Connect an environment.";
  open.href = "supaterm://connections/new";
  open.className = "button";
  copy.hidden = false;
  copy.onclick = () => navigator.clipboard.writeText(location.href).then(() => (copy.textContent = "Copied"));
} else {
  open.href = "supaterm://pair?pairingUrl=" + encodeURIComponent(location.href);
}
`;

// Anyone can write the web address in the fragment, so the page goes there by itself only for a
// choice this browser stored, after a pause in which it can be undone. No browser says whether an
// app opened and Chrome drops repeat launches nobody clicked, so losing focus only picks the text.
// Only desktop Chromium tries unasked: Safari shows an error, Android goes to the fallback address.
const THREAD_SCRIPT = `
const param = ${JSON.stringify(THREAD_LINK_WEB_ORIGIN_PARAM)};
const ua = navigator.userAgent;
const android = /Android/.test(ua);
const ios = /iPhone|iPad|iPod/.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1);
const hash = new URLSearchParams(location.hash.slice(1));
let origin = null;
try {
  const at = new URL(hash.get(param) || "");
  if ((at.protocol === "http:" || at.protocol === "https:") && at.origin !== ${JSON.stringify(PROMPT_LINK_ORIGIN)}) origin = at.origin;
} catch {}
const path = location.pathname.replace(/\\/+$/, "");
const web = origin === null ? null : origin + path;
const query = origin === null ? "" : "?" + param + "=" + encodeURIComponent(origin);
const app = android && web !== null
  ? "intent://threads" + path + query + "#Intent;scheme=supaterm;package=${ANDROID_PACKAGE};S.browser_fallback_url=" + encodeURIComponent(web) + ";end"
  : "supaterm://threads" + path + query;
const key = "supaterm:thread-link:" + origin;
const read = () => {
  try { return localStorage.getItem(key); } catch { return null; }
};
const write = (choice) => {
  try { choice === null ? localStorage.removeItem(key) : localStorage.setItem(key, choice); } catch {}
};
const element = (id) => document.getElementById(id);
const open = element("open");
const browser = element("web");
const description = element("description");
const choice = web === null ? null : read();
const choose = "Open it in the Supaterm app or in your browser.";
let pending;
open.href = app;
if (web !== null) {
  const box = element("remember-box");
  const forget = element("forget");
  const server = element("server");
  const remembers = (value) => () => {
    clearTimeout(pending);
    if (box.checked) write(value);
  };
  description.textContent = choose;
  server.textContent = "Server: " + origin;
  server.hidden = false;
  browser.href = web;
  browser.hidden = false;
  browser.onclick = remembers("browser");
  open.onclick = remembers("app");
  element("remember").hidden = false;
  box.checked = choice !== null;
  forget.hidden = choice === null;
  if (choice === "browser") forget.textContent = "Stop opening in the browser";
  forget.onclick = () => {
    write(null);
    clearTimeout(pending);
    box.checked = false;
    forget.hidden = true;
    description.textContent = choose;
  };
}
if (choice === "browser") {
  description.textContent = "Opening it in your browser…";
  pending = setTimeout(() => location.replace(web), 1500);
} else if (!android && (choice === "app" || (!ios && /Chrome\\//.test(ua)))) {
  let left = false;
  window.addEventListener("blur", () => (left = true));
  document.addEventListener("visibilitychange", () => (left = left || document.hidden === true));
  description.textContent = "Opening Supaterm…";
  location.href = app;
  pending = setTimeout(() => {
    if (!left) description.textContent = "Supaterm did not open. Choose below.";
  }, 3000);
}
if (android && navigator.getInstalledRelatedApps) {
  navigator.getInstalledRelatedApps().then((apps) => {
    if (apps.length > 0) return;
    open.className = "button";
    (web === null ? element("get") : browser).className = "button primary";
  }).catch(() => {});
}
`;

const SCRIPTS: Partial<Record<Page["kind"], string>> = {
  pairing: PAIRING_SCRIPT,
  thread: THREAD_SCRIPT,
};

const renderPage = (page: Page) => `<!doctype html>
<html lang="en">
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="color-scheme" content="light dark">
<title>Open in Supaterm</title>
<link rel="icon" href="${SITE_URL}favicon-32x32.png">
${page.kind === "thread" ? '<link rel="manifest" href="/manifest.webmanifest">' : ""}
<style>${STYLE}</style>
<main>
  <div class="brand"><img src="${SITE_URL}favicon-32x32.png" width="22" height="22" alt="">Supaterm</div>
  ${content(page)}
</main>
${SCRIPTS[page.kind] === undefined ? "" : `<script>${SCRIPTS[page.kind]}</script>`}
</html>
`;

export default {
  async fetch(request: Request) {
    const url = new URL(request.url);
    const file = FILES[url.pathname];
    if (file !== undefined) {
      return new Response(file.body, {
        headers: { "Content-Type": file.type, "Cache-Control": "public, max-age=3600" },
      });
    }
    const page =
      url.pathname === "/pair" && url.searchParams.has("host")
        ? ({ kind: "pairing" } as const)
        : linkPage(url);
    if (page === null) return Response.redirect(SITE_URL, 302);
    return new Response(renderPage(page), {
      headers: {
        "Content-Type": "text/html; charset=utf-8",
        "Cache-Control": "no-store",
        "Content-Security-Policy":
          "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src https://supaterm.com; manifest-src 'self'",
        "Referrer-Policy": "no-referrer",
        "X-Robots-Tag": "noindex",
      },
    });
  },
};
