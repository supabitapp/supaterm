import DocumentPages from "./DocumentPages";
import { isMacPlatform } from "~/lib/utils";
import LargeTextViewer from "./LargeTextViewer";
import { act, fakeTimers, render, stubGlobal, type Screen } from "../../../test/render";
import { EnvironmentId, ThreadId } from "@supaterm/contracts/baseSchemas";
import { describe, expect, it, vi } from "vite-plus/test";
import { pauseMediaRequest } from "../../../test/pauseMediaRequest";
import { cdp, page, userEvent } from "vite-plus/test/browser";
import "~/index.css";

const { refresh, assetUrlState } = vi.hoisted(() => ({
  refresh: vi.fn<() => Promise<string | null>>(),
  assetUrlState: vi.fn<() => import("~/assets/assetUrls").AssetUrlState>(),
}));

// Like the real hook, the callback is a new function whenever its resource object is.
let refreshers = new WeakMap<object, () => Promise<string | null>>();
vi.mock(import("~/assets/assetUrls"), async (original) => ({
  ...(await original()),
  useAssetUrlRefresh: (_environmentId, resource) => {
    if (!resource) return refresh;
    let callback = refreshers.get(resource);
    if (!callback) refreshers.set(resource, (callback = () => refresh()));
    return callback;
  },
  useAssetUrlState: assetUrlState,
}));
// The real source view highlights through a worker pool; the text it receives is what matters here.
// Never load the original: its highlighter graph can outlast waitFor on a cold CI browser.
vi.mock(import("./ReadOnlySourcePreview"), () => ({
  default: ({ text, wordWrap }: { text: string; wordWrap?: boolean }) => (
    <pre data-word-wrap={String(wordWrap)}>{text}</pre>
  ),
}));

// The Word engine compiles about 30 MB of WebAssembly in a fresh worker per document, which took
// 10-17 s per test on loaded CI runners. These tests cover fetching, preparation and remounts, so
// the stand-in shows the prepared body's text instead of laying it out.
vi.mock(import("./office/WordDocument"), async () => {
  const { use } = await import("react");
  const { default: Zip } = await import("jszip");
  const texts = new WeakMap<ArrayBuffer, Promise<string>>();
  const read = (bytes: ArrayBuffer) =>
    Zip.loadAsync(bytes)
      .then((zip) => zip.file("word/document.xml")!.async("string"))
      .then((xml) => xml.replace(/<[^>]+>/g, " "));
  return {
    default: ({ bytes }: { bytes: ArrayBuffer }) => {
      let text = texts.get(bytes);
      if (!text) texts.set(bytes, (text = read(bytes)));
      return <pre>{use(text)}</pre>;
    },
  };
});

import { AttachmentFilePreview } from "./AttachmentFilePreview";
import BinaryViewer from "./BinaryViewer";
import type { TextPreviewResult } from "./largeTextProtocol";

// Real worker imports and WASM initialization can exceed waitFor's default second
// when the full browser project runs concurrently on CI.
describe("bounded binary previews", () => {
  it("names archive folders whose paths have leading slashes, repeated slashes or ./", async () => {
    const bytes = new Uint8Array(4608);
    const write = (offset: number, value: string) =>
      bytes.set(new TextEncoder().encode(value), offset);
    const member = (offset: number, name: string, content: string, type = "0") => {
      write(offset, name);
      write(offset + 124, content.length.toString(8).padStart(11, "0") + "\0");
      bytes.fill(32, offset + 148, offset + 156);
      write(offset + 156, type);
      write(
        offset + 148,
        bytes
          .subarray(offset, offset + 512)
          .reduce((sum, byte) => sum + byte, 0)
          .toString(8)
          .padStart(6, "0") + "\0 ",
      );
      write(offset + 512, content);
    };
    member(0, "/a//hello.txt", "nested hello");
    member(1024, "a/hello.txt", "plain hello");
    // `tar cf x.tar .` names every member from "./"; `tar cf x.tar a/./dot.txt` keeps the inner one.
    member(2048, "./a/./dot.ipynb", "dot hello");
    // ...and starts with a directory member for the root itself, named ".".
    member(3072, ".", "", "5");
    member(3584, "a/notes.rtf", "{\\rtf1 rtf hello}");
    const src = URL.createObjectURL(new Blob([bytes]));
    try {
      await using screen = await render(<BinaryViewer src={src} name="paths.tar" kind="archive" />);
      const buttons = () => [
        ...screen.container.querySelectorAll<HTMLButtonElement>("tbody button"),
      ];
      const rows = () => buttons().map((button) => button.textContent);
      const back = () =>
        screen.container.querySelector<HTMLButtonElement>('[aria-label="Back to archive"]')!;
      const preview = () => screen.container.querySelector("pre")?.textContent;
      await vi.waitFor(() => expect(rows()).toEqual(["a"]), 10_000);
      await act(() => buttons()[0]!.click());
      await vi.waitFor(() =>
        expect(rows()).toEqual(["dot.ipynb", "hello.txt", "hello.txt", "notes.rtf"]),
      );
      await act(() => buttons()[1]!.click());
      await vi.waitFor(() => expect(preview()).toContain("nested hello"), 10_000);
      await act(() => back().click());
      await act(() => buttons()[2]!.click());
      await vi.waitFor(() => expect(preview()).toContain("plain hello"), 10_000);
      await act(() => back().click());
      await act(() => buttons()[0]!.click());
      await vi.waitFor(() => expect(preview()).toContain("dot hello"), 10_000);
      await act(() => back().click());
      await act(() => buttons()[3]!.click());
      await vi.waitFor(() => expect(preview()).toContain("rtf hello"), 10_000);
      await act(() => back().click());
      await vi.waitFor(() =>
        expect(rows()).toEqual(["dot.ipynb", "hello.txt", "hello.txt", "notes.rtf"]),
      );
      const parent = () =>
        screen.container.querySelector<HTMLButtonElement>('[aria-label="Parent folder"]')!;
      await act(() => parent().click());
      expect(parent().disabled).toBe(true);
      expect(rows()).toEqual(["a"]);
    } finally {
      URL.revokeObjectURL(src);
    }
  });

  it("opens archive folders at the top of their list", async () => {
    const { default: JSZip } = await import("jszip");
    const zip = new JSZip();
    for (let i = 0; i < 60; i++) {
      zip.file(`root-${String(i).padStart(2, "0")}.txt`, "root");
      zip.file(`z/inner-${String(i).padStart(2, "0")}.txt`, "inner");
    }
    const src = URL.createObjectURL(await zip.generateAsync({ type: "blob" }));
    try {
      await using screen = await render(
        <div className="flex h-[300px] flex-col">
          <BinaryViewer src={src} name="deep.zip" kind="archive" />
        </div>,
      );
      const list = () =>
        screen.container.querySelector("tbody")!.closest<HTMLElement>("[tabindex]")!;
      const button = (name: string) =>
        [...screen.container.querySelectorAll<HTMLButtonElement>("tbody button")].find(
          (candidate) => candidate.textContent === name,
        )!;
      await vi.waitFor(() => expect(button("z")).toBeDefined(), 10_000);
      list().scrollTop = list().scrollHeight;
      expect(list().scrollTop).toBeGreaterThan(0);
      await act(() => button("z").click());
      await vi.waitFor(() => expect(button("inner-00.txt")).toBeDefined());
      expect(list().scrollTop).toBe(0);
      list().scrollTop = list().scrollHeight;
      expect(list().scrollTop).toBeGreaterThan(0);
      await act(() =>
        screen.container.querySelector<HTMLButtonElement>('[aria-label="Parent folder"]')!.click(),
      );
      expect(button("z")).toBeDefined();
      expect(list().scrollTop).toBe(0);
    } finally {
      URL.revokeObjectURL(src);
    }
  });

  it.each([1280])(
    "shows generated SQLite columns and retains picker focus at %i px",
    async (width) => {
      await page.viewport(width, 800);
      const [{ default: initSqlJs }, { default: wasmUrl }] = await Promise.all([
        import("sql.js"),
        import("sql.js/dist/sql-wasm.wasm?url"),
      ]);
      const SQL = await initSqlJs({ locateFile: () => wasmUrl });
      const database = new SQL.Database();
      // Rewrite the index collation through writable_schema because sql.js cannot register custom collations.
      database.run(
        "CREATE TABLE sqliteData (price INTEGER, quantity INTEGER, total INTEGER GENERATED ALWAYS AS (price * quantity) STORED, doubled INTEGER GENERATED ALWAYS AS (price * 2) VIRTUAL); CREATE INDEX by_price ON sqliteData(price); INSERT INTO sqliteData(price, quantity) VALUES (7, 3); CREATE TABLE zzInventory (stock INTEGER); INSERT INTO zzInventory VALUES(42); PRAGMA writable_schema=ON; UPDATE sqlite_schema SET sql='CREATE INDEX by_price ON sqliteData(price COLLATE natsort)' WHERE name='by_price'; PRAGMA writable_schema=OFF;",
      );
      const src = URL.createObjectURL(new Blob([new Uint8Array(database.export())]));
      database.close();
      try {
        await using screen = await render(
          <BinaryViewer src={src} name="orders.sqlite" kind="sqlite" />,
        );
        await vi.waitFor(
          () =>
            expect([...screen.container.querySelectorAll("th")].map((x) => x.textContent)).toEqual([
              "price",
              "quantity",
              "total",
              "doubled",
            ]),
          10_000,
        );
        expect([...screen.container.querySelectorAll("td")].map((x) => x.textContent)).toEqual([
          "7",
          "3",
          "21",
          "14",
        ]);
        const trigger = screen.container.querySelector<HTMLButtonElement>('[aria-label="Table"]')!;
        await act(() => trigger.focus());
        await userEvent.keyboard("{Enter}");
        await expect
          .element(page.getByRole("option", { name: "sqliteData (1 row)" }))
          .toBeVisible();
        await expect
          .element(page.getByRole("option", { name: "zzInventory (1 row)" }))
          .toBeVisible();
        await userEvent.keyboard("{ArrowDown}{Enter}");
        await vi.waitFor(() =>
          expect([...screen.container.querySelectorAll("td")].map((x) => x.textContent)).toEqual([
            "42",
          ]),
        );
        await vi.waitFor(() => expect(document.activeElement).toBe(trigger));
        await userEvent.keyboard("{Enter}");
        await expect
          .element(page.getByRole("option", { name: "zzInventory (1 row)" }))
          .toBeVisible();
        await userEvent.keyboard("{Escape}");
      } finally {
        URL.revokeObjectURL(src);
        await page.viewport(1280, 800);
      }
    },
  );

  it("previews a draft SVG from a data URL, like archive images", async () => {
    const file = new Blob(['<svg xmlns="http://www.w3.org/2000/svg" width="2" height="2"/>'], {
      type: "image/svg+xml",
    });
    await using screen = await render(
      <AttachmentFilePreview
        name="logo.svg"
        mimeType="image/svg+xml"
        sizeBytes={file.size}
        file={file}
      />,
    );
    await vi.waitFor(() =>
      expect(screen.container.querySelector("img")?.getAttribute("src")).toMatch(
        /^data:image\/svg\+xml;base64,/,
      ),
    );
  });

  it("reads a draft SVG again when retry is clicked after a failed read", async () => {
    const file = new Blob(['<svg xmlns="http://www.w3.org/2000/svg" width="2" height="2"/>'], {
      type: "image/svg+xml",
    });
    const read = file.arrayBuffer.bind(file);
    const arrayBuffer = vi
      .fn<() => Promise<ArrayBuffer>>()
      .mockRejectedValueOnce(new Error("read failed"))
      .mockImplementation(read);
    Object.defineProperty(file, "arrayBuffer", { value: arrayBuffer });
    await using screen = await render(
      <AttachmentFilePreview
        name="logo.svg"
        mimeType="image/svg+xml"
        sizeBytes={file.size}
        file={file}
      />,
    );
    await vi.waitFor(() =>
      expect(screen.container.querySelector('[role="alert"]')?.textContent).toContain(
        "The attachment is unavailable.",
      ),
    );
    await screen.getByRole("button", { name: "Try again" }).click();
    await vi.waitFor(() =>
      expect(screen.container.querySelector("img")?.getAttribute("src")).toMatch(
        /^data:image\/svg\+xml;base64,/,
      ),
    );
    expect(arrayBuffer).toHaveBeenCalledTimes(2);
  });
});
import { type OfficeWorkerResult } from "./officePreviewProtocol";
import { previewFailureText } from "./previewFailureMessages";
import { WORD_LIMITS } from "./officeArchive";
import { shouldTypeToFocusComposer } from "~/components/chat/composerFocusRedirect";

