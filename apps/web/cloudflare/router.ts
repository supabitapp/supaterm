const SITE_URL = "https://supaterm.com/";
const THREAD_PATH = /^\/([^/]+)\/([^/]+)\/?$/;

function promptLinkTarget(url: URL): string | null {
  if (url.pathname === "/new" || url.pathname === "/new/") return `supaterm://new${url.search}`;
  const thread = url.searchParams.has("prompt") ? THREAD_PATH.exec(url.pathname) : null;
  return thread ? `supaterm://threads/${thread[1]}/${thread[2]}${url.search}` : null;
}

// A pairing token rides in the fragment, which never reaches this worker, so the page builds
// the pairing app link from its own address. Mobile pairs only from Add environment, so phones
// open that screen for the user to paste the link. iPadOS Safari reports a Mac user agent, so
// touch support tells it apart.
const STYLE = `
:root{--bg:#fafafa;--card:#fff;--fg:#171717;--muted:#737373;--border:#e5e5e5;--primary:#171717;--primary-fg:#fafafa;--hover:#f0f0f0}
@media (prefers-color-scheme:dark){:root{--bg:#0a0a0a;--card:#161616;--fg:#fafafa;--muted:#a3a3a3;--border:#2a2a2a;--primary:#fafafa;--primary-fg:#171717;--hover:#222}}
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
@media (pointer:coarse),(max-width:480px){.actions{flex-direction:column}.button{height:44px}}
`;

const openAppPage = (target: string | null) => `<!doctype html>
<html lang="en">
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="color-scheme" content="light dark">
<title>Open in Supaterm</title>
<link rel="icon" href="${SITE_URL}favicon-32x32.png">
<style>${STYLE}</style>
<main>
  <div class="brand"><img src="${SITE_URL}favicon-32x32.png" width="22" height="22" alt="">Supaterm</div>
  <h1 id="title">Opening Supaterm</h1>
  <p id="description">${target === null ? "Supaterm asks before it adds this computer." : "The prompt opens as a draft. Nothing runs until you press Send."}</p>
  <div class="actions">
    <button id="copy" class="button primary" type="button" hidden>Copy link</button>
    <a id="open" class="button primary" href="${SITE_URL}">Open in Supaterm</a>
    <a class="button" href="${SITE_URL}download">Get Supaterm</a>
  </div>
</main>
<script>
const target = ${JSON.stringify(target).replaceAll("<", "\\u003c")} ?? "supaterm://pair?pairingUrl=" + encodeURIComponent(location.href);
const ua = navigator.userAgent;
const phone = /Android|iPhone|iPad/.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1);
const open = document.getElementById("open");
if (target.startsWith("supaterm://pair") && phone) {
  const copy = document.getElementById("copy");
  document.getElementById("title").textContent = "Pair in the Supaterm app";
  document.getElementById("description").textContent = "Copy this link, then paste it into Add environment.";
  open.href = "supaterm://connections/new";
  open.className = "button";
  copy.hidden = false;
  copy.onclick = () => navigator.clipboard.writeText(location.href).then(() => (copy.textContent = "Copied"));
} else {
  open.href = target;
  location.replace(target);
}
</script>
</html>
`;

export default {
  async fetch(request: Request) {
    const url = new URL(request.url);
    const isPairing = url.pathname === "/pair" && url.searchParams.has("host");
    const target = isPairing ? null : promptLinkTarget(url);
    if (!isPairing && target === null) return Response.redirect(SITE_URL, 302);
    return new Response(openAppPage(target), {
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
