import { ASSISTANT_CITATION_MAX_TEXT_LENGTH } from "@supaterm/contracts/assistantCitations";
import { describe, expect, it, vi } from "vite-plus/test";

import {
  htmlRenderFrameHeight,
  htmlRenderTheme,
  htmlRenderFitHeight,
  htmlRenderHeightFollower,
  injectHtmlRenderBootstrap,
  readHtmlRenderImageRequest,
  readHtmlRenderLinkRequest,
  readHtmlRenderSelectionEvent,
} from "./htmlRender.ts";
import { SUPATERM_DARK_THEME_COLORS, SUPATERM_LIGHT_THEME_COLORS } from "./themePalettes.ts";
import { htmlRenderFromToolItem } from "./toolOutput.ts";

const reference = { attachmentId: "thread-abc-123.html", title: "Chart", height: 420 };

describe("htmlRenderFrameHeight", () => {
  it("preserves tall measurements through tool output while keeping scrolling frames capped", () => {
    const render = htmlRenderFromToolItem({
      toolName: "html_render",
      output: {
        htmlRender: {
          ...reference,
          height: 2000,
          heights: [
            [430, 7212],
            [520, 6156],
            [640, 5100],
            [728, 4572],
          ],
        },
      },
    })!;
    expect(htmlRenderFitHeight(render, 488)).toBe(6156);
    expect(htmlRenderFitHeight(render, 644)).toBe(5100);
    expect(htmlRenderFitHeight(render, 644, 5320)).toBe(5320);
    expect(htmlRenderFrameHeight(render, 488)).toBe(2000);
  });

  it("caps a scrolling frame at the page's real height", () => {
    const render = {
      attachmentId: "a",
      title: "Report",
      height: 886,
      heights: [
        [520, 1263],
        [640, 886],
        [728, 868],
      ],
    } as const;
    expect(htmlRenderFrameHeight(render, 558, 2326)).toBe(2000);
    expect(htmlRenderFrameHeight({ ...render, height: 600 }, 558, 881.5)).toBe(600);
  });
});

describe("htmlRenderHeightFollower", () => {
  it("holds a height loop at one width and follows every width change", () => {
    using _now = vi.spyOn(performance, "now").mockReturnValue(0);
    const follow = htmlRenderHeightFollower();
    const applied: number[] = [];
    const report = (height: number, width: number) =>
      follow(height, width, (next) => applied.push(next));

    for (const height of [100, 200, 100, 200, 100, 200, 100]) report(height, 500);
    expect(applied.splice(0)).toEqual([100, 200, 100, 200, 100, 200, 200]);

    for (let resize = 0; resize < 4; resize++) {
      report(120, 600);
      report(100, 500);
    }
    expect(applied).toEqual([120, 100, 120, 100, 120, 100, 120, 100]);
  });
});

describe("injectHtmlRenderBootstrap", () => {
  it("puts the theme ahead of the page's own head content", () => {
    const html =
      "<!doctype html><html><head><style>:root{--background:red}</style></head><body>x</body></html>";
    const injected = injectHtmlRenderBootstrap(html);
    const themeAt = injected.indexOf('<style id="supaterm-theme">');
    expect(themeAt).toBeGreaterThan(injected.indexOf("<head>"));
    expect(themeAt).toBeLessThan(injected.indexOf(":root{--background:red}"));
    expect(injected).toContain('<meta charset="utf-8">');
    expect(injected).toContain('name="viewport"');
  });

  it("wraps fragments without a head and keeps existing meta tags", () => {
    const fragment =
      '<meta charset="utf-8"><meta data-if="a<b" name="viewport" content="width=device-width"><p>hi</p>';
    const injected = injectHtmlRenderBootstrap(fragment);
    expect(injected.startsWith("<!doctype html><head>")).toBe(true);
    expect(injected.match(/charset/g)).toHaveLength(1);
    expect(injected.match(/name="viewport"/g)).toHaveLength(1);
    expect(injected.endsWith("<p>hi</p>")).toBe(true);
  });

  it.each(["<!-->", "<!--->", "<!-- x --!>"])(
    "finds the head and viewport after the comment %s",
    (comment) => {
      const html = `${comment}<html><head><meta name="viewport" content="width=1"></head><body><!-- --></body></html>`;
      const injected = injectHtmlRenderBootstrap(html);
      expect(injected.indexOf('<meta charset="utf-8">')).toBe(
        html.indexOf("<head>") + "<head>".length,
      );
      expect(injected.match(/name="viewport"/g)).toHaveLength(1);
    },
  );
});