describe("large text preview recovery", () => {
  it("retains the workspace viewer across URL renewals and reloads revisions and manual refreshes", async () => {
    const { WorkspaceLargeTextPreview } = await import("./FilePreviewPanel");
    const original = URL.createObjectURL(new Blob(["original\n".repeat(1000)]));
    const changed = URL.createObjectURL(new Blob(["changed\n".repeat(1000)]));
    const workers: Worker[] = [];
    const indexed: Promise<void>[] = [];
    using _worker = stubGlobal(
      "Worker",
      class extends Worker {
        constructor(...args: ConstructorParameters<typeof Worker>) {
          super(...args);
          workers.push(this);
          indexed.push(
            new Promise((resolve) =>
              this.addEventListener("message", (event: MessageEvent<TextPreviewResult>) => {
                if (event.data.type === "meta" && event.data.complete) resolve();
              }),
            ),
          );
        }
      },
    );
    const preview = (mutation: string, key = 0) => (
      <div style={{ display: "flex", flexDirection: "column", height: 400, width: 600 }}>
        <WorkspaceLargeTextPreview
          key={key}
          environmentId={EnvironmentId.make("test")}
          threadRef={{ environmentId: EnvironmentId.make("test"), threadId: ThreadId.make("test") }}
          absolutePath="/repo/large.txt"
          draftCwd={null}
          name="large.txt"
          delimiter={null}
          markdownCwd={null}
          copyContents={{ current: null }}
          preview=""
          // Past the highlighted-source cap, so the worker-backed viewer under test renders.
          sizeBytes={128 * 1024 * 1024}
          workspaceMutationId={mutation}
          revealLine={null}
          revealRequestId={0}
          wordWrap
        />
      </div>
    );
    const state = (url: string, fileRevision?: string) =>
      assetUrlState.mockReturnValue({
        _tag: "Success",
        url,
        expiresAt: Date.now() + 3_600_000,
        ...(fileRevision === undefined ? {} : { fileRevision }),
      });
    refresh.mockResolvedValue(`${original}#renewed`);
    try {
      state(`${original}#initial`, "one");
      await using screen = await render(preview("first"));
      await vi.waitFor(() => expect(workers).toHaveLength(1));
      await vi.waitFor(() => expect(screen.container.textContent).toContain("original"));
      // A cold worker can take longer than waitFor allows to load and index on CI.
      await indexed[0];
      await vi.waitFor(() => expect(screen.container.textContent).toContain("1,000 lines"));
      const viewport = screen.container.querySelector<HTMLElement>('[tabindex="0"]')!;
      await act(() =>
        viewport.dispatchEvent(
          new WheelEvent("wheel", { deltaY: 250, bubbles: true, cancelable: true }),
        ),
      );
      await vi.waitFor(() => expect(viewport.scrollTop).toBeGreaterThan(0));
      const scrollTop = viewport.scrollTop;
      state(`${original}#renewed`, "one");
      await screen.rerender(preview("unrelated-command"));
      expect(screen.container.querySelector('[tabindex="0"]')).toBe(viewport);
      expect(viewport.scrollTop).toBe(scrollTop);
      expect(workers).toHaveLength(1);
      state(`${changed}#updated`, "two");
      await screen.rerender(preview("file-edit"));
      // The prefetched first screen paints before the worker starts, so wait for the worker itself.
      await vi.waitFor(() => expect(workers).toHaveLength(2));
      await vi.waitFor(() => expect(screen.container.textContent).toContain("changed"));
      await screen.rerender(preview("file-edit", 1));
      await vi.waitFor(() => expect(workers).toHaveLength(3));
      await vi.waitFor(() => expect(screen.container.textContent).toContain("changed"));
      state(`${original}#legacy`);
      await screen.rerender(preview("legacy-edit", 1));
      await vi.waitFor(() => expect(workers).toHaveLength(4));
      await vi.waitFor(() => expect(screen.container.textContent).toContain("original"));
      // Without a connection a failure says nothing about the file, so it stays open.
      assetUrlState.mockReturnValue({ _tag: "Failure" });
      await screen.rerender(preview("legacy-edit", 1));
      expect(screen.container.textContent).toContain("original");

      assetUrlState.mockReturnValue({ _tag: "Failure", reason: "missing-file-access" });
      await screen.rerender(preview("legacy-edit", 1));
      expect(screen.container.textContent).toContain("Unable to load file preview.");
      refresh.mockClear();
      refresh.mockImplementation(async () => {
        state(`${changed}#retried`);
        return changed;
      });
      await screen.getByRole("button", { name: "Try again" }).click();
      expect(refresh).toHaveBeenCalledOnce();
      await screen.rerender(preview("legacy-edit", 1));
      await vi.waitFor(() => expect(screen.container.textContent).toContain("changed"));
      expect(screen.container.querySelector('[role="alert"]')).toBeNull();

      // A download that failed with the connection starts again once it is back.
      const alert = () => screen.container.querySelector('[role="alert"]');
      state("blob:gone", "three");
      await screen.rerender(preview("cut", 1));
      await vi.waitFor(() => expect(alert()).not.toBeNull());
      assetUrlState.mockReturnValue({ _tag: "Loading" });
      await screen.rerender(preview("cut", 1));
      expect(alert()).not.toBeNull();
      state(`${original}#reconnected`, "three");
      await screen.rerender(preview("cut", 1));
      await vi.waitFor(() => expect(screen.container.textContent).toContain("original"));
      expect(alert()).toBeNull();
    } finally {
      URL.revokeObjectURL(original);
      URL.revokeObjectURL(changed);
    }
  });

  it("reloads page 1 after the first worker meta reports fewer than a full page", async () => {
    const src = "https://example.test/gb18030-chunked.txt";
    const encoder = new TextEncoder();
    const gbWord = new Uint8Array([0xd6, 0xd0, 0xce, 0xc4]);
    const encodeLine = (index: number) => {
      const prefix = encoder.encode(`row-${String(index).padStart(3, "0")} `);
      const line = new Uint8Array(prefix.length + gbWord.length * 12 + 1);
      line.set(prefix);
      for (let i = 0; i < 12; i++) line.set(gbWord, prefix.length + i * gbWord.length);
      line[line.length - 1] = 0x0a;
      return line;
    };
    const concat = (parts: Uint8Array[]) => {
      const total = parts.reduce((sum, part) => sum + part.length, 0);
      const out = new Uint8Array(total);
      let offset = 0;
      for (const part of parts) {
        out.set(part, offset);
        offset += part.length;
      }
      return out;
    };
    const firstChunk = concat(Array.from({ length: 10 }, (_, i) => encodeLine(i)));
    const secondChunk = concat(Array.from({ length: 110 }, (_, i) => encodeLine(i + 10)));
    const full = concat([firstChunk, secondChunk]);
    const realFetch = globalThis.fetch.bind(globalThis);
    using _fetch = stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        if (String(input) !== src) return realFetch(input, init);
        return new Response(full, {
          status: 206,
          headers: {
            "content-length": String(full.length),
            "content-range": `bytes 0-${full.length - 1}/${full.length}`,
          },
        });
      }),
    );
    const workerUrls: string[] = [];
    const NativeWorker = Worker;
    let firstMetaSeen = false;
    let indexed = false;
    using _worker = stubGlobal(
      "Worker",
      class extends NativeWorker {
        constructor(url: string | URL, options?: WorkerOptions) {
          const target = String(url);
          const wrapperUrl = URL.createObjectURL(
            new Blob(
              [
                `const queued = [];
const forward = (event) => queued.push(event);
self.addEventListener("message", forward);
const realFetch = self.fetch.bind(self);
const firstChunk = new Uint8Array(${JSON.stringify([...firstChunk])});
const secondChunk = new Uint8Array(${JSON.stringify([...secondChunk])});
self.fetch = async (input, init) => {
  if (String(input) !== ${JSON.stringify(src)}) return realFetch(input, init);
  let sent = 0;
  return new Response(
    new ReadableStream({
      pull(controller) {
        if (sent === 0) controller.enqueue(firstChunk);
        else if (sent === 1) controller.enqueue(secondChunk);
        else controller.close();
        sent++;
      },
    }),
    {
      status: 200,
      headers: { "content-length": String(firstChunk.length + secondChunk.length) },
    },
  );
};
await import(${JSON.stringify(target)});
self.removeEventListener("message", forward);
for (const event of queued) self.dispatchEvent(new MessageEvent("message", { data: event.data }));`,
              ],
              { type: "text/javascript" },
            ),
          );
          workerUrls.push(wrapperUrl);
          super(wrapperUrl, options);
          this.addEventListener("message", (event: MessageEvent<TextPreviewResult>) => {
            if (event.data.type !== "meta") return;
            if (!firstMetaSeen && event.data.count <= 32) firstMetaSeen = true;
            if (event.data.complete) indexed = true;
          });
        }
      },
    );
    try {
      await using screen = await render(
        <div style={{ display: "flex", flexDirection: "column", height: 400, width: 600 }}>
          <LargeTextViewer name="gb18030-chunked.txt" src={src} delimiter={null} />
        </div>,
      );
      await vi.waitFor(() => expect(firstMetaSeen && indexed).toBe(true), { timeout: 10_000 });
      await vi.waitFor(() => expect(screen.container.textContent).toContain("120 lines"));
      const viewport = screen.container.querySelector<HTMLElement>('[tabindex="0"]')!;
      await act(() => {
        viewport.scrollTop = 32 * 29;
        viewport.dispatchEvent(new Event("scroll", { bubbles: true }));
      });
      await vi.waitFor(() => {
        const row = screen.container.querySelector('[data-preview-row="32"]')?.textContent ?? "";
        expect(row).toContain("row-032 ");
        expect(row).toContain("中文");
        expect(row).not.toContain("\uFFFD");
      });
    } finally {
      for (const workerUrl of workerUrls) URL.revokeObjectURL(workerUrl);
    }
  });
});

