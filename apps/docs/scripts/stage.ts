import * as NodeFSP from "node:fs/promises";
import * as NodePath from "node:path";
import * as NodeURL from "node:url";

const DOCS_DIST = NodeURL.fileURLToPath(new URL("../dist", import.meta.url));

const REDIRECTS = [
  "/llms.txt /docs/llms.txt 200",
  "/docs/guest-links /docs/share-links 308",
  "/docs/ /docs 308",
  "/docs/:page/ /docs/:page 308",
];

type HeaderRule = { path: string; lines: string[] };

const parseHeaders = (text: string) =>
  text
    .split(/\n(?=\S)/)
    .filter((block) => block.trim())
    .map((block): HeaderRule => {
      const [path = "", ...lines] = block.trimEnd().split("\n");
      return { path, lines };
    });

const matches = (pattern: string, path: string) =>
  new RegExp(`^${pattern.replace(/[.+?^${}()|[\]\\]/g, "\\$&").replaceAll("*", ".*")}$`).test(path);

// Cloudflare keeps one rule per exact path and joins values when several wildcard rules match, so
// rules for one path are merged and rules an earlier wildcard already covers are dropped.
function normalizeHeaders(rules: readonly HeaderRule[]) {
  const merged = new Map<string, string[]>();
  for (const { path, lines } of rules) merged.set(path, [...(merged.get(path) ?? []), ...lines]);
  const kept: HeaderRule[] = [];
  for (const [path, lines] of merged) {
    const covered = kept.some(
      (rule) => matches(rule.path, path) && lines.every((line) => rule.lines.includes(line)),
    );
    if (!covered) kept.push({ path: path === "/docs/" ? "/docs" : path, lines });
  }
  return kept.map(({ path, lines }) => [path, ...lines].join("\n")).join("\n");
}

const [siteDist] = process.argv.slice(2);
if (!siteDist) throw new Error("Usage: node scripts/stage.ts <site-dist>");
const docsDir = NodePath.join(siteDist, "docs");
await NodeFSP.cp(DOCS_DIST, docsDir, { recursive: true, force: false, errorOnExist: true });
await NodeFSP.rename(NodePath.join(docsDir, "index.html"), `${docsDir}.html`);
const headers = await NodeFSP.readFile(NodePath.join(docsDir, "_headers"), "utf8");
await NodeFSP.rm(NodePath.join(docsDir, "_headers"));
await NodeFSP.appendFile(
  NodePath.join(siteDist, "_headers"),
  `\n${normalizeHeaders(parseHeaders(headers))}\n`,
);
await NodeFSP.appendFile(NodePath.join(siteDist, "_redirects"), `\n${REDIRECTS.join("\n")}\n`);
