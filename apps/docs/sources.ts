import * as NodeURL from "node:url";
import { custom } from "blume/sources";
import { filesystemSource } from "blume/sources/filesystem.ts";
import type { ContentSource, SourceEntry } from "blume/sources/types.ts";
import { SIDEBAR } from "./sidebar.ts";
import { summarizeUserDoc } from "./summary.ts";

const PROJECT_ROOT = NodeURL.fileURLToPath(new URL(".", import.meta.url));
const USER_DOCS_ROOT = NodeURL.fileURLToPath(new URL("../../docs/user", import.meta.url));
export const OVERVIEW_DESCRIPTION =
  "Guides for installing Supaterm, connecting providers, working with threads, and reaching your agents remotely.";

const slugOf = (entry: SourceEntry) => entry.ref.replace(/\.md$/, "");

function assertSidebarCoversDocs(slugs: ReadonlySet<string>) {
  const listed = new Set<string>(SIDEBAR.flatMap((group) => group.items));
  const unlisted = [...slugs].filter((slug) => !listed.has(slug));
  const missing = [...listed].filter((slug) => !slugs.has(slug));
  if (unlisted.length > 0 || missing.length > 0) {
    throw new Error(
      `apps/docs/sidebar.ts is out of sync with docs/user. Unlisted: ${unlisted.join(", ") || "none"}. Missing: ${missing.join(", ") || "none"}.`,
    );
  }
}

function renderOverview(entries: readonly SourceEntry[]) {
  const summaries = new Map(
    entries.map((entry) => [slugOf(entry), summarizeUserDoc(entry.body.text)]),
  );
  const sections = SIDEBAR.map((group) => {
    const links = group.items.map((slug) => {
      const summary = summaries.get(slug);
      const lede = (summary?.lede ?? "").replaceAll("](#", `](/${slug}#`);
      return `- [${summary?.title ?? slug}](/${slug}): ${lede}`;
    });
    return [`## ${group.label}`, "", ...links].join("\n");
  });
  return [OVERVIEW_DESCRIPTION, ...sections].join("\n\n");
}

const userDocs = filesystemSource({
  name: "user-docs",
  root: USER_DOCS_ROOT,
  include: ["*.md"],
  exclude: [],
  projectRoot: PROJECT_ROOT,
});

const withFrontmatter = (data: Record<string, unknown>, body: string) =>
  `---\n${JSON.stringify(data)}\n---\n${body}`;

const describedUserDocs: ContentSource = {
  name: "user-docs",
  staged: true,
  load: async () => {
    const result = await userDocs.load();
    assertSidebarCoversDocs(new Set(result.entries.map(slugOf)));
    const entries = result.entries.map((entry) => {
      const data = {
        ...entry.data,
        seo: { description: summarizeUserDoc(entry.body.text).description },
      };
      return {
        ...entry,
        data,
        raw: withFrontmatter(data, entry.body.text),
        editUrl: `https://github.com/supabitapp/supaterm/edit/main/docs/user/${entry.ref}`,
      };
    });
    return { ...result, entries };
  },
};

const overview: ContentSource = {
  name: "overview",
  staged: true,
  load: async () => {
    const { entries } = await userDocs.load();
    const text = renderOverview(entries);
    const data = { title: "Supaterm docs", seo: { description: OVERVIEW_DESCRIPTION } };
    return {
      diagnostics: [],
      entries: [
        {
          ref: "index.md",
          data,
          body: { format: "md", text },
          raw: withFrontmatter(data, text),
        },
      ],
    };
  },
};

export const contentSources = [custom(describedUserDocs), custom(overview)];