it("cancels a sent video's pending download when its preview closes", async () => {
  await using request = await pauseMediaRequest("pending-attachment.mp4");
  refresh.mockReset().mockResolvedValue(request.src);
  await using screen = await render(
    <AttachmentFilePreview
      name="clip.mp4"
      mimeType="video/mp4"
      sizeBytes={1_000_000}
      asset={{ environmentId: EnvironmentId.make("test"), attachmentId: "clip" }}
    />,
  );
  await request.started;
  await screen.unmount();
  expect(await request.canceled).toBe(true);
  expect(request.count).toBe(1);
});

it("keeps an open attachment through fresh asset objects and a dropped connection", async () => {
  const url = URL.createObjectURL(new Blob(["open text"]));
  refresh.mockReset().mockResolvedValue(url);
  const preview = () => (
    <AttachmentFilePreview
      name="report.txt"
      mimeType="text/plain"
      sizeBytes={9}
      asset={{ environmentId: EnvironmentId.make("test"), attachmentId: "report" }}
    />
  );
  try {
    await using screen = await render(preview());
    await expect.element(screen.getByText("open text")).toBeVisible();
    // FilePreviewPanel rebuilds `asset` when an agent command completes.
    await screen.rerender(preview());
    expect(refresh).toHaveBeenCalledTimes(1);
    // Losing the route gives the real hook a new callback that has no URL to give.
    refreshers = new WeakMap();
    refresh.mockResolvedValue(null);
    await screen.rerender(preview());
    await expect.element(screen.getByText("open text")).toBeVisible();
  } finally {
    URL.revokeObjectURL(url);
  }
});

it("keeps an open HTML page while disconnected and loads it again after reconnecting", async () => {
  const [first, second] = ["first", "second"].map((text) =>
    URL.createObjectURL(new Blob([text], { type: "text/html" })),
  );
  refresh.mockReset().mockResolvedValue(first!);
  const preview = () => (
    <AttachmentFilePreview
      name="report.html"
      mimeType="text/html"
      sizeBytes={5}
      asset={{ environmentId: EnvironmentId.make("test"), attachmentId: "page" }}
    />
  );
  const sources = (screen: Screen) =>
    [...screen.container.querySelectorAll("iframe")].map((frame) => frame.src);
  try {
    await using screen = await render(preview());
    await vi.waitFor(() => expect(sources(screen)).toEqual([first]));
    refreshers = new WeakMap();
    refresh.mockResolvedValue(null);
    await screen.rerender(preview());
    expect(sources(screen)).toEqual([first]);
    refreshers = new WeakMap();
    refresh.mockResolvedValue(second!);
    await screen.rerender(preview());
    await vi.waitFor(() => expect(sources(screen)).toEqual([second]));
  } finally {
    URL.revokeObjectURL(first!);
    URL.revokeObjectURL(second!);
  }
});

