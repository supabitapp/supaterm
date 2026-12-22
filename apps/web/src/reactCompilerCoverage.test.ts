// oxlint-disable effecttsgo/node-builtin-import -- compiles real source files on disk.
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import * as NodeURL from "node:url";
import { transform } from "oxc-transform-react";
import { describe, expect, it } from "vite-plus/test";

const repoRoot = NodePath.resolve(
  NodePath.dirname(NodeURL.fileURLToPath(import.meta.url)),
  "../../..",
);

const webSourceFiles = NodeFS.readdirSync(NodePath.join(repoRoot, "apps/web/src"), {
  recursive: true,
})
  .map(String)
  .filter((file) => /\.tsx?$/.test(file) && !/\.(test|browser)\.tsx?$/.test(file))
  .filter((file) => !file.endsWith(".gen.ts"))
  .map((file) => `apps/web/src/${file}`);

// ChatView compiles several times slower than any other web file, so a loaded CI
// runner can push it past the 15s project timeout.
const slowFiles = new Set(["apps/web/src/components/ChatView.tsx"]);

const compile = async (file: string) => {
  const absolute = NodePath.join(repoRoot, file);
  const result = await transform(absolute, NodeFS.readFileSync(absolute, "utf8"), {
    jsx: { runtime: "automatic", development: false, refresh: false },
    reactCompiler: { reportDiagnostics: true },
  });
  const bailouts = result.errors.map((error) => error.codeframe ?? error.message);
  expect(bailouts).toEqual([]);
  return result.code;
};

// Values every row of a virtual list reads. The compiler can stop caching one without a
// diagnostic, and then each streamed update or tab change re-renders the whole list.
const listWideValues = {
  "apps/web/src/components/chat/MessagesTimeline.tsx": ["sharedState", "renderItem"],
  "apps/web/src/components/pullRequest/PullRequestCodeTab.tsx": [
    "fileViewedToggle",
    "renderHeaderPrefix",
    "renderHeaderMetadata",
    "diffViewOptions",
  ],
};

// Lint reports most compiler bailouts, but not every one (try/finally, throw
// inside try). A skipped file still builds, just unmemoized, so check the output.
describe("React Compiler coverage", () => {
  it.each(webSourceFiles.filter((file) => !slowFiles.has(file)))("compiles %s", async (file) => {
    await compile(file);
  });
  // oxlint-disable-next-line supaterm/no-test-timeout-or-retry -- CPU-bound compile of a huge file, not a hidden wait.
  it.each([...slowFiles])("compiles %s", async (file) => void (await compile(file)), 60_000);

  it.each(Object.entries(listWideValues))(
    "caches what every row reads in %s",
    async (file, names) => {
      const code = await compile(file);
      const uncached = names.filter((name) => !new RegExp(`const ${name} = t\\d+;`).test(code));
      expect(uncached).toEqual([]);
    },
  );
});
