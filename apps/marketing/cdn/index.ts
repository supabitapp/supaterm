import { RELEASES_URL } from "../src/lib/releases";

interface Env {
  INSTALLERS: {
    get(key: string): Promise<{ body: ReadableStream; size: number } | null>;
    put(key: string, body: ReadableStream, options: { sha256: string }): Promise<unknown>;
  };
}

const installer =
  /^\/(v\d+\.\d+\.\d+(?:-nightly\.\d+\.\d+)?)\/(supaterm-[\w.-]+\.(?:dmg|exe|deb|AppImage))$/;

export default {
  async fetch(request: Request, { INSTALLERS }: Env) {
    if (request.method !== "GET" && request.method !== "HEAD") {
      return new Response(null, { status: 405, headers: { Allow: "GET, HEAD" } });
    }

    const { pathname, searchParams } = new URL(request.url);
    const match = installer.exec(pathname);
    const sha256 = searchParams.get("sha256");
    if (!match || !sha256 || !/^[a-f0-9]{64}$/.test(sha256)) {
      return new Response(null, { status: 404 });
    }

    const [, tag, name] = match;
    const channel = tag.includes("-nightly.") ? "nightly" : "stable";
    const key = `${channel}${pathname}/${sha256}`;
    const origin = `${RELEASES_URL}/download${pathname}`;
    try {
      let object = await INSTALLERS.get(key);
      if (!object) {
        const response = await fetch(origin, { redirect: "follow" });
        if (response.status === 200 && response.body) {
          await INSTALLERS.put(key, response.body, { sha256 });
          object = await INSTALLERS.get(key);
        }
      }
      if (object) {
        return new Response(object.body, {
          headers: {
            "Accept-Ranges": "bytes",
            "Cache-Control": "public, max-age=3600, no-transform",
            "Content-Disposition": `attachment; filename="${name}"`,
            "Content-Length": String(object.size),
            "Content-Type": "application/octet-stream",
            ETag: `"${sha256}"`,
          },
        });
      }
    } catch (error) {
      console.error("Installer cache failed", pathname, error);
    }
    return new Response(null, {
      status: 302,
      headers: { Location: origin, "Cache-Control": "no-store" },
    });
  },
};