it("stays in HTML source mode when the file cannot be decoded", async () => {
  const file = new File(["<p>hello</p>\0"], "page.html", { type: "text/html" });
  await using screen = await render(
    <AttachmentFilePreview
      name={file.name}
      mimeType={file.type}
      sizeBytes={file.size}
      file={file}
    />,
  );
  await screen.getByRole("button", { name: "Show HTML source" }).click();
  await expect.element(screen.getByText("No preview for this file")).toBeVisible();
  expect(screen.container.querySelector("iframe")).toBeNull();
  await screen.getByRole("button", { name: "Show rendered page" }).click();
  await vi.waitFor(() => expect(screen.container.querySelector("iframe")).not.toBeNull());
});

it.each([
  ["NOTICE.doc", "application/octet-stream"],
  ["report.xls", "application/vnd.ms-excel"],
] as const)("keeps binary %s out of the text viewer", async (name, mimeType) => {
  // Word and Excel both use the OLE compound file header.
  const header = new Uint8Array([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1, 0, 0, 0, 0]);
  const file = new File([header], name, { type: mimeType });
  await using screen = await render(
    <AttachmentFilePreview name={name} mimeType={mimeType} sizeBytes={file.size} file={file} />,
  );
  await expect.element(screen.getByText("No preview for this file")).toBeVisible();
  expect(screen.getByRole("button", { name: "Copy contents" }).query()).toBeNull();
  expect(screen.getByRole("button", { name: "Try again" }).query()).toBeNull();
});

it.each([["two.csv", "text/csv", "name,count\nAda,1\nGrace,2\n", "2 rows · 2 columns ·"]] as const)(
  "labels the counts of %s in the status line",
  async (name, mimeType, text, label) => {
    const file = new Blob([text], { type: mimeType });
    await using screen = await render(
      <AttachmentFilePreview name={name} mimeType={mimeType} sizeBytes={file.size} file={file} />,
    );
    const status = () => screen.container.querySelector('[role="status"]')?.textContent ?? "";
    // A cold large-text worker can take longer than waitFor's default to boot on CI.
    await vi.waitFor(() => expect(status()).toMatch(/ [KM]?B$/), { timeout: 10_000 });
    expect(status()).toContain(label);
  },
);

it.each([false])(
  "rejects excessive archive entries before JSZip (directories: %s)",
  async (directories) => {
    const { default: JSZip } = await import("jszip");
    const { prepareOffice } = await import("./officeArchive");
    const archive = new JSZip();
    for (let i = 0; i < 4096; i++)
      archive.file(`entry-${i}${directories ? "/" : ".txt"}`, "", { dir: directories });
    const bytes = await archive.generateAsync({ type: "arraybuffer" });
    const load = vi.spyOn(JSZip, "loadAsync");
    try {
      await expect(prepareOffice(bytes, "docx")).rejects.toThrow("2,048 entries");
      expect(load).not.toHaveBeenCalled();
      // The actual central-directory records must also be bounded if EOCD lies.
      const view = new DataView(bytes);
      view.setUint16(bytes.byteLength - 22 + 8, 1, true);
      view.setUint16(bytes.byteLength - 22 + 10, 1, true);
      await expect(prepareOffice(bytes, "docx")).rejects.toThrow("2,048 entries");
      expect(load).not.toHaveBeenCalled();
    } finally {
      load.mockRestore();
    }
  },
);

it("rejects oversized embedded images before decoding pixels and retains ordinary images", async () => {
  const { officeImageBitmap } = await import("./office/image-bitmap");
  const canvas = new OffscreenCanvas(2, 3);
  canvas.getContext("2d");
  const blob = await canvas.convertToBlob({ type: "image/png" });
  const bytes = await blob.arrayBuffer();
  new DataView(bytes).setUint32(16, 12000);
  new DataView(bytes).setUint32(20, 12000);
  const decode = vi.spyOn(globalThis, "createImageBitmap");
  try {
    await expect(officeImageBitmap(new Blob([bytes]))).rejects.toThrow("pixel limit");
    expect(decode).not.toHaveBeenCalled();
    const bitmap = await officeImageBitmap(blob);
    expect([bitmap.width, bitmap.height]).toEqual([2, 3]);
    bitmap.close();
  } finally {
    decode.mockRestore();
  }
});

it.each(["paragraphs"])("bounds excessive Word %s before rendering DOM", async (scenario) => {
  const { default: JSZip } = await import("jszip");
  const archive = new JSZip();
  const body = ["paragraphs", "section after prefix", "oversized section"].includes(scenario)
    ? "<w:p><w:r><w:t>x</w:t></w:r></w:p>".repeat(200_000)
    : scenario === "runs"
      ? `<w:p>${"<w:r><w:t>x</w:t></w:r>".repeat(50_001)}</w:p>`
      : scenario === "tables"
        ? "<w:tbl/>".repeat(2 * WORD_LIMITS.bodyElements)
        : scenario === "XML bytes"
          ? `<w:p><w:r><w:t>${"x".repeat(2 * 1024 * 1024)}</w:t></w:r></w:p>`
          : "<w:p/>";
  const section =
    '<w:sectPr><w:pgSz w:w="16838" w:h="11906" w:orient="landscape"/><w:pgMar w:top="1440" w:left="1440" w:bottom="1440" w:right="1440"/></w:sectPr>';
  archive.file(
    "word/document.xml",
    `<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>${body}${scenario === "section after prefix" ? '<w:p xmlns:s="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:pPr><s:sectPr><s:pgSz s:w="11906" s:h="16838"/></s:sectPr></w:pPr></w:p>' : ""}${scenario === "oversized section" ? `<w:sectPr>${"<w:cols/>".repeat(2_001)}</w:sectPr>` : section}</w:body></w:document>`,
  );
  if (scenario === "auxiliary XML" || scenario === "renamed XML")
    archive.file(
      scenario === "renamed XML" ? "word/footnotes.dat" : "word/footnotes.xml",
      `<w:footnotes>${"<w:p/>".repeat(WORD_LIMITS.auxiliaryMarkup + 1)}</w:footnotes>`,
    );
  const file = await archive.generateAsync({ type: "blob", compression: "DEFLATE" });
  const src = URL.createObjectURL(file);
  try {
    const worker = new Worker(new URL("./officePreview.worker.ts", import.meta.url), {
      type: "module",
    });
    try {
      const result = await new Promise<OfficeWorkerResult>((resolve) => {
        worker.addEventListener(
          "message",
          (event: MessageEvent<OfficeWorkerResult>) => resolve(event.data),
          { once: true },
        );
        void file
          .arrayBuffer()
          .then((bytes) => worker.postMessage({ type: "open", kind: "docx", bytes }, [bytes]));
      });
      if (
        scenario === "auxiliary XML" ||
        scenario === "renamed XML" ||
        scenario === "oversized section"
      ) {
        expect(failureText(result)).toContain("Preview limited");
      } else {
        expect(result.type).toBe("docx");
        if (result.type !== "docx") throw new Error("Expected a Word prefix");
        expect(result.truncated).toBe(true);
        const bounded = await JSZip.loadAsync(result.bytes);
        const markup = await bounded.file("word/document.xml")!.async("string");
        {
          const xml = markup;
          const document = new DOMParser().parseFromString(xml, "application/xml");
          expect(document.querySelector("parsererror")).toBeNull();
          const bodies = document.getElementsByTagNameNS("*", "body");
          expect(bodies).toHaveLength(1);
          const section = bodies[0]!.lastElementChild!;
          expect(section.localName).toBe("sectPr");
          const size = section.getElementsByTagNameNS("*", "pgSz")[0]!;
          expect(size.getAttributeNS(section.namespaceURI, "w")).toBe(
            scenario === "section after prefix" ? "11906" : "16838",
          );
          expect(size.getAttributeNS(section.namespaceURI, "orient")).toBe(
            scenario === "section after prefix" ? null : "landscape",
          );
        }
        expect(markup.length).toBeLessThan(body.length);
        expect(markup.length).toBeLessThanOrEqual(WORD_LIMITS.bodyBytes);
        expect(markup.match(/<(?![!?/])/g)!.length).toBeLessThanOrEqual(WORD_LIMITS.bodyTags);
      }
    } finally {
      worker.terminate();
    }
  } finally {
    URL.revokeObjectURL(src);
  }
});

