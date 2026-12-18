import {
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
const APP_LINK_ORIGIN = "https://app.supaterm.com";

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
  | { readonly kind: "pairing" }
  | { readonly kind: "error"; readonly message: string };

function promptPage(url: URL): Page | null {
  const appPath = promptLinkAppPath(`${APP_LINK_ORIGIN}${url.pathname}${url.search}`);
  if (appPath === null) return null;
  const target = promptLinkDeepLink(appPath);
  if (new URL(appPath, APP_LINK_ORIGIN).pathname !== "/new") {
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

const renderPage = (page: Page) => `<!doctype html>
<html lang="en">
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="color-scheme" content="light dark">
<title>Open in Supaterm</title>
<link rel="icon" href="${SITE_URL}favicon-32x32.png">
<style>${STYLE}</style>
<main>
  <div class="brand"><img src="${SITE_URL}favicon-32x32.png" width="22" height="22" alt="">Supaterm</div>
  ${content(page)}
</main>
${page.kind === "pairing" ? `<script>${PAIRING_SCRIPT}</script>` : ""}
</html>
`;

export default {
  async fetch(request: Request) {
    const url = new URL(request.url);
    const page =
      url.pathname === "/pair" && url.searchParams.has("host")
        ? ({ kind: "pairing" } as const)
        : promptPage(url);
    if (page === null) return Response.redirect(SITE_URL, 302);
    return new Response(renderPage(page), {
      headers: {
        "Content-Type": "text/html; charset=utf-8",
        "Cache-Control": "no-store",
        "Content-Security-Policy":
          "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src https://supaterm.com",
        "Referrer-Policy": "no-referrer",
        "X-Robots-Tag": "noindex",
      },
    });
  },
};
