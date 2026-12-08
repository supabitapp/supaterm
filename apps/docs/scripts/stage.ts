import * as NodeFSP from "node:fs/promises";
import * as NodePath from "node:path";
import * as NodeURL from "node:url";

const DOCS_DIST = NodeURL.fileURLToPath(new URL("../dist", import.meta.url));

async function* indexPages(dir: string): AsyncGenerator<string> {
  for (const entry of await NodeFSP.readdir(dir, { withFileTypes: true })) {
    const path = NodePath.join(dir, entry.name);
    if (entry.isDirectory()) yield* indexPages(path);
    else if (entry.name === "index.html") yield path;
  }
}

async function exists(path: string) {
  return NodeFSP.stat(path).then(
    () => true,
    () => false,
  );
}

// The marketing Worker uses Cloudflare's auto-trailing-slash handling, which serves `x.html` at `/x`
// and redirects `/x/` there. Blume links and canonicals are slashless, so its `x/index.html` pages
// are flattened to `x.html`.
async function flattenIndexPages(docsDir: string) {
  for await (const page of indexPages(docsDir)) {
    const dir = NodePath.dirname(page);
    await NodeFSP.rename(page, `${dir}.html`);
    if ((await NodeFSP.readdir(dir)).length === 0) await NodeFSP.rmdir(dir);
  }
}

async function stageDocs(siteDist: string) {
  const docsDir = NodePath.join(siteDist, "docs");
  if (await exists(docsDir))
    throw new Error(`${docsDir} already exists; the site build must not emit /docs.`);
  await NodeFSP.cp(DOCS_DIST, docsDir, { recursive: true });
  await flattenIndexPages(docsDir);
  const headers = await NodeFSP.readFile(NodePath.join(docsDir, "_headers"), "utf8");
  await NodeFSP.appendFile(
    NodePath.join(siteDist, "_headers"),
    `\n${headers.replace(/^\/docs\/$/m, "/docs")}`,
  );
  await NodeFSP.rm(NodePath.join(docsDir, "_headers"));
  await NodeFSP.rm(NodePath.join(docsDir, "vercel.json"), { force: true });
}

if (import.meta.main) {
  const [siteDist] = process.argv.slice(2);
  if (!siteDist) throw new Error("Usage: node scripts/stage.ts <site-dist>");
  await stageDocs(siteDist);
}