it.each(["ordinary parts", "python-docx package", "default template styles"])(
  "retains Word %s without a limit warning",
  async (scenario) => {
    const { default: JSZip } = await import("jszip");
    const archive = new JSZip();
    const ns = "http://schemas.openxmlformats.org/wordprocessingml/2006/main";
    const r = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
    const text = (value: string) => `<w:p><w:r><w:t>${value}</w:t></w:r></w:p>`;
    archive.file(
      "_rels/.rels",
      `<Relationships><Relationship Id="doc" Type="${r}/officeDocument" Target="word/document.xml"/></Relationships>`,
    );
    if (scenario === "python-docx package" || scenario === "binary package properties") {
      const packageRelationships = "http://schemas.openxmlformats.org/package/2006/relationships";
      archive.file(
        "_rels/.rels",
        `<Relationships xmlns="${packageRelationships}"><Relationship Id="doc" Type="${r}/officeDocument" Target="word/document.xml"/><Relationship Id="thumbnail" Type="${packageRelationships}/metadata/thumbnail" Target="docProps/thumbnail.jpeg"/><Relationship Id="core" Type="${packageRelationships}/metadata/core-properties" Target="docProps/core.xml"/><Relationship Id="app" Type="${r}/extended-properties" Target="docProps/app.xml"/><Relationship Id="custom" Type="${r}/custom-properties" Target="docProps/custom.xml"/><Relationship Id="signature" Type="${packageRelationships}/digital-signature/origin" Target="_xmlsignatures/origin.sigs"/></Relationships>`,
      );
      archive.file(
        "[Content_Types].xml",
        '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="jpeg" ContentType="image/jpeg"/><Default Extension="xml" ContentType="application/xml"/><Default Extension="sigs" ContentType="application/vnd.openxmlformats-package.digital-signature-origin"/></Types>',
      );
      archive.file(
        "docProps/thumbnail.jpeg",
        new Uint8Array([255, 216, 255, 224, 0, 16, 74, 70, 73, 70]),
      );
      archive.file("_xmlsignatures/origin.sigs", new Uint8Array());
      for (const part of ["core", "app", "custom"])
        archive.file(`docProps/${part}.xml`, '<properties xmlns="urn:properties"/>');
      if (scenario === "binary package properties") {
        const roles = [
          `${packageRelationships}/metadata/core-properties`,
          `${r}/extended-properties`,
          `${packageRelationships}/metadata/custom-properties`,
          `${packageRelationships}/digital-signature/signature`,
        ];
        archive.file(
          "_rels/.rels",
          `<Relationships><Relationship Id="doc" Type="${r}/officeDocument" Target="word/document.xml"/>${roles.map((role, i) => `<Relationship Id="metadata${i}" Type="${role}" Target="docProps/metadata${i}.dat"/>`).join("")}</Relationships>`,
        );
        for (const i of roles.keys())
          archive.file(`docProps/metadata${i}.dat`, new Uint8Array([255, 216, 255, 0]));
      }
    }
    const ordinary = scenario === "ordinary parts";
    archive.file(
      "word/document.xml",
      `<w:document xmlns:w="${ns}" xmlns:r="${r}"><w:body>${text("ordinary body")}<w:p><w:pPr><w:pStyle w:val="s19"/></w:pPr><w:r><w:t>styled body</w:t>${ordinary ? '<w:footnoteReference w:id="1"/><w:footnoteReference w:id="1"/><w:endnoteReference w:id="1"/><w:commentReference w:id="1"/>' : ""}</w:r></w:p><w:sectPr>${ordinary ? '<w:headerReference w:type="default" r:id="header"/><w:footerReference w:type="default" r:id="footer"/>' : ""}</w:sectPr></w:body></w:document>`,
    );
    archive.file(
      "word/_rels/document.xml.rels",
      `<Relationships>${["header", "footer", "footnotes", "endnotes", "comments", "fontTable", "styles"].map((role) => `<Relationship Id="${role}" Type="${r}/${role}" Target="${role}.xml"/>`).join("")}</Relationships>`,
    );
    for (const [role, root] of [
      ["header", "hdr"],
      ["footer", "ftr"],
    ])
      archive.file(
        `word/${role}.xml`,
        `<w:${root} xmlns:w="${ns}">${text(`${role} retained`)}</w:${root}>`,
      );
    for (const role of ["footnotes", "endnotes", "comments"])
      archive.file(
        `word/${role}.xml`,
        `<w:${role} xmlns:w="${ns}"><w:${role.slice(0, -1)} w:id="1" w:author="reviewer" w:date="2026-10-01T00:00:00Z">${text(`${role} retained`)}</w:${role.slice(0, -1)}></w:${role}>`,
      );
    archive.file(
      "word/fontTable.xml",
      `<w:fonts xmlns:w="${ns}"><w:font w:name="unused"/></w:fonts>`,
    );
    archive.file(
      "word/styles.xml",
      `<w:styles xmlns:w="${ns}"><w:docDefaults/><w:style w:type="paragraph" w:styleId="base"><w:rPr><w:b/></w:rPr></w:style>${Array.from({ length: 20 }, (_, i) => `<w:style w:styleId="s${i}" w:type="paragraph">${scenario === "inherited styles" ? '<w:basedOn w:val="base"/>' : ""}<w:rPr><w:color w:val="123456"/></w:rPr></w:style>`).join("")}</w:styles>`,
    );
    if (scenario === "default template styles") {
      const heading =
        '<w:style w:type="paragraph" w:styleId="s19"><w:basedOn w:val="Normal"/><w:link w:val="HeadingChar"/><w:pPr><w:spacing w:after="120"/></w:pPr><w:rPr><w:b/><w:sz w:val="32"/><w:color w:val="123456"/></w:rPr></w:style>';
      const conditions = [
        "wholeTable",
        "firstRow",
        "lastRow",
        "firstCol",
        "lastCol",
        "band1Horz",
        "band2Horz",
        "band1Vert",
        "band2Vert",
      ];
      archive.file(
        "word/styles.xml",
        `<w:styles xmlns:w="${ns}"><w:docDefaults><w:rPrDefault><w:rPr><w:sz w:val="22"/></w:rPr></w:rPrDefault></w:docDefaults><w:latentStyles>${Array.from({ length: 276 }, (_, i) => `<w:lsdException w:name="latent ${i}" w:semiHidden="0" w:uiPriority="99"/>`).join("")}</w:latentStyles><w:style w:type="paragraph" w:styleId="Normal"/><w:style w:type="character" w:styleId="HeadingChar"><w:rPr><w:b/></w:rPr></w:style>${heading}${Array.from({ length: 61 }, (_, i) => `<w:style w:type="paragraph" w:styleId="p${i}"><w:basedOn w:val="Normal"/><w:pPr><w:spacing w:after="120"/></w:pPr><w:rPr><w:color w:val="123456"/></w:rPr></w:style>`).join("")}${Array.from({ length: 100 }, (_, i) => `<w:style w:type="table" w:styleId="Table${i}">${i ? '<w:basedOn w:val="Table0"/>' : ""}<w:tblPr><w:tblCellMar><w:top w:w="0"/><w:left w:w="108"/><w:bottom w:w="0"/><w:right w:w="108"/></w:tblCellMar></w:tblPr>${conditions.map((type) => `<w:tblStylePr w:type="${type}"><w:pPr><w:spacing w:after="0"/></w:pPr><w:rPr><w:b/><w:color w:val="123456"/></w:rPr><w:tcPr><w:shd w:fill="D9E2F3"/></w:tcPr></w:tblStylePr>`).join("")}</w:style>`).join("")}</w:styles>`,
      );
      archive.file(
        "word/_rels/document.xml.rels",
        (await archive.file("word/_rels/document.xml.rels")!.async("string")).replace(
          "</Relationships>",
          `<Relationship Id="numbering" Type="${r}/numbering" Target="numbering.xml"/></Relationships>`,
        ),
      );
      archive.file(
        "word/numbering.xml",
        `<w:numbering xmlns:w="${ns}">${Array.from({ length: 9 }, (_, i) => `<w:abstractNum w:abstractNumId="${i}"><w:multiLevelType w:val="singleLevel"/><w:lvl w:ilvl="0"><w:start w:val="1"/><w:numFmt w:val="decimal"/><w:lvlText w:val="%1."/><w:lvlJc w:val="left"/><w:pPr><w:tabs><w:tab w:val="num" w:pos="720"/></w:tabs><w:ind w:left="720" w:hanging="360"/></w:pPr></w:lvl></w:abstractNum><w:num w:numId="${i + 1}"><w:abstractNumId w:val="${i}"/></w:num>`).join("")}</w:numbering>`,
      );
      const document = await archive.file("word/document.xml")!.async("string");
      archive.file(
        "word/document.xml",
        document.replace(
          "<w:sectPr>",
          '<w:tbl><w:tblPr><w:tblStyle w:val="Table99"/></w:tblPr><w:tblGrid><w:gridCol w:w="2000"/></w:tblGrid><w:tr><w:tc><w:p><w:r><w:t>styled cell</w:t></w:r></w:p></w:tc></w:tr></w:tbl><w:sectPr>',
        ),
      );
    }
    const { prepareOffice } = await import("./officeArchive");
    const prepared = await prepareOffice(
      await archive.generateAsync({ type: "arraybuffer", compression: "DEFLATE" }),
      "docx",
    );
    expect(prepared.truncated).toBe(false);
    const bounded = await JSZip.loadAsync(prepared.bytes);
    const markup = await bounded.file("word/document.xml")!.async("string");
    expect(markup).toContain("ordinary body");
    expect(markup).toContain("styled body");
    expect(bounded.file("word/styles.xml")).not.toBeNull();
    if (scenario === "default template styles") {
      expect(markup).toContain("styled cell");
      expect(await bounded.file("word/styles.xml")!.async("string")).toContain(
        'w:styleId="Table99"',
      );
    }
    if (ordinary) {
      expect(markup).toMatch(/<w:headerReference/);
      expect(markup).toMatch(/<w:footerReference/);
      for (const role of ["header", "footer", "footnotes", "endnotes", "comments"])
        expect(await bounded.file(`word/${role}.xml`)!.async("string")).toContain(
          `${role} retained`,
        );
    }
  },
);