describe("htmlRenderTheme", () => {
  it.each([
    ["light", SUPATERM_LIGHT_THEME_COLORS],
    ["dark", SUPATERM_DARK_THEME_COLORS],
  ] as const)("keeps chart series off the %s theme's accent", (appearance, colors) => {
    const series = (theme: ReturnType<typeof htmlRenderTheme>) =>
      [1, 2, 3, 4, 5, 6].map((n) => theme.variables[`--chart-${n}`]);
    const theme = htmlRenderTheme(colors, appearance);
    expect(series(theme)).toEqual(
      Array.from({ length: 6 }, () => expect.stringMatching(/^#[0-9a-f]{6}$/)),
    );
    expect(new Set(series(theme)).size).toBe(6);
    expect(series(theme)).not.toContain(theme.variables["--foreground"]);
    expect(series(htmlRenderTheme({ ...colors, accent: "#ff0000" }, appearance))).toEqual(
      series(theme),
    );
  });
});

describe("readHtmlRenderLinkRequest", () => {
  it("accepts only http(s) URLs in an MCP Apps ui/open-link request", () => {
    const link = (url: unknown, modifiers = {}) => ({
      jsonrpc: "2.0",
      id: 1,
      method: "ui/open-link",
      params: { url, ...modifiers },
    });
    expect(readHtmlRenderLinkRequest(link("https://example.com/a"))).toEqual({
      id: 1,
      url: "https://example.com/a",
      metaKey: false,
      ctrlKey: false,
    });
    expect(
      readHtmlRenderLinkRequest(link("https://example.com/a", { metaKey: true, ctrlKey: "yes" })),
    ).toEqual({ id: 1, url: "https://example.com/a", metaKey: true, ctrlKey: false });
    expect(readHtmlRenderLinkRequest(link("javascript:alert(1)"))).toBeUndefined();
    expect(readHtmlRenderLinkRequest(link("file:///etc/passwd"))).toBeUndefined();
    expect(
      readHtmlRenderLinkRequest({
        jsonrpc: "2.0",
        method: "ui/open-link",
        params: { url: "https://example.com" },
      }),
    ).toBeUndefined();
    expect(
      readHtmlRenderLinkRequest({ type: "supaterm-html-render-link", url: "https://example.com" }),
    ).toBeUndefined();
  });
});

describe("readHtmlRenderImageRequest", () => {
  it("accepts http(s) and inline image URLs in an open-image notification", () => {
    const image = (params: unknown) => ({
      jsonrpc: "2.0",
      method: "supaterm/notifications/open-image",
      params,
    });
    expect(
      readHtmlRenderImageRequest(image({ src: "data:image/png;base64,AA", name: " Chart " })),
    ).toEqual({ images: [{ src: "data:image/png;base64,AA", name: "Chart" }], index: 0 });
    expect(readHtmlRenderImageRequest(image({ src: "https://example.com/a.png" }))).toEqual({
      images: [{ src: "https://example.com/a.png", name: "Image" }],
      index: 0,
    });
    const boundaryImage = readHtmlRenderImageRequest(
      image({ src: "https://example.com/a.png", name: "a".repeat(199) + "😀" }),
    );
    expect(boundaryImage?.images[0]?.name.isWellFormed()).toBe(true);
    expect(boundaryImage?.images[0]?.name).toBe("a".repeat(199));
    const modifiedEmoji = readHtmlRenderImageRequest(
      image({ src: "https://example.com/a.png", name: "a".repeat(197) + "👍🏽" }),
    );
    expect(modifiedEmoji?.images[0]?.name).toBe("a".repeat(197));
    expect(readHtmlRenderImageRequest(image({ src: "javascript:alert(1)" }))).toBeUndefined();
    expect(readHtmlRenderImageRequest(image({ src: "data:text/html,<p>" }))).toBeUndefined();
    expect(readHtmlRenderImageRequest(image({ src: "blob:null/1" }))).toBeUndefined();
  });

  it("opens an image the page rendered from an octet-stream data URL", () => {
    const src = "data:application/octet-stream;base64,/9j/4AAQSkZJRg==";
    expect(
      readHtmlRenderImageRequest({
        jsonrpc: "2.0",
        method: "supaterm/notifications/open-image",
        params: { src, name: "Photo", images: [{ src, name: "Photo" }], index: 0 },
      }),
    ).toEqual({ images: [{ src, name: "Photo" }], index: 0 });
    for (const generic of ["data:binary/octet-stream;base64,AA", "data:;base64,AA"]) {
      expect(
        readHtmlRenderImageRequest({
          jsonrpc: "2.0",
          method: "supaterm/notifications/open-image",
          params: { src: generic },
        }),
      ).toEqual({ images: [{ src: generic, name: "Image" }], index: 0 });
    }
  });
});

describe("readHtmlRenderSelectionEvent", () => {
  const selection = (params: unknown, method = "supaterm/notifications/selection-changed") => ({
    jsonrpc: "2.0",
    method,
    params,
  });
  const rect = { left: 8, top: 20, right: 120, bottom: 38 };
  const bounds = { left: 8, top: 0, right: 300, bottom: 38 };

  it("reads a trimmed selection with its boxes, a clear, a Tab hand-off, and nothing else", () => {
    expect(
      readHtmlRenderSelectionEvent(selection({ text: " Quoted\nwords ", rect, bounds })),
    ).toEqual({ _tag: "selected", selection: { text: "Quoted\nwords", rect, bounds } });
    const cleared = { _tag: "cleared" };
    expect(readHtmlRenderSelectionEvent(selection({ text: "" }))).toEqual(cleared);
    expect(readHtmlRenderSelectionEvent(selection({ text: " \n ", rect, bounds }))).toEqual(
      cleared,
    );
    expect(
      readHtmlRenderSelectionEvent(
        selection(undefined, "supaterm/notifications/focus-selection-action"),
      ),
    ).toEqual({ _tag: "focus-action" });
    for (const params of [
      { text: "Quoted", bounds },
      { text: "Quoted", rect },
      { text: "Quoted", rect: { ...rect, top: Number.NaN }, bounds },
      { text: "Quoted", rect: { ...rect, right: 0 }, bounds },
      { text: "Quoted", rect, bounds: { ...bounds, bottom: Number.POSITIVE_INFINITY } },
      { text: "Quoted", rect, bounds: { ...bounds, top: 40 } },
      { text: 1, rect, bounds },
      { text: ["Quoted"], rect, bounds },
    ]) {
      expect(readHtmlRenderSelectionEvent(selection(params))).toBeUndefined();
    }
    expect(
      readHtmlRenderSelectionEvent(
        selection({ text: "Quoted", rect, bounds }, "supaterm/notifications/open-image"),
      ),
    ).toBeUndefined();
  });

  it("keeps oversized text one character past the citation limit, however it is padded", () => {
    const limit = ASSISTANT_CITATION_MAX_TEXT_LENGTH;
    const read = (text: string) => {
      const event = readHtmlRenderSelectionEvent(selection({ text, rect, bounds }));
      return event?._tag === "selected" ? event.selection.text : undefined;
    };
    expect(read("a".repeat(limit * 3))).toHaveLength(limit + 1);
    // Padding must not hide the overflow: trimming after the cut would leave a quote at the limit.
    expect(read(` ${"a".repeat(limit)}TAIL`)).toHaveLength(limit + 1);
    expect(read(` ${"a".repeat(limit)} `)).toHaveLength(limit);
  });
});

describe("htmlRenderFromToolItem", () => {
  const result = { htmlRender: reference, message: "Rendered above your reply." };

  it("reads the reference from each provider's result envelope", () => {
    for (const [toolName, output] of [
      ["mcp__supaterm__html_render", [{ type: "text", text: JSON.stringify(result) }]],
      ["supaterm.html_render", { structuredContent: result, content: [] }],
      ["supaterm-thread_1_html_render", JSON.stringify(result)],
      ["html_render", result],
      // OpenCode 2 Code Mode reports a script's nested html_render call as one `execute` item.
      ["execute", JSON.stringify(result)],
      // Antigravity runs the `acp-mcp-call` terminal fallback and wraps its stdout.
      [
        "supaterm.html_render",
        {
          output: `Created At: 2026-11-19T02:54:02Z\nCompleted At: 2026-11-19T02:54:02Z\nCommand exited with code 0.\n\nCommand output:\n${JSON.stringify({ content: [], structuredContent: result, isError: false })}\r\n`,
          exit_code: 0,
        },
      ],
    ] as const) {
      expect(htmlRenderFromToolItem({ toolName, output })).toEqual(reference);
    }
  });
});
