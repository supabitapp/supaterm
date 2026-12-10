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
const openAppPage = (target: string | null) => `<!doctype html>
<html lang="en">
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Open in Supaterm</title>
<style>body{font:16px/1.5 system-ui,sans-serif;max-width:32rem;margin:18vh auto;padding:0 1.5rem}a{color:inherit}</style>
<h1>Opening Supaterm…</h1>
<p><a id="open" href="${SITE_URL}">Open in Supaterm</a> · <a href="${SITE_URL}download">Get Supaterm</a></p>
${target === null ? "<p>On a phone, paste this link into Add environment in the Supaterm app.</p>" : ""}
<script>
const target = ${JSON.stringify(target).replaceAll("<", "\\u003c")} ?? "supaterm://pair?pairingUrl=" + encodeURIComponent(location.href);
const ua = navigator.userAgent;
const phone = /Android|iPhone|iPad/.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1);
if (target.startsWith("supaterm://pair") && phone) {
  document.getElementById("open").href = "supaterm://connections/new";
} else {
  document.getElementById("open").href = target;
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
          "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'",
        "Referrer-Policy": "no-referrer",
        "X-Robots-Tag": "noindex",
      },
    });
  },
};