it.each(["XFD200"])("bounds spreadsheet cells at %s before padding", async (ref) => {
  const { default: JSZip } = await import("jszip");
  const archive = new JSZip();
  archive.file(
    "xl/workbook.xml",
    '<workbook xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="Sheet" sheetId="1" r:id="rId1"/></sheets></workbook>',
  );
  // A nonstandard relationship target must get the same bounds.
  archive.file(
    "xl/_rels/workbook.xml.rels",
    '<Relationships><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="custom.xml"/></Relationships>',
  );
  archive.file(
    "xl/custom.xml",
    `<worksheet><dimension ref="A1:${ref}"/><sheetData><row r="1"><c r="A1"><v>7</v></c></row><row r="${ref.replace(/\D/g, "")}">${ref === "XFD300" ? `<c r="${ref}" s="1"/>` : `<c r="${ref}"><v>9</v></c>`}</row></sheetData></worksheet>`,
  );
  const bytes = await archive.generateAsync({ type: "arraybuffer" });
  const worker = new Worker(new URL("./officePreview.worker.ts", import.meta.url), {
    type: "module",
  });
  try {
    const result = await new Promise<OfficeWorkerResult>((resolve) => {
      worker.addEventListener(
        "message",
        (event: MessageEvent<OfficeWorkerResult>) => resolve(event.data),
        { once: true },
      );
      worker.postMessage({ type: "open", kind: "xlsx", bytes }, [bytes]);
    });
    if (ref === "AZ9999999" || ref === "XFD1048576") {
      expect(failureText(result)).toContain(ref === "AZ9999999" ? "invalid" : "preview limit");
    } else {
      expect(result.type).toBe("xlsx");
      if (result.type !== "xlsx") throw new Error("Expected workbook values");
      const bounded = await JSZip.loadAsync(result.bytes);
      const sheet = new DOMParser().parseFromString(
        await bounded.file("xl/custom.xml")!.async("string"),
        "application/xml",
      );
      expect(sheet.querySelector('c[r="A1"] v')?.textContent).toBe("7");
      expect(sheet.querySelectorAll("row").length).toBeLessThanOrEqual(500);
      expect(result.truncated).toBe(ref === "XFD200" || ref === "XFD300");
      if (ref === "AX500") expect(sheet.querySelector('c[r="AX500"] v')?.textContent).toBe("9");
      else expect(sheet.querySelector('c[r="' + ref + '"]')).toBeNull();
    }
  } finally {
    worker.terminate();
  }
});

it("keeps spreadsheet dates on their calendar day west of UTC", async () => {
  const { default: JSZip } = await import("jszip");
  const archive = new JSZip();
  archive.file(
    "xl/workbook.xml",
    '<workbook xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="Dates" sheetId="1" r:id="rId1"/></sheets></workbook>',
  );
  archive.file(
    "xl/_rels/workbook.xml.rels",
    '<Relationships><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/></Relationships>',
  );
  archive.file(
    "xl/styles.xml",
    '<styleSheet><cellXfs><xf numFmtId="0"/><xf numFmtId="14"/></cellXfs></styleSheet>',
  );
  archive.file(
    "xl/worksheets/sheet1.xml",
    '<worksheet><sheetData><row r="1"><c r="A1" s="1"><v>46023</v></c></row></sheetData></worksheet>',
  );
  const bytes = await archive.generateAsync({ type: "arraybuffer" });
  const workerModule = new URL(
    "./office/spreadsheet.worker.ts?worker_file&type=module",
    import.meta.url,
  ).href;
  // Give the worker a west-of-UTC default while preserving explicit format options.
  const bootstrap = URL.createObjectURL(
    new Blob(
      [
        `
    const NativeURL = URL;
    globalThis.URL = class extends NativeURL {
      constructor(input, base) { super(input, base?.startsWith("blob:") ? ${JSON.stringify(location.href)} : base); }
    };
    const format = Date.prototype.toLocaleDateString;
    Date.prototype.toLocaleDateString = function(locale, options) {
      return format.call(this, "en-US", { timeZone: "America/Los_Angeles", ...options });
    };
    await import(${JSON.stringify(workerModule)});
    postMessage({ type: "ready" });
  `,
      ],
      { type: "text/javascript" },
    ),
  );
  const worker = new Worker(bootstrap, { type: "module" });
  try {
    await new Promise<void>((resolve, reject) => {
      worker.addEventListener(
        "message",
        (event) => {
          if (event.data.type === "ready") resolve();
        },
        { once: true },
      );
      worker.addEventListener("error", (event) => reject(new Error(event.message)), { once: true });
    });
    const { createWorkerClient } = await import("./office/worker-rpc");
    const client = createWorkerClient<import("./office/sheet-protocol").SheetMethods>(worker);
    await client.call(
      "open",
      {
        bytes,
        view: { digitWidth: 7, themeFonts: { major: "Calibri Light", minor: "Calibri" } },
      },
      { transfer: [bytes] },
    );
    const cells = await client.call("cells", {
      sheet: 0,
      range: { top: 0, bottom: 0, left: 0, right: 0 },
    });
    expect(cells[0]![0]).toMatch(/^1\/1\/(26|2026)$/);
  } finally {
    worker.terminate();
    URL.revokeObjectURL(bootstrap);
  }
});

it.each([100])("prepares all %i pages of a table-heavy Word report", async (pages) => {
  const { default: JSZip } = await import("jszip");
  const archive = new JSZip();
  const paragraph = (text: string) =>
    `<w:p><w:pPr><w:spacing w:after="120"/><w:jc w:val="left"/></w:pPr><w:r><w:rPr><w:rFonts w:ascii="Calibri"/><w:sz w:val="22"/></w:rPr><w:t>${text}</w:t></w:r></w:p>`;
  archive.file(
    "word/document.xml",
    `<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>${Array.from({ length: pages }, (_, page) => paragraph(`page ${page + 1}`) + `<w:tbl>${Array.from({ length: 10 }, () => `<w:tr>${Array.from({ length: 5 }, () => `<w:tc><w:tcPr><w:tcW w:w="1800"/></w:tcPr>${paragraph("report entry")}</w:tc>`).join("")}</w:tr>`).join("")}</w:tbl>`).join("")}</w:body></w:document>`,
  );
  archive.file(
    "_rels/.rels",
    '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>',
  );
  archive.file(
    "[Content_Types].xml",
    '<Types><Default Extension="png" ContentType="image/png"/></Types>',
  );
  // Binary media must not consume the document's markup budget.
  archive.file("word/media/image.png", new Uint8Array(2_500_000));
  const file = await archive.generateAsync({ type: "blob", compression: "DEFLATE" });
  await using screen = await render(
    <AttachmentFilePreview
      name="report.docx"
      mimeType="application/octet-stream"
      file={file}
      sizeBytes={file.size}
    />,
  );
  // The first Office preview in the file loads the lazy viewer chain and the preparation worker.
  await vi.waitFor(() => expect(screen.container.textContent).toContain("page " + pages), {
    timeout: 10_000,
  });
  expect(screen.container.textContent).not.toContain("Preview limited");
  expect(screen.container.querySelector('[role="alert"]')).toBeNull();
});

