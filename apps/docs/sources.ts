import * as NodeURL from "node:url";
import { custom } from "blume/sources";
import type { ContentSource, SourceEntry } from "blume/sources";
import { filesystemSource } from "blume/sources/filesystem.ts";
import { SIDEBAR } from "./sidebar.ts";
import { summarizeUserDoc } from "./summary.ts";

export const OVERVIEW_DESCRIPTION =
  "Guides for installing Supaterm, connecting providers, working with threads, and reaching your agents remotely.";

type Summary = ReturnType<typeof summarizeUserDoc>;

const slugOf = (entry: SourceEntry) => entry.ref.replace(/\.md$/, "");

function assertSidebarCoversDocs(slugs: ReadonlySet<string>) {
  const listed = new Set(SIDEBAR.flatMap((group) => group.items));
  const unlisted = [...slugs].filter((slug) => !listed.has(slug));
  const missing = [...listed].filter((slug) => !slugs.has(slug));
  if (unlisted.length > 0 || missing.length > 0) {
    throw new Error(
      `apps/docs/sidebar.ts is out of sync with docs/user. Unlisted: ${unlisted.join(", ") || "none"}. Missing: ${missing.join(", ") || "none"}.`,
    );
  }
}

const withFrontmatter = (data: Record<string, unknown>, body: string) =>
  `---\n${JSON.stringify(data)}\n---\n${body}`;

function overviewEntry(summaries: ReadonlyMap<string, Summary>): SourceEntry {
  const sections = SIDEBAR.map((group) => {
    const links = group.items.map((slug) => {
      const { title, lede } = summaries.get(slug)!;
      return `- [${title}](/${slug}): ${lede.replaceAll("](#", `](/${slug}#`)}`;
    });
    return [`## ${group.label}`, "", ...links].join("\n");
  });
  const text = [OVERVIEW_DESCRIPTION, ...sections].join("\n\n");
  const data = { title: "Supaterm docs", seo: { description: OVERVIEW_DESCRIPTION } };
  return { ref: "index.md", data, body: { format: "md", text }, raw: withFrontmatter(data, text) };
}

const files = filesystemSource({
  name: "user-docs",
  root: NodeURL.fileURLToPath(new URL("../../docs/user", import.meta.url)),
  include: ["*.md"],
  exclude: [],
  projectRoot: NodeURL.fileURLToPath(new URL(".", import.meta.url)),
});

// Staged so each page can carry a derived `seo.description`; Blume reads descriptions only from
// frontmatter, and its unstaged filesystem source cannot sit outside this app.
const userDocs: ContentSource = {
  name: files.name,
  staged: true,
  contentRoot: files.contentRoot,
  validate: files.validate,
  watch: files.watch,
  load: async () => {
    const result = await files.load();
    const summaries = new Map(
      result.entries.map((entry) => [slugOf(entry), summarizeUserDoc(entry.body.text)]),
    );
    assertSidebarCoversDocs(new Set(summaries.keys()));
    const entries = result.entries.map((entry) => {
      const data = {
        ...entry.data,
        seo: { description: summaries.get(slugOf(entry))!.description },
      };
      return { ...entry, data, raw: withFrontmatter(data, entry.body.text), bodyLineOffset: 0 };
    });
    return { ...result, entries: [...entries, overviewEntry(summaries)] };
  },
};

export const contentSources = [custom(userDocs)];
