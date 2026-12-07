import { expect, it } from "vite-plus/test";
import { unified } from "unified";
import remarkParse from "remark-parse";

import {
  markdownWithAuthoredWindowsPaths,
  remarkKeepWindowsPathDestinations,
} from "./markdownWindowsPaths.ts";

it.each([
  [String.raw`C:\R&D folder\.supaterm\shot.png`, String.raw`C:\R&D folder\.supaterm\shot.png`],
])("preserves separators and decodes references once in %s", (authored, expected) => {
  const parser = unified().use(remarkParse).use(remarkKeepWindowsPathDestinations);
  for (const prefix of ["", "!"]) {
    expect(parser.parse(`${prefix}[shot](<${authored}>)`)).toMatchObject({
      children: [{ children: [{ url: expected }] }],
    });
  }
  expect(parser.parse(`[shot]: <${authored}>`)).toMatchObject({
    children: [{ type: "definition", url: expected }],
  });
});

it.each(["Open [app](C:\\work\\app.ts) now", "Open [app](<C:\\work\\app.ts>) now"])(
  "escapes authored Windows destinations after a leading byte-order mark: %s",
  (markdown) => {
    const escaped = markdownWithAuthoredWindowsPaths(markdown);
    expect(escaped).toContain(String.raw`C:\\work\\app.ts`);
    expect(markdownWithAuthoredWindowsPaths(`\uFEFF${markdown}`)).toBe(`\uFEFF${escaped}`);
  },
);

it("decodes prose escapes after an escaped drive colon, as copied chat text writes them", () => {
  const parser = unified().use(remarkParse).use(remarkKeepWindowsPathDestinations);
  expect(
    parser.parse(String.raw`C\:\proj\\\_\_init\_\_.py and C:\me\.supaterm\shot.png`),
  ).toMatchObject({
    children: [
      { children: [{ value: String.raw`C:\proj\__init__.py and C:\me\.supaterm\shot.png` }] },
    ],
  });
});