it("finds text in a rendered Markdown attachment while focus is on the panel header", async () => {
  const file = new Blob(
    [
      "# Notes\n\nThe **quarter**master signs.\n\nA second quartermaster waits.\n\nQuartermaster.\n",
    ],
    { type: "text/markdown" },
  );
  await using screen = await render(
    <div data-preview-panel-mode="inline">
      <AttachmentFilePreview
        name="notes.md"
        mimeType={file.type}
        sizeBytes={file.size}
        file={file}
      />
    </div>,
  );
  await expect.element(screen.getByText("A second quartermaster waits.")).toBeVisible();
  // Where focus is after "Show rendered markdown": on the header, outside the rendered text.
  (screen.getByRole("button", { name: "Show markdown source" }).element() as HTMLElement).focus();
  await userEvent.keyboard("{ControlOrMeta>}f{/ControlOrMeta}");
  const find = screen.getByRole("searchbox", { name: "Find in file" });
  await expect.element(find).toHaveFocus();
  const marked = () => document.querySelector("[data-file-find-highlights]");
  // Whitespace-only queries do not start a search, paint space highlights, or show a count.
  await userEvent.keyboard("   ");
  expect(screen.container.querySelector('[role="status"]')).toBeNull();
  expect(marked()).toBeNull();
  expect(CSS.highlights.get("supaterm-file-find")?.size ?? 0).toBe(0);
  await expect.element(screen.getByRole("button", { name: "Next match" })).toBeDisabled();
  // The first match starts in bold text and ends outside it.
  await find.fill("quartermaster");
  await expect.element(screen.getByRole("status")).toHaveTextContent("1/3");
  await userEvent.keyboard("{Enter}");
  await expect.element(screen.getByRole("status")).toHaveTextContent("2/3");
  await userEvent.keyboard("{ControlOrMeta>}g{/ControlOrMeta}");
  await expect.element(screen.getByRole("status")).toHaveTextContent("3/3");
  await userEvent.keyboard("{ControlOrMeta>}{Shift>}G{/Shift}{/ControlOrMeta}");
  await expect.element(screen.getByRole("status")).toHaveTextContent("2/3");
  // The match styles in index.css apply only under this marker.
  expect(marked()?.textContent).toContain("A second quartermaster waits.");
  // Literal leading/trailing spaces on meaningful queries exclude the standalone "Quartermaster." match.
  await find.fill(" quartermaster");
  await expect.element(screen.getByRole("status")).toHaveTextContent("1/2");
  await find.fill("quartermaster ");
  await expect.element(screen.getByRole("status")).toHaveTextContent("1/2");
  await find.fill(" ");
  await expect.element(screen.getByRole("status")).not.toBeInTheDocument();
  expect(marked()).toBeNull();
  expect(CSS.highlights.get("supaterm-file-find")?.size ?? 0).toBe(0);
  await expect.element(screen.getByRole("button", { name: "Next match" })).toBeDisabled();
  await find.fill("quartermaster");
  await expect.element(screen.getByRole("status")).toHaveTextContent("1/3");
  // Finding again from a step button must not make that soon-unmounted button the return target.
  await userEvent.click(screen.getByRole("button", { name: "Next match" }));
  await userEvent.keyboard("{ControlOrMeta>}f{/ControlOrMeta}");
  await expect.element(find).toHaveFocus();
  await userEvent.keyboard("{Escape}");
  await expect.element(find).not.toBeInTheDocument();
  expect(marked()).toBeNull();
  await expect.element(screen.getByRole("button", { name: "Show markdown source" })).toHaveFocus();
});

it("pages a rendered Markdown attachment with Space and Shift+Space instead of typing into the composer", async () => {
  const file = new Blob(
    [Array.from({ length: 40 }, (_, i) => `## Section ${i + 1}\n\nText.\n`).join("\n")],
    { type: "text/markdown" },
  );
  const typed: string[] = [];
  const redirect = (event: KeyboardEvent) => {
    if (!shouldTypeToFocusComposer(event)) return;
    event.preventDefault();
    typed.push(event.key);
  };
  await using screen = await render(
    <div data-preview-panel-mode="inline" className="flex h-[400px]">
      <AttachmentFilePreview
        name="long.md"
        mimeType={file.type}
        sizeBytes={file.size}
        file={file}
      />
    </div>,
  );
  window.addEventListener("keydown", redirect, true);
  using _redirect = {
    [Symbol.dispose]: () => window.removeEventListener("keydown", redirect, true),
  };
  await expect.element(screen.getByText("Section 1", { exact: true })).toBeVisible();
  const scroller = screen.container
    .querySelector<HTMLElement>("[data-markdown-find-row]")!
    .closest<HTMLElement>('[data-slot="scroll-area-viewport"]')!;
  await userEvent.click(screen.getByText("Section 1", { exact: true }));
  // Space pages with a smooth scroll; a key pressed mid-animation stops short of the edge.
  const settled = new Promise((resolve) =>
    scroller.addEventListener("scrollend", resolve, { once: true }),
  );
  await userEvent.keyboard(" ");
  expect(typed).toEqual([]);
  await settled;
  const paged = scroller.scrollTop;
  expect(paged).toBeGreaterThan(0);
  await userEvent.keyboard("{Shift>} {/Shift}");
  await vi.waitFor(() => expect(scroller.scrollTop).toBeLessThan(paged));
  // Only the paging keys stay with the preview; other text still goes to the composer.
  await userEvent.keyboard("a");
  expect(typed).toEqual(["a"]);
});

it("keeps an unchanged workspace HTML page loaded across commands and renews its grant", async () => {
  const { WorkspaceBrowserPreview } = await import("./FilePreviewPanel");
  const preview = (mutation: string) => (
    <WorkspaceBrowserPreview
      environmentId={EnvironmentId.make("test")}
      threadRef={{ environmentId: EnvironmentId.make("test"), threadId: ThreadId.make("test") }}
      draft={false}
      workspaceRoot="/repo"
      absolutePath="/repo/report.html"
      title="Report"
      workspaceMutationId={mutation}
    />
  );
  const minted = (url: string, fileRevision: string, expiresAt: number) =>
    assetUrlState.mockReturnValue({ _tag: "Success", url, expiresAt, fileRevision });
  const shownSrc = (screen: Screen) =>
    screen.container.querySelector("iframe")?.getAttribute("src");
  refresh.mockReset();
  using _timers = fakeTimers();
  vi.setSystemTime(0);
  const expiresAt = 60 * 60_000;
  minted("data:text/html,original", "one", expiresAt);
  await using screen = await render(preview("first"));
  const opened = screen.container.querySelector("iframe");
  expect(shownSrc(screen)).toMatch(/^data:text\/html,original/);

  // Agent commands re-mint the URL; the page and everything it loaded are unchanged.
  minted("data:text/html,renewed", "one", expiresAt + 30 * 60_000);
  await screen.rerender(preview("second"));
  await screen.rerender(preview("third"));
  expect(screen.container.querySelector("iframe")).toBe(opened);
  expect(shownSrc(screen)).toMatch(/^data:text\/html,original/);
  expect(refresh).not.toHaveBeenCalled();

  // Its grant is about to expire, so the page moves to the URL minted since.
  await act(() => vi.advanceTimersByTime(59 * 60_000));
  expect(shownSrc(screen)).toMatch(/^data:text\/html,renewed/);
  expect(refresh).not.toHaveBeenCalled();

  // With no command since, the page asks for a fresh URL itself and moves to it.
  refresh.mockResolvedValue(null);
  await act(() => vi.advanceTimersByTime(30 * 60_000));
  expect(refresh).toHaveBeenCalledTimes(1);
  minted("data:text/html,renewed-again", "one", expiresAt + 90 * 60_000);
  await screen.rerender(preview("third"));
  expect(shownSrc(screen)).toMatch(/^data:text\/html,renewed-again/);

  minted("data:text/html,edited", "two", expiresAt + 90 * 60_000);
  await screen.rerender(preview("fourth"));
  expect(shownSrc(screen)).toMatch(/^data:text\/html,edited/);

  // The page stays while disconnected. It may have been cut, so it loads again afterwards.
  assetUrlState.mockReturnValue({ _tag: "Loading" });
  await screen.rerender(preview("fourth"));
  expect(shownSrc(screen)).toMatch(/^data:text\/html,edited/);
  minted("data:text/html,reconnected", "two", expiresAt + 90 * 60_000);
  await screen.rerender(preview("fourth"));
  expect(shownSrc(screen)).toMatch(/^data:text\/html,reconnected/);
});

const failureText = (result: OfficeWorkerResult) =>
  result.type === "error" ? previewFailureText(result) : null;

it("copies offscreen CSV rows with Select All on a non-Latin layout", async () => {
  const text = "name,count\n" + Array.from({ length: 500 }, (_, i) => `item,${i}`).join("\n");
  await using screen = await render(<LargeTextViewer name="items.csv" text={text} delimiter="," />);
  const table = await vi.waitFor(() => {
    const node = screen.container.querySelector('[role="table"]');
    expect(node).not.toBeNull();
    return node!;
  });
  const mod = isMacPlatform(navigator.platform) ? { metaKey: true } : { ctrlKey: true };
  const init = { bubbles: true, cancelable: true, code: "KeyA", ...mod };
  // On AZERTY this physical key types Q and must not select the file.
  expect(table.dispatchEvent(new KeyboardEvent("keydown", { ...init, key: "q" }))).toBe(true);
  table.dispatchEvent(new KeyboardEvent("keydown", { ...init, key: "ф" }));
  const clipboardData = new DataTransfer();
  const copy = new ClipboardEvent("copy", { bubbles: true, cancelable: true, clipboardData });
  expect(table.dispatchEvent(copy)).toBe(false);
  expect(clipboardData.getData("text/plain")).toBe(text);
});

it("keeps blank lines when copying selected lines of a text preview", async () => {
  const text = "first\n\nthird\n\n\n\tsixth\n";
  await using screen = await render(
    <div className="flex h-96 w-[700px]">
      <LargeTextViewer name="notes.log" text={text} delimiter={null} />
    </div>,
  );
  const line = (index: number) => {
    const node = screen.container.querySelector(`[data-preview-row="${index}"]`)?.lastElementChild;
    if (!node?.firstChild) throw new Error(`Line ${index + 1} is not on the page`);
    return node.firstChild;
  };
  await vi.waitFor(() => line(5));
  const selection = document.getSelection()!;
  selection.setBaseAndExtent(line(0), 0, line(5), 6);
  expect(selection.toString()).toBe("first\n\nthird\n\n\n\tsixth");
});

it("copies selected CSV cells as rows and columns", async () => {
  const lines = [
    "name,city,note",
    'Ann,,"tab\there"',
    'Bob,Rome,"say ""hi""\nbye"',
    "שלום,=1+1,-5",
    "-1 item,-1:30,-5%",
    ...Array.from({ length: 300 }, (_, i) => `n${i + 5},c,d`),
  ];
  await using screen = await render(
    <div className="flex h-96 w-[700px]">
      <LargeTextViewer name="people.csv" text={lines.join("\n")} delimiter="," />
      <div className="invisible">another open file</div>
      <p>after</p>
    </div>,
  );
  const cell = (row: number, column: number, container = screen.container) => {
    const line = row ? `[data-preview-row="${row}"]` : '[role="row"]:not([data-preview-row])';
    const node = container.querySelector(`${line} [aria-colindex="${column}"]`);
    if (!node) throw new Error(`Cell ${row}:${column} is not on the page`);
    return node;
  };
  await vi.waitFor(() => cell(3, 3));
  /** What Copy writes for the selection, or null when the browser copies itself. */
  const copySelection = (start: Element) => {
    const clipboardData = new DataTransfer();
    const event = new ClipboardEvent("copy", { bubbles: true, cancelable: true, clipboardData });
    return start.dispatchEvent(event) ? null : clipboardData.getData("text/plain");
  };
  const copy = (from: [Element, number], to: [Element, number]) => {
    const point = ([node, offset]: [Element, number]) => [node.firstChild ?? node, offset] as const;
    document.getSelection()!.setBaseAndExtent(...point(from), ...point(to));
    return copySelection(from[0]);
  };
  expect(copy([cell(0, 1), 0], [cell(3, 3), 2])).toBe(
    'name\tcity\tnote\r\nAnn\t\t"tab\there"\r\nBob\tRome\t"say ""hi""\nbye"\r\nשלום\t\'=1+1\t-5',
  );
  // A half-selected cell gives its selected half, and the first row keeps its columns.
  expect(copy([cell(2, 2), 2], [cell(3, 1), 2])).toBe('\tme\t"say ""hi""\nbye"\r\nשל');
  // Only a plain signed number goes without the apostrophe.
  expect(copy([cell(4, 1), 0], [cell(4, 3), 3])).toBe("'-1 item\t-1:30\t-5%");
  // Text selected past the table stays the browser's; a drag that overshoots without any does not.
  const after = screen.container.querySelector("p")!;
  expect(copy([cell(4, 2), 0], [after, 5])).toBeNull();
  expect(copy([cell(0, 1), 0], [after, 0])).toMatch(/^name\tcity\tnote\r\nAnn\t/);
  // One cell stays the browser's: a drag inside it, and a triple click that ends in the next cell.
  expect(copy([cell(2, 1), 0], [cell(2, 1), 2])).toBeNull();
  expect(copy([cell(2, 1), 0], [cell(2, 2), 0])).toBeNull();

  const scroller = screen.container.querySelector<HTMLElement>("[aria-keyshortcuts]")!;
  await vi.waitFor(() => {
    scroller.scrollTop = 100 * 29;
    expect(cell(101, 1).textContent).toBe("n101");
  });
  // The rows between the header and the first one on the page are gone, so the header goes too.
  const mounted = [...screen.container.querySelectorAll<HTMLElement>("[data-preview-row]")];
  const first = Number(mounted[0]!.dataset.previewRow);
  expect(first).toBeLessThan(102);
  expect(copy([cell(0, 1), 0], [cell(102, 3), 1])).toBe(
    Array.from({ length: 103 - first }, (_, i) => `n${first + i}\tc\td`).join("\r\n"),
  );

  const row = (r: number, from = 1, to = 10) =>
    Array.from({ length: to - from + 1 }, (_, i) => `r${r}c${from + i}`);
  await using wide = await render(
    <div className="flex h-96 w-[560px]">
      <LargeTextViewer
        name="wide.csv"
        text={[0, 1, 2, 3].map((r) => row(r).join(",")).join("\n")}
        delimiter=","
      />
    </div>,
  );
  const start = await vi.waitFor(() => cell(1, 2, wide.container));
  // Values before the first selected cell were not selected, so they paste as blanks.
  expect(copy([cell(1, 3, wide.container), 0], [cell(2, 4, wide.container), 4])).toBe(
    [["", "", ...row(1, 3)], row(2, 1, 4)].map((cells) => cells.join("\t")).join("\r\n"),
  );
  document.getSelection()!.collapse(start.firstChild, 0);
  const sideways = start.closest('[role="table"]')!.parentElement!;
  sideways.scrollLeft = 10_000;
  const end = await vi.waitFor(() => cell(3, 9, wide.container));
  document.getSelection()!.extend(end.firstChild!, 4);
  // The browser moved the start when its cell scrolled out of view, so it copies what it highlights.
  expect(copySelection(end)).toBeNull();
  sideways.scrollLeft = 0;
  expect(copySelection(await vi.waitFor(() => cell(2, 1, wide.container)))).toBeNull();

  // A row whose values are still loading must not paste as an empty one, so the browser copies.
  using _unanswered = vi.spyOn(Worker.prototype, "postMessage").mockReturnValue();
  scroller.scrollTop = 120 * 29;
  await vi.waitFor(() => cell(128, 2));
  expect([cell(127, 1).textContent, cell(128, 1).textContent]).toEqual(["n127", ""]);
  expect(copy([cell(126, 1), 0], [cell(128, 2), 0])).toBeNull();
});

it("draws an ODT list item's own start value when its level has a suffix", async () => {
  const item = (text: string, value = "") =>
    `<li${value} data-odf-prefix="" data-odf-suffix=")" data-odf-format="1"><p>${text}</p></li>`;
  await using _screen = await render(
    <DocumentPages
      html={`<ol start="4">${item("Restarted", ' value="1"')}${item("Next")}${item("Jumped", ' value="7"')}${item("After")}</ol>`}
      name="Lists"
      output
    />,
  );
  // The DOM leaves out a marker's text, so read the text the browser laid out.
  await vi.waitFor(async () => {
    const { documents, strings } = await cdp().send("DOMSnapshot.captureSnapshot", {
      computedStyles: [],
    });
    const drawn = documents
      .flatMap(({ layout }) => layout.text.map((index) => strings[index] ?? ""))
      .join("");
    expect(drawn).toContain("1) Restarted2) Next7) Jumped8) After");
  });
});
