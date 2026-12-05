import { act, fakeTimers, render, stubGlobal, type Screen } from "../../../test/render";
import { EnvironmentId, ThreadId, type ClientSettings } from "@supaterm/contracts";
import { describe, expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";
import { createRef } from "react";
import "~/index.css";

const { refresh, assetUrlState } = vi.hoisted(() => ({
  refresh: vi.fn<() => Promise<string | null>>(),
  assetUrlState: vi.fn<() => import("~/assets/assetUrls").AssetUrlState>(),
}));

// Like the real hook, the callback is a new function whenever its resource object is.
const refreshers = new WeakMap<object, () => Promise<string | null>>();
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

import {
  __resetClientSettingsPersistenceForTests,
  __setClientSettingsForTests,
  getClientSettings,
  updateClientSettings,
} from "~/hooks/useSettings";
import { I18nProvider } from "~/i18n/I18nProvider";
import { startI18n, whenLocaleReady } from "~/i18n/runtime";
import { ensureLocalApi } from "~/localApi";
import { AttachmentFilePreview } from "./AttachmentFilePreview";
import LargeTextViewer from "./LargeTextViewer";
import VirtualTablePreview from "./VirtualTablePreview";
import JSZip from "jszip";
import { boundedZip } from "@supaterm/client-runtime/zip/bounded-zip";
import BinaryViewer from "./BinaryViewer";
import { decodeImagePreview } from "./decodeImagePreview";
import {
  ARCHIVE_ENTRY_MAX_BYTES,
  formatArchiveModifiedDate,
  type BinaryWorkerResult,
} from "./binaryPreviewProtocol";
import type { TextPreviewResult } from "./largeTextProtocol";
import { PreviewPositionKey } from "./previewPosition";

// Real worker imports and WASM initialization can exceed waitFor's default second
// when the full browser project runs concurrently on CI.
describe("bounded binary previews", () => {
  it("preserves length-delimited local and global PAX attributes", async () => {
    const encode = (value: string) => new TextEncoder().encode(value);
    const block = (
      name: string,
      content: Uint8Array,
      type = "0",
      size = content.length,
      linkname = "",
    ) => {
      const bytes = new Uint8Array(512 + Math.ceil(content.length / 512) * 512);
      const write = (offset: number, value: string) => bytes.set(encode(value), offset);
      write(0, name);
      write(124, size.toString(8).padStart(11, "0") + "\0");
      bytes.fill(32, 148, 156);
      write(156, type);
      write(157, linkname);
      write(
        148,
        bytes
          .subarray(0, 512)
          .reduce((sum, byte) => sum + byte, 0)
          .toString(8)
          .padStart(6, "0") + "\0 ",
      );
      bytes.set(content, 512);
      return bytes;
    };
    const attributes = (values: Record<string, string>) =>
      encode(
        Object.entries(values)
          .map(([key, value]) => {
            const payload = ` ${key}=${value}\n`;
            let record = `${encode(payload).length + 1}${payload}`;
            while (encode(record).length !== Number.parseInt(record, 10))
              record = `${encode(record).length}${payload}`;
            return record;
          })
          .join(""),
      );
    const chunks = [
      block("Global", attributes({ size: "5", mtime: "-86400" }), "g"),
      block("Local", attributes({ path: "café\n9 size=1\nname.txt" }), "x"),
      block("first.txt", encode("hello"), "0", 0),
      block("world.txt", encode("world"), "0", 0),
      block("Local", attributes({ size: "3", mtime: "-172800" }), "x"),
      block("short.txt", encode("bye"), "0", 0),
      block("again.txt", encode("again"), "0", 0),
      block("Global", attributes({ size: "", mtime: "" }), "g"),
      block("original.txt", encode("hello world")),
      block("alias.txt", encode(""), "1", 0, "original.txt"),
      block("chain.txt", encode(""), "1", 0, "alias.txt"),
      block("Local", attributes({ linkpath: "original.txt" }), "x"),
      block("pax-link.txt", encode(""), "1", 0, "wrong-target"),
      block("LongLink", encode("original.txt\0"), "K"),
      block("gnu-link.txt", encode(""), "1", 0, "wrong-target"),
      block("original.txt", encode("replacement")),
      new Uint8Array(1024),
    ];
    const bytes = new Uint8Array(chunks.reduce((size, chunk) => size + chunk.length, 0));
    let offset = 0;
    for (const chunk of chunks) {
      bytes.set(chunk, offset);
      offset += chunk.length;
    }
    const worker = new Worker(new URL("./binaryPreview.worker.ts", import.meta.url), {
      type: "module",
    });
    const request = (input: object) =>
      new Promise<BinaryWorkerResult>((resolve, reject) => {
        worker.addEventListener("message", (event) => resolve(event.data), { once: true });
        worker.addEventListener("error", reject, { once: true });
        worker.postMessage(input, []);
      });
    try {
      const result = await request({
        type: "open",
        kind: "archive",
        name: "pax.tar",
        bytes: bytes.buffer,
      });
      expect(result.type).toBe("archive");
      if (result.type !== "archive") throw new Error("Expected archive");
      expect(result.entries.map((entry) => [entry.path, entry.size, entry.modified])).toEqual([
        ["café\n9 size=1\nname.txt", 5, "1969-12-31T00:00:00.000Z"],
        ["world.txt", 5, "1969-12-31T00:00:00.000Z"],
        ["short.txt", 3, "1969-12-30T00:00:00.000Z"],
        ["again.txt", 5, "1969-12-31T00:00:00.000Z"],
        ...["alias.txt", "chain.txt", "pax-link.txt", "gnu-link.txt", "original.txt"].map(
          (path) => [path, 11, "1970-01-01T00:00:00.000Z"],
        ),
      ]);
      const entry = await request({ type: "entry", path: "café\n9 size=1\nname.txt" });
      if (entry.type !== "entry") throw new Error("Expected entry");
      expect(new TextDecoder().decode(entry.bytes)).toBe("hello");
      expect(entry.bytes.buffer.byteLength).toBe(5);
      entry.bytes[0] = 0;
      const reopened = await request({ type: "entry", path: entry.path });
      if (reopened.type !== "entry") throw new Error("Expected entry");
      expect(new TextDecoder().decode(reopened.bytes)).toBe("hello");
      expect(reopened.bytes.buffer.byteLength).toBe(5);
      for (const path of ["alias.txt", "chain.txt", "pax-link.txt", "gnu-link.txt"]) {
        const linked = await request({ type: "entry", path });
        if (linked.type !== "entry") throw new Error("Expected hard link entry");
        expect(new TextDecoder().decode(linked.bytes)).toBe("hello world");
      }
      const unresolved = new Uint8Array(
        await new Blob([
          block("missing.txt", encode(""), "1", 0, "nowhere.txt"),
          block("early.txt", encode(""), "1", 0, "later.txt"),
          block("later.txt", encode("hello")),
          block("folder/", encode(""), "5"),
          block("to-folder.txt", encode(""), "1", 0, "folder/"),
          block("replaced.txt", encode("stale")),
          block("replaced.txt", encode(""), "2", 0, "elsewhere.txt"),
          block("to-replaced.txt", encode(""), "1", 0, "replaced.txt"),
          block("Local", attributes({ linkpath: "" }), "x"),
          block("emptied.txt", encode(""), "1", 0, "later.txt"),
          new Uint8Array(1024),
        ]).arrayBuffer(),
      );
      const skipped = await request({
        type: "open",
        kind: "archive",
        name: "links.tar",
        bytes: unresolved.buffer,
      });
      if (skipped.type !== "archive") throw new Error("Expected archive");
      expect(skipped.entries.map((entry) => entry.path)).toEqual(["later.txt", "folder/"]);
    } finally {
      worker.terminate();
    }
  });

  it("names archive folders whose paths have leading slashes, repeated slashes or ./", async () => {
    const bytes = new Uint8Array(3584);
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
    member(2048, "./a/./dot.txt", "dot hello");
    // ...and starts with a directory member for the root itself, named ".".
    member(3072, ".", "", "5");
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
      await vi.waitFor(() => expect(rows()).toEqual(["dot.txt", "hello.txt", "hello.txt"]));
      await act(() => buttons()[1]!.click());
      await vi.waitFor(() => expect(preview()).toContain("nested hello"), 10_000);
      await act(() => back().click());
      await act(() => buttons()[2]!.click());
      await vi.waitFor(() => expect(preview()).toContain("plain hello"), 10_000);
      await act(() => back().click());
      await act(() => buttons()[0]!.click());
      await vi.waitFor(() => expect(preview()).toContain("dot hello"), 10_000);
      await act(() => back().click());
      await vi.waitFor(() => expect(rows()).toEqual(["dot.txt", "hello.txt", "hello.txt"]));
      const parent = () =>
        screen.container.querySelector<HTMLButtonElement>('[aria-label="Parent folder"]')!;
      await act(() => parent().click());
      expect(parent().disabled).toBe(true);
      expect(rows()).toEqual(["a"]);
    } finally {
      URL.revokeObjectURL(src);
    }
  });

  it("keeps the archive listing after a dismissed member fails to open", async () => {
    const size = ARCHIVE_ENTRY_MAX_BYTES + 512;
    const header = new Uint8Array(512);
    const encode = (value: string) => new TextEncoder().encode(value);
    header.set(encode("large.txt"));
    header.set(encode(size.toString(8).padStart(11, "0") + "\0"), 124);
    header.fill(32, 148, 156);
    header.set(encode("0"), 156);
    const checksum = header.reduce((sum, byte) => sum + byte, 0);
    header.set(encode(checksum.toString(8).padStart(6, "0") + "\0 "), 148);
    const src = URL.createObjectURL(new Blob([header, new Uint8Array(size + 1024)]));
    try {
      await using screen = await render(<BinaryViewer src={src} name="large.tar" kind="archive" />);
      const member = screen.getByRole("button", { name: "large.txt" });
      await expect.element(member).toBeVisible();
      const postMessage = Worker.prototype.postMessage;
      let openMember: (() => Promise<BinaryWorkerResult>) | undefined;
      using _hold = vi.spyOn(Worker.prototype, "postMessage").mockImplementation(function (
        this: Worker,
        message: { type: string },
        options?: StructuredSerializeOptions,
      ) {
        if (message.type !== "entry") {
          postMessage.call(this, message, options);
          return;
        }
        openMember = () =>
          new Promise((resolve) => {
            this.addEventListener("message", (event) => resolve(event.data), { once: true });
            postMessage.call(this, message, options);
          });
      });

      await member.click();
      await screen.getByRole("button", { name: "Back to archive" }).click();
      if (!openMember) throw new Error("Missing archive member request");
      expect(await act(openMember)).toMatchObject({ code: "archive-entry-too-large" });
      expect(screen.getByRole("alert").query()?.textContent ?? "").not.toContain(
        "Entry previews are limited to 10 MB.",
      );
      expect(screen.getByRole("table", { name: "Archive entries" }).query()).not.toBeNull();
      const back = screen.getByRole("button", { name: "Back to archive" });
      await member.click();
      await act(async () => {
        await openMember?.();
        back.element().dispatchEvent(new MouseEvent("click", { bubbles: true }));
      });
      await member.click();
      await act(openMember);
      await expect
        .element(screen.getByRole("alert"))
        .toHaveTextContent("Entry previews are limited to 10 MB.");
    } finally {
      URL.revokeObjectURL(src);
    }
  });

  it("keeps keyboard focus inside an archive preview when opening a folder", async () => {
    const bytes = await new JSZip()
      .file("docs/notes.txt", "hello")
      .generateAsync({ type: "arraybuffer" });
    const src = URL.createObjectURL(new Blob([bytes]));
    try {
      await using screen = await render(<BinaryViewer src={src} name="focus.zip" kind="archive" />);
      const docs = screen.getByRole("button", { name: "docs" });
      await expect.element(docs).toBeVisible();
      (docs.element() as HTMLElement).focus();
      await userEvent.keyboard("{Enter}");
      await expect.element(screen.getByRole("button", { name: "Parent folder" })).toHaveFocus();
    } finally {
      URL.revokeObjectURL(src);
    }
  });

  it("lists the payload of a gzip file named ..gz", async () => {
    const gzip = new Blob(["sample\n"]).stream().pipeThrough(new CompressionStream("gzip"));
    const src = URL.createObjectURL(await new Response(gzip).blob());
    try {
      await using screen = await render(<BinaryViewer src={src} name="..gz" kind="archive" />);
      const buttons = () => [
        ...screen.container.querySelectorAll<HTMLButtonElement>("tbody button"),
      ];
      await vi.waitFor(() => expect(buttons().map((b) => b.textContent)).toEqual(["."]), 10_000);
      await act(() => buttons()[0]!.click());
      await vi.waitFor(
        () => expect(screen.container.querySelector("pre")?.textContent).toContain("sample"),
        10_000,
      );
    } finally {
      URL.revokeObjectURL(src);
    }
  });

  it("shows 0 bytes for empty archive entries and folders", async () => {
    const zip = new JSZip();
    zip.file("empty.txt", "");
    zip.folder("empty-dir");
    zip.file("pkg/__init__.py", "");
    zip.file("readme.txt", "hello");
    const bytes = await zip.generateAsync({ type: "arraybuffer" });
    const src = URL.createObjectURL(new Blob([bytes]));
    try {
      await using screen = await render(<BinaryViewer src={src} name="sizes.zip" kind="archive" />);
      const rows = () =>
        [...screen.container.querySelectorAll("tbody tr")].map((row) =>
          [...row.querySelectorAll("td")].slice(0, 2).map((cell) => cell.textContent?.trim()),
        );
      await vi.waitFor(() => {
        expect(rows()).toEqual([
          ["empty-dir", "0 bytes"],
          ["pkg", "0 bytes"],
          ["empty.txt", "0 bytes"],
          ["readme.txt", "1 KB"],
        ]);
      }, 10_000);
    } finally {
      URL.revokeObjectURL(src);
    }
  });

  it("dates an archive folder by its own ZIP record when its children come first", async () => {
    const zip = new JSZip();
    const fileDate = new Date("2022-01-02T00:00:00Z");
    zip.file("docs/readme.txt", "a".repeat(1024), { createFolders: false, date: fileDate });
    zip.file("docs/sub/nested.txt", "b".repeat(1024), { createFolders: false, date: fileDate });
    zip.file("docs/", null, { dir: true, date: new Date("2024-10-19T00:00:00Z") });
    zip.file("docs/sub/", null, { dir: true, date: new Date("2023-07-08T00:00:00Z") });
    zip.file("docs/later.txt", "c".repeat(1024), {
      createFolders: false,
      date: new Date("2025-05-06T00:00:00Z"),
    });
    const src = URL.createObjectURL(new Blob([await zip.generateAsync({ type: "arraybuffer" })]));
    try {
      await using screen = await render(<BinaryViewer src={src} name="dates.zip" kind="archive" />);
      await vi.waitFor(() => {
        expect(
          [...screen.container.querySelectorAll("tbody td")].map((cell) =>
            cell.textContent?.trim(),
          ),
        ).toEqual(["docs", "3 KB", formatArchiveModifiedDate("2024-10-19T00:00:00.000")]);
      }, 10_000);
    } finally {
      URL.revokeObjectURL(src);
    }
  });

  it("uses a PAX size override for the following TAR payload and bounds it", async () => {
    const archive = (size: string) => {
      const header = (name: string, size: number, type: string) => {
        const bytes = new Uint8Array(512);
        const write = (offset: number, value: string) =>
          bytes.set(new TextEncoder().encode(value), offset);
        write(0, name);
        write(124, size.toString(8).padStart(11, "0") + "\0");
        bytes.fill(32, 148, 156);
        write(156, type);
        write(
          148,
          bytes
            .reduce((sum, byte) => sum + byte, 0)
            .toString(8)
            .padStart(6, "0") + "\0 ",
        );
        return bytes;
      };
      const payload = ` size=${size}\n`;
      let record = `${payload.length + 1}${payload}`;
      while (record.length !== Number.parseInt(record, 10)) record = `${record.length}${payload}`;
      const bytes = new Uint8Array(3072);
      bytes.set(header("PaxHeader", record.length, "x"));
      bytes.set(new TextEncoder().encode(record), 512);
      bytes.set(header("hello.txt", 0, "0"), 1024);
      bytes.set(new TextEncoder().encode("hello"), 1536);
      return bytes;
    };
    for (const size of ["5", "999999999999999999999"]) {
      const src = URL.createObjectURL(new Blob([archive(size)]));
      try {
        await using screen = await render(<BinaryViewer src={src} name="pax.tar" kind="archive" />);
        if (size === "5") {
          await vi.waitFor(
            () =>
              expect(screen.container.querySelector("tbody button")?.textContent).toBe("hello.txt"),
            10_000,
          );
          await act(() =>
            screen.container.querySelector<HTMLButtonElement>("tbody button")!.click(),
          );
          await vi.waitFor(
            () => expect(screen.container.querySelector("pre")?.textContent).toBe("hello"),
            10_000,
          );
        } else {
          await vi.waitFor(
            () =>
              expect(screen.container.querySelector('[role="alert"]')?.textContent).toContain(
                "too large or damaged",
              ),
            10_000,
          );
        }
      } finally {
        URL.revokeObjectURL(src);
      }
    }
  });

  it.each([320, 1280])(
    "shows generated SQLite columns and retains picker focus at %i px",
    async (width) => {
      await page.viewport(width, 800);
      const [{ default: initSqlJs }, { default: wasmUrl }] = await Promise.all([
        import("sql.js"),
        import("sql.js/dist/sql-wasm.wasm?url"),
      ]);
      const SQL = await initSqlJs({ locateFile: () => wasmUrl });
      const database = new SQL.Database();
      database.run(
        "CREATE TABLE sqliteData (price INTEGER, quantity INTEGER, total INTEGER GENERATED ALWAYS AS (price * quantity) STORED, doubled INTEGER GENERATED ALWAYS AS (price * 2) VIRTUAL); INSERT INTO sqliteData(price, quantity) VALUES (7, 3); CREATE TABLE zzInventory (stock INTEGER); INSERT INTO zzInventory VALUES(42)",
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

  it("reauthorizes a failed image when retry is clicked", async () => {
    const image =
      'data:image/svg+xml,<svg xmlns="http://www.w3.org/2000/svg" width="2" height="2"/>';
    refresh
      .mockReset()
      .mockResolvedValueOnce("data:image/png;base64,broken")
      .mockResolvedValue(image);
    await using screen = await render(
      <AttachmentFilePreview
        name="photo.png"
        mimeType="image/png"
        sizeBytes={100}
        asset={{ environmentId: EnvironmentId.make("test-environment"), attachmentId: "image" }}
      />,
    );
    await vi.waitFor(() =>
      expect(screen.container.querySelector('[role="alert"]')?.textContent).toContain(
        "Unable to load image.",
      ),
    );
    await act(() =>
      screen.container.querySelector<HTMLButtonElement>('[role="alert"] button')!.click(),
    );
    await vi.waitFor(() =>
      expect(screen.container.querySelector("img")?.getAttribute("src")).toBe(image),
    );
    expect(refresh).toHaveBeenCalledTimes(2);
  });

  it("reads a small ZIP64 archive and rejects understated directory counts", async () => {
    const zip = new JSZip().file("readme.txt", "hello");
    const bytes = await zip.generateAsync({ type: "uint8array" });
    const end = bytes.length - 22;
    const legacy = new DataView(bytes.buffer);
    const extended = new Uint8Array(bytes.length + 76);
    extended.set(bytes.subarray(0, end));
    extended.set(bytes.subarray(end), end + 76);
    const view = new DataView(extended.buffer);
    view.setUint32(end, 0x06064b50, true);
    view.setBigUint64(end + 4, 44n, true);
    view.setBigUint64(end + 24, 1n, true);
    view.setBigUint64(end + 32, 1n, true);
    view.setBigUint64(end + 40, BigInt(legacy.getUint32(end + 12, true)), true);
    view.setBigUint64(end + 48, BigInt(legacy.getUint32(end + 16, true)), true);
    view.setUint32(end + 56, 0x07064b50, true);
    view.setBigUint64(end + 64, BigInt(end), true);
    view.setUint32(end + 72, 1, true);
    view.setUint16(end + 76 + 10, 0xffff, true);
    expect(
      new TextDecoder().decode((await boundedZip(extended.buffer)).get("readme.txt")?.bytes),
    ).toBe("hello");

    const redirected = new Uint8Array(extended.length + 56);
    redirected.set(extended.subarray(0, end + 56));
    redirected.set(extended.subarray(end + 56), end + 112);
    const redirect = new DataView(redirected.buffer);
    redirect.setUint32(end + 56, 0x06064b50, true);
    redirect.setBigUint64(end + 60, 44n, true);
    redirect.setBigUint64(end + 104, BigInt(end), true);
    await expect(boundedZip(redirected.buffer)).rejects.toThrow("Unsupported ZIP64 directory");

    const commented = new Uint8Array(extended.length + 20);
    commented.set(extended);
    const comment = new DataView(commented.buffer);
    comment.setUint16(extended.length - 2, 20, true);
    comment.setUint32(extended.length, 0x07064b50, true);
    comment.setBigUint64(extended.length + 8, BigInt(end), true);
    comment.setUint32(extended.length + 16, 1, true);
    const load = vi.spyOn(JSZip, "loadAsync");
    try {
      await expect(boundedZip(commented.buffer)).rejects.toThrow("Unsupported ZIP64 directory");
      expect(load).not.toHaveBeenCalled();
    } finally {
      load.mockRestore();
    }

    const many = new JSZip();
    for (let i = 0; i < 2049; i++) many.file(`file-${i}`, "");
    const crowded = await many.generateAsync({ type: "arraybuffer" });
    new DataView(crowded).setUint16(crowded.byteLength - 12, 1, true);
    await expect(boundedZip(crowded)).rejects.toThrow("more than 2,048 entries");
  });

  it("keeps a file and directory with the same basename accessible", async () => {
    const bytes = await new JSZip()
      .file("foo.txt", "root file")
      .file("foo.txt/bar.txt", "child")
      .generateAsync({ type: "arraybuffer" });
    const src = URL.createObjectURL(new Blob([bytes]));
    try {
      await using screen = await render(<BinaryViewer src={src} name="names.zip" kind="archive" />);
      await vi.waitFor(
        () => expect(screen.container.querySelectorAll("tbody button")).toHaveLength(2),
        10_000,
      );
      const buttons = [...screen.container.querySelectorAll<HTMLButtonElement>("tbody button")];
      expect(buttons.map((button) => button.textContent)).toEqual(["foo.txt", "foo.txt"]);
      await act(() => buttons[1]!.click());
      await vi.waitFor(() => expect(screen.container.textContent).toContain("root file"), 10_000);
    } finally {
      URL.revokeObjectURL(src);
    }
  });

  it("opens extensionless UTF-8 text archive entries while rejecting binary ones", async () => {
    const bytes = await new JSZip()
      .file("CHANGELOG", "Release 1.2.3 notes")
      .file("firmware", new Uint8Array([0x7f, 0x45, 0x4c, 0x46, 0x00, 0x01]))
      .generateAsync({ type: "arraybuffer" });
    const src = URL.createObjectURL(new Blob([bytes]));
    try {
      await using screen = await render(<BinaryViewer src={src} name="pkg.zip" kind="archive" />);
      await vi.waitFor(
        () => expect(screen.container.querySelectorAll("tbody button")).toHaveLength(2),
        10_000,
      );
      await screen.getByRole("button", { name: "CHANGELOG" }).click();
      await vi.waitFor(
        () => expect(screen.container.textContent).toContain("Release 1.2.3 notes"),
        10_000,
      );
      await screen.getByRole("button", { name: "Back to archive" }).click();
      await screen.getByRole("button", { name: "firmware" }).click();
      await vi.waitFor(() =>
        expect(screen.container.querySelector('[role="alert"]')?.textContent).toContain(
          "Only UTF-8 text and images can be opened inside an archive.",
        ),
      );
    } finally {
      URL.revokeObjectURL(src);
    }
  });

  it("keeps WhiteIsZero TIFF brightness and alpha with SubIFDs and type-13 ExifIFD pointers and rejects invalid metadata before decoding", async () => {
    let bytes = new ArrayBuffer(0);
    let exifEntry = 0;
    for (const { pixels, expected } of [
      { pixels: [0, 255], expected: [255, 255, 255, 255, 0, 0, 0, 255] },
      { pixels: [0, 255, 255, 0], expected: [255, 255, 255, 255, 0, 0, 0, 0] },
    ]) {
      const samples = pixels.length / 2;
      const start = samples === 2 ? 170 : 158;
      const exif = start + pixels.length;
      const tags = [
        [256, 2],
        [257, 1],
        [258, 8],
        [259, 1],
        [262, 0],
        [273, start],
        [277, samples],
        [278, 1],
        [279, pixels.length],
        [284, 1],
        [330, 0, 13],
        ...(samples === 2 ? [[338, 2]] : []),
        [34665, exif, 13],
      ];
      exifEntry = 10 + (tags.length - 1) * 12;
      bytes = new ArrayBuffer(exif + 8);
      const view = new DataView(bytes);
      view.setUint16(0, 0x4949);
      view.setUint16(2, 42, true);
      view.setUint32(4, 8, true);
      view.setUint16(8, tags.length, true);
      tags.forEach(([tag, value, type = 4], index) => {
        const offset = 10 + index * 12;
        view.setUint16(offset, tag!, true);
        view.setUint16(offset + 2, type, true);
        view.setUint32(offset + 4, 1, true);
        view.setUint32(offset + 8, value!, true);
      });
      new Uint8Array(bytes, start).set(pixels);
      const src = URL.createObjectURL(new Blob([bytes]));
      try {
        const blob = await decodeImagePreview(src, false, new AbortController().signal);
        const bitmap = await createImageBitmap(blob);
        const canvas = new OffscreenCanvas(2, 1);
        const context = canvas.getContext("2d")!;
        context.drawImage(bitmap, 0, 0);
        expect([...context.getImageData(0, 0, 2, 1).data]).toEqual(expected);
        bitmap.close();
      } finally {
        URL.revokeObjectURL(src);
      }
    }
    for (const [mutate, message] of [
      [
        (view: DataView) => view.setUint16(exifEntry + 2, 3, true),
        "Invalid TIFF metadata pointer.",
      ],
      [
        (view: DataView) => view.setUint32(exifEntry + 4, 2, true),
        "Invalid TIFF metadata pointer.",
      ],
      [
        (view: DataView) => view.setUint32(14, 1_000_000, true),
        "This TIFF has too much or truncated metadata.",
      ],
    ] as const) {
      const copy = bytes.slice(0);
      mutate(new DataView(copy));
      const invalid = URL.createObjectURL(new Blob([copy]));
      try {
        await expect(
          decodeImagePreview(invalid, false, new AbortController().signal),
        ).rejects.toThrow(message);
      } finally {
        URL.revokeObjectURL(invalid);
      }
    }
  });

  it("formats archive and SQLite counts and dates in the app language, not the browser's", async () => {
    const { persistence } = ensureLocalApi();
    let savedSettings: ClientSettings | null = null;
    using _readSettings = vi
      .spyOn(persistence, "getClientSettings")
      .mockImplementation(async () => savedSettings);
    using _writeSettings = vi
      .spyOn(persistence, "setClientSettings")
      .mockImplementation(async (settings) => {
        savedSettings = settings;
      });
    __resetClientSettingsPersistenceForTests();
    const setLanguage = async (language: string) => {
      await act(async () => {
        await updateClientSettings({ language });
        await whenLocaleReady();
      });
    };
    const zip = new JSZip();
    const date = new Date("2026-11-25T12:00:00Z");
    for (let i = 0; i < 1000; i++) {
      zip.file(`items/f-${i}.txt`, "", { createFolders: false, date });
    }
    const archiveSrc = URL.createObjectURL(
      new Blob([await zip.generateAsync({ type: "arraybuffer", compression: "STORE" })]),
    );
    const [{ default: initSqlJs }, { default: wasmUrl }] = await Promise.all([
      import("sql.js"),
      import("sql.js/dist/sql-wasm.wasm?url"),
    ]);
    const SQL = await initSqlJs({ locateFile: () => wasmUrl });
    const database = new SQL.Database();
    database.run(
      "CREATE TABLE items (id INTEGER); WITH RECURSIVE cnt(x) AS (SELECT 1 UNION ALL SELECT x + 1 FROM cnt WHERE x < 1050) INSERT INTO items SELECT x FROM cnt;",
    );
    const sqliteSrc = URL.createObjectURL(new Blob([new Uint8Array(database.export())]));
    database.close();
    try {
      startI18n();
      await setLanguage("de");
      {
        await using screen = await render(
          <I18nProvider>
            <BinaryViewer src={archiveSrc} name="bundle.zip" kind="archive" />
          </I18nProvider>,
          { locale: false },
        );
        await vi.waitFor(() => {
          expect(screen.container.textContent).toContain("1.000 Einträge");
          expect(
            [...screen.container.querySelectorAll("tbody td")].map((cell) =>
              cell.textContent?.trim(),
            ),
          ).toContain("25.11.2026");
        }, 10_000);
      }
      {
        await using screen = await render(
          <I18nProvider>
            <BinaryViewer src={sqliteSrc} name="catalog.sqlite" kind="sqlite" />
          </I18nProvider>,
          { locale: false },
        );
        await vi.waitFor(() => {
          expect(screen.container.textContent).toContain("items (1.050 Zeilen)");
          expect(screen.container.textContent).toContain("1–50 von 1.050");
          expect(screen.container.textContent).toContain("1.050 Zeilen · 1 Spalte");
        }, 10_000);
      }
    } finally {
      URL.revokeObjectURL(archiveSrc);
      URL.revokeObjectURL(sqliteSrc);
      await setLanguage("en");
      __resetClientSettingsPersistenceForTests();
    }
  });
});
import { OFFICE_PREVIEW_MAX_COLUMNS, type OfficeWorkerResult } from "./officePreviewProtocol";
import { previewFailureText } from "./previewFailureMessages";
import { WORD_LIMITS } from "./officeArchive";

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
      assetUrlState.mockReturnValue({ _tag: "Failure" });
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
    } finally {
      URL.revokeObjectURL(original);
      URL.revokeObjectURL(changed);
    }
  });

  it("scrolls within a wrapped row when the row-count track is shorter than the viewport", async () => {
    await using screen = await render(
      <div style={{ display: "flex", height: 400, width: 600 }}>
        <VirtualTablePreview
          name="one.txt"
          count={1}
          columns={1}
          source
          wrap
          getRows={() => [["wrapped source text ".repeat(500)]]}
        />
      </div>,
    );
    const row = () => screen.container.querySelector<HTMLElement>('[data-preview-row="0"]')!;
    const viewport = () => screen.container.querySelector<HTMLElement>('[tabindex="0"]')!;
    await vi.waitFor(() => expect(row()?.offsetHeight).toBeGreaterThan(1000));
    await act(() =>
      viewport().dispatchEvent(
        new WheelEvent("wheel", { deltaY: 150, bubbles: true, cancelable: true }),
      ),
    );
    await vi.waitFor(() => {
      const offset = viewport().getBoundingClientRect().top - row().getBoundingClientRect().top;
      expect(offset).toBeGreaterThan(50);
      expect(offset).toBeLessThan(300);
    });
    await act(() =>
      viewport().dispatchEvent(new KeyboardEvent("keydown", { key: "End", bubbles: true })),
    );
    await vi.waitFor(() =>
      expect(
        Math.abs(row().getBoundingClientRect().bottom - viewport().getBoundingClientRect().bottom),
      ).toBeLessThan(2),
    );
    await act(() =>
      viewport().dispatchEvent(new KeyboardEvent("keydown", { key: "Home", bubbles: true })),
    );
    await vi.waitFor(() =>
      expect(row().getBoundingClientRect().top).toBe(viewport().getBoundingClientRect().top),
    );
  });

  it("scrolls every tall row in the final virtual viewport", async () => {
    const view = (loaded: boolean) => (
      <div style={{ display: "flex", height: 400, width: 600 }}>
        <VirtualTablePreview
          name="tail.txt"
          count={100}
          columns={1}
          source
          wrap
          getRows={(page) =>
            !loaded && page > 0
              ? undefined
              : Array.from({ length: 32 }, (_, i) => [
                  "line-" + (page * 32 + i + 1) + " wrapped source text".repeat(500),
                ])
          }
        />
      </div>
    );
    await using screen = await render(view(false));
    const viewport = () => screen.container.querySelector<HTMLElement>('[tabindex="0"]')!;
    const row = (index: number) =>
      screen.container.querySelector<HTMLElement>('[data-preview-row="' + index + '"]')!;
    await vi.waitFor(() => expect(row(0)?.offsetHeight).toBeGreaterThan(1000));
    await act(() =>
      viewport().dispatchEvent(new KeyboardEvent("keydown", { key: "End", bubbles: true })),
    );
    await vi.waitFor(() => expect(row(99)).not.toBeNull());
    await screen.rerender(view(true));
    await vi.waitFor(() =>
      expect(
        Math.abs(
          row(99).getBoundingClientRect().bottom - viewport().getBoundingClientRect().bottom,
        ),
      ).toBeLessThan(2),
    );
    await act(() =>
      viewport().dispatchEvent(new KeyboardEvent("keydown", { key: "Home", bubbles: true })),
    );
    await vi.waitFor(() => expect(row(0)).not.toBeNull());
    await act(() => {
      viewport().scrollTop = 100 * 29 - viewport().clientHeight;
      viewport().dispatchEvent(new Event("scroll", { bubbles: true }));
    });
    const checkTop = (index: number) =>
      expect(
        Math.abs(row(index).getBoundingClientRect().top - viewport().getBoundingClientRect().top),
      ).toBeLessThan(2);
    await vi.waitFor(() => checkTop(87));
    for (let index = 88; index < 100; index++) {
      await act(() =>
        viewport().dispatchEvent(
          new WheelEvent("wheel", {
            deltaY: row(index - 1).offsetHeight,
            bubbles: true,
            cancelable: true,
          }),
        ),
      );
      if (index < 99) await vi.waitFor(() => checkTop(index));
    }
    await act(() =>
      viewport().dispatchEvent(new KeyboardEvent("keydown", { key: "End", bubbles: true })),
    );
    await vi.waitFor(() =>
      expect(
        Math.abs(
          row(99).getBoundingClientRect().bottom - viewport().getBoundingClientRect().bottom,
        ),
      ).toBeLessThan(2),
    );
  });

  it("rejects malformed UTF-8 bytes through the real text worker", async () => {
    const src = URL.createObjectURL(new Blob([new Uint8Array([0xe9, 10])]));
    try {
      await using screen = await render(
        <LargeTextViewer src={src} name="latin.txt" delimiter={null} />,
      );
      await vi.waitFor(
        () =>
          expect(screen.container.querySelector('[role="alert"]')?.textContent).toContain(
            "This file is not UTF-8 text.",
          ),
        10_000,
      );
    } finally {
      URL.revokeObjectURL(src);
    }
  });

  it("replaces both prefetched pages with the worker's current file version", async () => {
    const old = Array.from({ length: 64 }, (_, i) => "old-" + i).join("\n") + "\n";
    const current = Array.from({ length: 100 }, (_, i) => "current-" + i).join("\n");
    const src = URL.createObjectURL(new Blob([current]));
    using _fetch = stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(
        new Response(old, {
          status: 206,
          headers: {
            "content-length": String(old.length),
            "content-range": "bytes 0-" + (old.length - 1) + "/100000",
          },
        }),
      ),
    );
    try {
      await using screen = await render(
        <div style={{ display: "flex", height: 2000, width: 600 }}>
          <LargeTextViewer src={src} name="log.txt" delimiter={null} />
        </div>,
      );
      await vi.waitFor(() => expect(screen.container.textContent).toContain("current-40"), 10_000);
      expect(screen.container.textContent).not.toContain("old-");
    } finally {
      URL.revokeObjectURL(src);
    }
  });

  it("indexes the file when its first-screen response body stalls", async () => {
    const src = URL.createObjectURL(
      new Blob(["Event,Details\n" + `Build finished,${"x".repeat(220)}\n`.repeat(5_000)]),
    );
    const originalFetch = window.fetch;
    const stalledSignals: AbortSignal[] = [];
    using _fetch = stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const signal = init?.signal;
        if (
          input !== src ||
          new Headers(init?.headers).get("Range") !== "bytes=0-16383" ||
          !signal
        ) {
          return originalFetch(input, init);
        }
        stalledSignals.push(signal);
        return new Response(
          new ReadableStream({
            start(controller) {
              signal.addEventListener("abort", () => controller.error(signal.reason));
            },
          }),
          {
            status: 206,
            headers: { "content-length": "16384", "content-range": "bytes 0-16383/1130014" },
          },
        );
      }),
    );
    try {
      using _timers = fakeTimers();
      await using screen = await render(
        <div style={{ display: "flex", height: 600, width: 600 }}>
          <LargeTextViewer src={src} name="events.csv" delimiter="," />
        </div>,
      );
      await vi.waitFor(() => expect(stalledSignals).toHaveLength(1));
      await act(() => vi.advanceTimersByTimeAsync(1_000));
      // The stalled request must release its connection once the worker takes over.
      expect(stalledSignals[0]!.aborted).toBe(true);
      await vi.waitFor(() =>
        expect(screen.container.textContent).toContain("5,000 rows · 2 columns"),
      );
    } finally {
      URL.revokeObjectURL(src);
    }
  });

  it("labels rows and columns with their sheet positions when some are hidden", async () => {
    await using screen = await render(
      <div style={{ display: "flex", height: 400, width: 600 }}>
        <VirtualTablePreview
          name="staff.ods"
          count={2}
          columns={2}
          rowIndexes={[0, 4]}
          columnIndexes={[0, 2]}
          getRows={() => [
            ["Name", "Team"],
            ["Cy", "East"],
          ]}
        />
      </div>,
    );
    await vi.waitFor(() => {
      const text = (role: string) =>
        Array.from(screen.container.querySelectorAll(`[role="${role}"]`), (node) =>
          node.textContent?.trim(),
        );
      expect(text("columnheader")).toEqual(["A", "C"]);
      expect(text("rowheader")).toEqual(["1", "5"]);
    });
  });

  it("fills the horizontal viewport using measured column widths", async () => {
    const header = Array.from({ length: 20 }, (_, i) => "C" + i);
    await using screen = await render(
      <div style={{ display: "flex", height: 400, width: 400 }}>
        <VirtualTablePreview
          name="wide.csv"
          count={2}
          columns={20}
          header={header}
          getRows={() => [header, header]}
        />
      </div>,
    );
    const outer = () => screen.container.querySelector('[role="table"]')!.parentElement!;
    const check = () => {
      const cells = screen.container.querySelectorAll('[role="columnheader"]');
      expect(cells.length).toBeGreaterThan(0);
      expect(cells[cells.length - 1]!.getBoundingClientRect().right).toBeGreaterThanOrEqual(
        outer().getBoundingClientRect().right - 1,
      );
    };
    await vi.waitFor(check);
    await act(() => {
      outer().scrollLeft = outer().scrollWidth;
      outer().dispatchEvent(new Event("scroll", { bubbles: true }));
    });
    await vi.waitFor(check);
    expect(screen.container.textContent).toContain("C19");
  });

  it("keeps row height and vertical position stable across horizontal scroll, fresh row arrays, resize, and typography changes", async () => {
    const columns = 35;
    const header = Array.from({ length: columns }, (_, i) => `Col ${i}`);
    const forcedEightLines = Array.from({ length: 8 }, (_, i) => `L${i + 1}`).join("\n");
    const wrappedTwelveWords = Array.from({ length: 12 }, (_, i) => `segment${i + 1}`).join(" ");
    const makeRows = () => [
      header,
      ...Array.from({ length: 24 }, (_, rowIndex) =>
        Array.from({ length: columns }, (_, columnIndex) => {
          if (rowIndex === 0) {
            if (columnIndex >= 10 && columnIndex < 28) return forcedEightLines;
            if (columnIndex === 34) return wrappedTwelveWords;
          }
          if (columnIndex === 33 && rowIndex % 3 === 1) return forcedEightLines;
          // Wide lowercase glyphs that wrap without spaces or newlines.
          if (rowIndex === 2 && columnIndex === 34) return "m".repeat(11);
          return `r${rowIndex + 1}-c${columnIndex}`;
        }),
      ),
    ];
    const view = (width: number) => (
      <div style={{ display: "flex", height: 320, width }}>
        <VirtualTablePreview
          name="wide-wrapped.csv"
          count={25}
          columns={columns}
          header={header}
          // Fresh arrays per call must not loop or lose measured row heights.
          getRows={(page) => (page === 0 ? makeRows() : undefined)}
        />
      </div>
    );
    const previousSettings = getClientSettings();
    const previousRootFontSize = document.documentElement.style.fontSize;
    try {
      await using screen = await render(view(420));
      const horizontal = () => screen.container.querySelector('[role="table"]')!.parentElement!;
      const vertical = () => screen.container.querySelector<HTMLElement>('[tabindex="0"]')!;
      const row = (index: number) =>
        screen.container.querySelector<HTMLElement>(`[data-preview-row="${index}"]`)!;

      await vi.waitFor(() => {
        expect(row(1)).not.toBeNull();
        expect(row(1).getBoundingClientRect().height).toBeGreaterThan(150);
      });

      const initialRow1Height = row(1).getBoundingClientRect().height;
      const initialRow2Height = row(2).getBoundingClientRect().height;
      const initialRow3Height = row(3).getBoundingClientRect().height;
      const initialRow4Top = row(4).getBoundingClientRect().top;

      // Scroll to the far right where the word-wrapped column 34 mounts after 18 newline cells.
      await act(() => {
        horizontal().scrollLeft = horizontal().scrollWidth;
        horizontal().dispatchEvent(new Event("scroll", { bubbles: true }));
      });
      await vi.waitFor(() => expect(screen.container.textContent).toContain("segment12"));

      expect(Math.abs(row(1).getBoundingClientRect().height - initialRow1Height)).toBeLessThan(1);
      expect(Math.abs(row(2).getBoundingClientRect().height - initialRow2Height)).toBeLessThan(1);
      expect(row(3).getBoundingClientRect().height).toBeGreaterThan(40);
      expect(Math.abs(row(3).getBoundingClientRect().height - initialRow3Height)).toBeLessThan(1);
      expect(Math.abs(row(4).getBoundingClientRect().top - initialRow4Top)).toBeLessThan(1);

      // Scroll vertically into the table, then sweep horizontally back to the left edge.
      await act(() => {
        vertical().scrollTop = 120;
        vertical().dispatchEvent(new Event("scroll", { bubbles: true }));
      });
      await vi.waitFor(() => expect(row(5)).not.toBeNull());
      const scrolledRow5Top = row(5).getBoundingClientRect().top;
      const scrolledRow5Height = row(5).getBoundingClientRect().height;

      await act(() => {
        horizontal().scrollLeft = 0;
        horizontal().dispatchEvent(new Event("scroll", { bubbles: true }));
      });
      await vi.waitFor(() => expect(screen.container.textContent).toContain("r6-c0"));

      expect(Math.abs(row(5).getBoundingClientRect().height - scrolledRow5Height)).toBeLessThan(1);
      expect(Math.abs(row(5).getBoundingClientRect().top - scrolledRow5Top)).toBeLessThan(1);

      // Widening the container widens each uniform column, reducing wrapped line count.
      await screen.rerender(view(1600));
      await vi.waitFor(() =>
        expect(row(1).getBoundingClientRect().height).toBeLessThan(initialRow1Height),
      );
      const widenedRow1Height = row(1).getBoundingClientRect().height;

      // Typography changes invalidate cached minimums even at the same container width.
      await act(() => {
        document.documentElement.style.fontSize = "20px";
        __setClientSettingsForTests({
          ...previousSettings,
          fontSizeInterface: previousSettings.fontSizeInterface + 4,
        });
      });
      await vi.waitFor(() =>
        expect(row(1).getBoundingClientRect().height).toBeGreaterThan(widenedRow1Height),
      );
    } finally {
      document.documentElement.style.fontSize = previousRootFontSize;
      __setClientSettingsForTests(previousSettings);
    }
  });

  it("reveals and highlights requested source lines again for a new request", async () => {
    const view = (line: number, request: number, loaded = true) => (
      <div style={{ display: "flex", height: 400, width: 600 }}>
        <VirtualTablePreview
          name="log.txt"
          count={1000}
          columns={1}
          source
          wrap
          revealLine={line}
          revealRequestId={request}
          getRows={(page) =>
            loaded || page === 0
              ? Array.from({ length: 32 }, (_, i) => [
                  "line-" + (page * 32 + i + 1) + " wrapped source text".repeat(20),
                ])
              : undefined
          }
        />
      </div>
    );
    await using screen = await render(view(500, 1, false));
    await vi.waitFor(() =>
      expect(screen.container.querySelector('[data-preview-reveal="true"]')?.textContent).toBe(
        "500",
      ),
    );
    await screen.rerender(view(500, 1));
    await vi.waitFor(() =>
      expect(screen.container.querySelector('[data-preview-reveal="true"]')?.textContent).toContain(
        "line-500",
      ),
    );
    const checkVisible = () => {
      const row = screen.container.querySelector<HTMLElement>('[data-preview-reveal="true"]')!;
      const viewport = screen.container.querySelector<HTMLElement>('[tabindex="0"]')!;
      expect(row.getBoundingClientRect().top).toBeGreaterThanOrEqual(
        viewport.getBoundingClientRect().top - 1,
      );
      expect(row.getBoundingClientRect().bottom).toBeLessThanOrEqual(
        viewport.getBoundingClientRect().bottom + 1,
      );
    };
    await vi.waitFor(checkVisible);
    await screen.rerender(view(900, 2));
    await vi.waitFor(() =>
      expect(screen.container.querySelector('[data-preview-reveal="true"]')?.textContent).toContain(
        "line-900",
      ),
    );
    await vi.waitFor(checkVisible);
    await screen.rerender(view(999, 3));
    await vi.waitFor(() =>
      expect(screen.container.querySelector('[data-preview-reveal="true"]')?.textContent).toContain(
        "line-999",
      ),
    );
    await vi.waitFor(checkVisible);
  });

  it.each(
    [5, 100, 10_000].flatMap((count) => [false, true].map((mixed) => [count, mixed] as const)),
  )(
    "preserves the source row when indexing grows beyond %i lines (mixed heights: %s)",
    async (count, mixed) => {
      const view = (count: number) => (
        <div style={{ display: "flex", height: 400, width: 600 }}>
          <VirtualTablePreview
            name="growing.txt"
            count={count}
            columns={1}
            source
            wrap
            getRows={(page) =>
              Array.from({ length: 32 }, (_, i) => [
                `line-${page * 32 + i + 1} ` +
                  "wrapped source text ".repeat(mixed ? 5 + (i % 4) * 20 : 20),
              ])
            }
          />
        </div>
      );
      await using screen = await render(view(count));
      const viewport = () => screen.container.querySelector<HTMLElement>('[tabindex="0"]')!;
      await vi.waitFor(() => expect(viewport()?.scrollHeight).toBeGreaterThan(400));
      await act(() => {
        viewport().scrollTop = count === 100 ? 100 * 29 - 400 + 1200 : 1200;
        viewport().dispatchEvent(new Event("scroll", { bubbles: true }));
      });
      const visibleRow = () =>
        [...screen.container.querySelectorAll<HTMLElement>("[data-preview-row]")].find(
          (row) => row.getBoundingClientRect().bottom > viewport().getBoundingClientRect().top + 1,
        )!;
      await vi.waitFor(() => expect(visibleRow()).toBeDefined());
      const before = visibleRow().dataset.previewRow;
      const offset =
        visibleRow().getBoundingClientRect().top - viewport().getBoundingClientRect().top;
      await screen.rerender(view(1_000_000));
      await vi.waitFor(() => {
        expect(visibleRow().dataset.previewRow).toBe(before);
        expect(
          Math.abs(
            visibleRow().getBoundingClientRect().top -
              viewport().getBoundingClientRect().top -
              offset,
          ),
        ).toBeLessThan(Math.max(5, visibleRow().offsetHeight / 29 + 1));
      });
    },
  );

  it("recovers from a failed worker load when its source changes", async () => {
    await using screen = await render(
      <LargeTextViewer name="log.txt" text={"bad\0text"} delimiter={null} />,
    );
    await vi.waitFor(
      () => expect(screen.container.textContent).toContain("This file contains binary data."),
      10_000,
    );
    await screen.rerender(<LargeTextViewer name="log.txt" text="" delimiter={null} />);
    await vi.waitFor(
      () => expect(screen.container.textContent).toContain("This file is empty."),
      10_000,
    );
    expect(screen.container.querySelector('[role="alert"]')).toBeNull();
  });

  it("shows quoted CSV column headers on the first paint after a BOM and blank line", async () => {
    using _worker = stubGlobal(
      "Worker",
      class extends EventTarget {
        postMessage = vi.fn();
        terminate = vi.fn();
      },
    );
    await using screen = await render(
      <div className="flex h-64 w-[600px]">
        <LargeTextViewer
          name="inventory.csv"
          text={'\uFEFF\r\n"Item, name",Quantity\r\nBolts,30\r\n'}
          delimiter=","
        />
      </div>,
    );
    await expect.element(screen.getByRole("columnheader", { name: "Item, name" })).toBeVisible();
    await expect.element(screen.getByRole("columnheader", { name: "Quantity" })).toBeVisible();
  });

  it.each([
    [1024, false],
    [1025, true],
  ] as const)(
    "shows the column truncation banner only when a CSV exceeds 1,024 columns (%i columns)",
    async (columnCount, truncated) => {
      const row = Array.from({ length: columnCount }, (_, i) => i).join(",");
      await using screen = await render(
        <LargeTextViewer name="wide.csv" text={`${row}\n${row}\n`} delimiter="," />,
      );
      const hasBanner = () =>
        screen.container.textContent?.includes("Showing the first 1,024 columns") ?? false;
      expect(hasBanner()).toBe(truncated);
      const status = () => screen.container.querySelector('[role="status"]')?.textContent ?? "";
      await vi.waitFor(() => expect(status()).toContain("1 row · 1,024 columns"), 10_000);
      expect(hasBanner()).toBe(truncated);
    },
  );

  it("formats the line count in the app language, not the browser's", async () => {
    const { persistence } = ensureLocalApi();
    let savedSettings: ClientSettings | null = null;
    using _readSettings = vi
      .spyOn(persistence, "getClientSettings")
      .mockImplementation(async () => savedSettings);
    using _writeSettings = vi
      .spyOn(persistence, "setClientSettings")
      .mockImplementation(async (settings) => {
        savedSettings = settings;
      });
    __resetClientSettingsPersistenceForTests();
    const setLanguage = async (language: string) => {
      await act(async () => {
        await updateClientSettings({ language });
        await whenLocaleReady();
      });
    };
    try {
      startI18n();
      await setLanguage("de");
      await using screen = await render(
        <I18nProvider>
          <LargeTextViewer name="log.txt" text={"line\n".repeat(1234)} delimiter={null} />
        </I18nProvider>,
        { locale: false },
      );
      const status = () => screen.container.querySelector('[role="status"]')?.textContent ?? "";
      await vi.waitFor(() => expect(status()).toMatch(/^1\.234 Zeilen/), 10_000);
    } finally {
      await setLanguage("en");
      __resetClientSettingsPersistenceForTests();
    }
  });

  it("reloads a partial page when the indexed row count grows", async () => {
    const load = vi.fn();
    const rows = [["first"]];
    const view = (count: number) => (
      <div style={{ display: "flex", height: 400, width: 600 }}>
        <VirtualTablePreview
          name="log.txt"
          count={count}
          columns={1}
          source
          getRows={() => rows}
          loadPage={load}
        />
      </div>
    );
    await using screen = await render(view(1));
    await vi.waitFor(() => expect(screen.container.textContent).toContain("first"));
    expect(load).not.toHaveBeenCalled();
    await screen.rerender(view(2));
    await vi.waitFor(() => expect(load).toHaveBeenCalledWith(0));
  });

  it("scrolls one screen per Space and Shift+Space press on a scaled track", async () => {
    await using screen = await render(
      <div style={{ display: "flex", height: 580, width: 600 }}>
        <VirtualTablePreview
          name="big.txt"
          count={1_000_000}
          columns={1}
          source
          getRows={(page) => Array.from({ length: 32 }, (_, i) => [`line-${page * 32 + i + 1}`])}
        />
      </div>,
    );
    const viewport = () => screen.container.querySelector<HTMLElement>('[tabindex="0"]')!;
    const firstVisibleRow = () =>
      [...screen.container.querySelectorAll<HTMLElement>("[data-preview-row]")].find(
        (row) => row.getBoundingClientRect().bottom > viewport().getBoundingClientRect().top + 1,
      );
    await vi.waitFor(() => expect(firstVisibleRow()?.dataset.previewRow).toBe("0"));
    viewport().focus();
    await userEvent.keyboard(" ");
    await vi.waitFor(() => expect(firstVisibleRow()?.dataset.previewRow).toBe("20"));
    await userEvent.keyboard(" ");
    await vi.waitFor(() => expect(firstVisibleRow()?.dataset.previewRow).toBe("40"));
    await userEvent.keyboard("{Shift>} {/Shift}");
    await vi.waitFor(() => expect(firstVisibleRow()?.dataset.previewRow).toBe("20"));
  });
});

it("keeps an attachment URL when the parent passes a fresh asset object for the same attachment", async () => {
  const url = URL.createObjectURL(new Blob(["%PDF-1.4"], { type: "application/pdf" }));
  refresh.mockReset().mockResolvedValue(url);
  const preview = () => (
    <AttachmentFilePreview
      name="report.pdf"
      mimeType="application/pdf"
      sizeBytes={8}
      asset={{ environmentId: EnvironmentId.make("test"), attachmentId: "report" }}
    />
  );
  try {
    await using screen = await render(preview());
    await vi.waitFor(() => expect(refresh).toHaveBeenCalledTimes(1));
    // FilePreviewPanel rebuilds `asset` when an agent command completes.
    await screen.rerender(preview());
    expect(refresh).toHaveBeenCalledTimes(1);
  } finally {
    URL.revokeObjectURL(url);
  }
});

it("groups a truncated attachment's byte count in the app language, not the browser's", async () => {
  const { persistence } = ensureLocalApi();
  let savedSettings: ClientSettings | null = null;
  using _readSettings = vi
    .spyOn(persistence, "getClientSettings")
    .mockImplementation(async () => savedSettings);
  using _writeSettings = vi
    .spyOn(persistence, "setClientSettings")
    .mockImplementation(async (settings) => {
      savedSettings = settings;
    });
  __resetClientSettingsPersistenceForTests();
  const setLanguage = async (language: string) => {
    await act(async () => {
      await updateClientSettings({ language });
      await whenLocaleReady();
    });
  };
  try {
    startI18n();
    await setLanguage("de");
    const file = new Blob(["a".repeat(2_345_678)], { type: "text/markdown" });
    await using screen = await render(
      <I18nProvider>
        <AttachmentFilePreview
          name="notes.md"
          mimeType="text/markdown"
          sizeBytes={file.size}
          file={file}
        />
      </I18nProvider>,
      { locale: false },
    );
    const byteCount = () => /Datei mit (\S+) Byte/.exec(screen.container.textContent ?? "")?.[1];
    await vi.waitFor(() => expect(byteCount()).toBe("2.345.678"), 10_000);
  } finally {
    await setLanguage("en");
    __resetClientSettingsPersistenceForTests();
  }
});

it.each([
  ["one.csv", "text/csv", "name\nAda\n", "1 row · 1 column ·"],
  ["two.csv", "text/csv", "name,count\nAda,1\nGrace,2\n", "2 rows · 2 columns ·"],
  ["one.tsv", "text/tab-separated-values", "name\nAda\n", "1 row · 1 column ·"],
  ["one.txt", "text/plain", "a".repeat(1024 * 1024) + "\n", "1 line ·"],
  ["two.txt", "text/plain", ("a".repeat(512 * 1024) + "\n").repeat(2), "2 lines ·"],
] as const)("labels the counts of %s in the status line", async (name, mimeType, text, label) => {
  const file = new Blob([text], { type: mimeType });
  await using screen = await render(
    <AttachmentFilePreview name={name} mimeType={mimeType} sizeBytes={file.size} file={file} />,
  );
  const status = () => screen.container.querySelector('[role="status"]')?.textContent ?? "";
  // A cold large-text worker can take longer than waitFor's default to boot on CI.
  await vi.waitFor(() => expect(status()).toMatch(/ [KM]?B$/), { timeout: 10_000 });
  expect(status()).toContain(label);
});
it.each(["<w:body/>", "<w:body></w:body>"])(
  "opens an empty Word document with %s",
  async (body) => {
    const { default: JSZip } = await import("jszip");
    const { prepareOffice } = await import("./officeArchive");
    const archive = new JSZip().file(
      "word/document.xml",
      `<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">${body}</w:document>`,
    );
    const prepared = await prepareOffice(
      await archive.generateAsync({ type: "arraybuffer" }),
      "docx",
    );
    const result = await JSZip.loadAsync(prepared.bytes);
    const xml = new DOMParser().parseFromString(
      await result.file("word/document.xml")!.async("string"),
      "application/xml",
    );
    expect(xml.querySelector("parsererror")).toBeNull();
    expect(
      xml.getElementsByTagNameNS(
        "http://schemas.openxmlformats.org/wordprocessingml/2006/main",
        "body",
      ),
    ).toHaveLength(1);
  },
);

it.each([false, true])(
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

it.each(["utf-16le", "utf-16be", "windows-1252"])(
  "preserves %s Office XML and safe hyperlink targets",
  async (encoding) => {
    const { default: JSZip } = await import("jszip");
    const { prepareOffice } = await import("./officeArchive");
    const archive = new JSZip();
    const encode = (text: string) => {
      const xml = `<?xml version="1.0" encoding="${encoding}"?>${text}`;
      if (encoding === "windows-1252") return Uint8Array.from(xml, (char) => char.charCodeAt(0));
      const bytes = new Uint8Array(2 + xml.length * 2);
      const view = new DataView(bytes.buffer);
      const little = encoding === "utf-16le";
      view.setUint16(0, 0xfeff, little);
      for (let i = 0; i < xml.length; i++) view.setUint16(2 + i * 2, xml.charCodeAt(i), little);
      return bytes;
    };
    archive.file(
      "word/document.xml",
      encode(
        '<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p><w:r><w:t>café</w:t></w:r></w:p></w:body></w:document>',
      ),
    );
    archive.file(
      "word/_rels/document.xml.rels",
      encode(
        `<Relationships>${["https://example.com/page", "http://example.com", "mailto:maria@example.com", "javascript:alert(1)", "file:///tmp/private"].map((target, i) => `<Relationship Id="r${i}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/hyperlink" TargetMode="External" Target="${target}"/>`).join("")}</Relationships>`,
      ),
    );
    const prepared = await prepareOffice(
      await archive.generateAsync({ type: "arraybuffer" }),
      "docx",
    );
    const result = await JSZip.loadAsync(prepared.bytes);
    expect(await result.file("word/document.xml")!.async("string")).toContain("café");
    const links = await result.file("word/_rels/document.xml.rels")!.async("string");
    expect(links).toContain('encoding="UTF-8"');
    expect(links).toContain("https://example.com/page");
    expect(links).toContain("http://example.com");
    expect(links).toContain("mailto:maria@example.com");
    expect(links).not.toContain("javascript:");
    expect(links).not.toContain("file:");
  },
);

it.each([
  ["", "worksheets/./sheet1.xml", false, false],
  ["x:", "../xl/worksheets/sheet1.xml", false, false],
  ["", "/xl/worksheets/sheet1.xml", true, false],
  ["", "worksheets/sheet1.xml", false, true],
  ["", "worksheets/sheet1.xml", true, true],
])(
  "preserves %sworksheet metadata with relationship target %s",
  async (prefix, target, empty, localPrefix) => {
    const { default: JSZip } = await import("jszip");
    const archive = new JSZip();
    const ns = "http://schemas.openxmlformats.org/spreadsheetml/2006/main";
    archive.file(
      "xl/workbook.xml",
      '<workbook xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="Chart" sheetId="2" r:id="c"/><sheet name="Sheet" sheetId="1" r:id="s"/></sheets></workbook>',
    );
    archive.file(
      "xl/_rels/workbook.xml.rels",
      `<Relationships><Relationship Id="s" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="${target}"/><Relationship Id="c" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/chartsheet" Target="chartsheets/sheet1.xml"/></Relationships>`,
    );
    archive.file(
      "xl/worksheets/sheet1.xml",
      `<${prefix}worksheet xmlns${prefix ? ":x" : ""}="${ns}"><${prefix}dimension ref="XFD1048576"/><${prefix}sheetViews><${prefix}sheetView showGridLines="0"/></${prefix}sheetViews><${prefix}sheetFormatPr defaultColWidth="30"/><${prefix}cols><${prefix}col min="${OFFICE_PREVIEW_MAX_COLUMNS - 1}" max="${OFFICE_PREVIEW_MAX_COLUMNS + 10}" width="20"/><${prefix}col min="${OFFICE_PREVIEW_MAX_COLUMNS + 1}" max="${OFFICE_PREVIEW_MAX_COLUMNS + 30}" hidden="1"/></${prefix}cols><${prefix}sheetData><${prefix}row ht="42" customHeight="1" hidden="1"><${prefix}c r="A50" t="inlineStr"><${prefix}is><${prefix}t>${"value".repeat(1000)}</${prefix}t></${prefix}is></${prefix}c></${prefix}row></${prefix}sheetData><${prefix}mergeCells><${prefix}mergeCell ref="XFD1048576"/></${prefix}mergeCells></${prefix}worksheet>`
        .replace(
          /<((?:x:)?(?:col|dimension|mergeCell))\b([^>]*)\/>/g,
          prefix ? "<$1$2></$1>" : "$&",
        )
        .replace(/<sheetData>[\s\S]*?<\/sheetData>/, (data) => (empty ? "<sheetData/>" : data))
        .replace(/<(\/?)sheetData\b/g, (tag, closing: string) =>
          localPrefix ? `<${closing}x:sheetData${closing ? "" : ` xmlns:x="${ns}"`}` : tag,
        )
        .replace(/="([^"]*)"/g, (attribute, value: string) =>
          prefix || empty
            ? ` = '${value.replace(/\d/g, (digit) => `&#${digit.charCodeAt(0)};`)}'`
            : attribute,
        ),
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
      expect(result.type).toBe("xlsx");
      if (result.type !== "xlsx") throw new Error("Expected bounded workbook");
      const bounded = await JSZip.loadAsync(result.bytes);
      const sheet = new DOMParser().parseFromString(
        await bounded.file("xl/worksheets/sheet1.xml")!.async("string"),
        "application/xml",
      );
      expect(sheet.querySelector("parsererror")).toBeNull();
      const row = sheet.getElementsByTagNameNS(ns, "row")[0];
      if (empty) expect(row).toBeUndefined();
      else {
        expect(row!.getAttribute("ht")).toBe("42");
        expect(row!.getAttribute("hidden")).toBe("1");
        expect(row!.getElementsByTagNameNS(ns, "c")[0]!.getAttribute("r")).toBe("A50");
        expect(row!.getElementsByTagNameNS(ns, "t")[0]!.textContent).toHaveLength(4096);
      }
      expect(sheet.getElementsByTagNameNS(ns, "dimension")).toHaveLength(0);
      expect(sheet.getElementsByTagNameNS(ns, "mergeCell")).toHaveLength(0);
      const sheetView = sheet.getElementsByTagNameNS(ns, "sheetView")[0]!;
      expect(sheetView.getAttribute("showGridLines")).toBe("0");
      const sheetFormat = sheet.getElementsByTagNameNS(ns, "sheetFormatPr")[0]!;
      expect(sheetFormat.getAttribute("defaultColWidth")).toBe("30");
      const columns = [...sheet.getElementsByTagNameNS(ns, "col")].map((column) =>
        ["min", "max", "width"].map((name) => column.getAttribute(name)),
      );
      expect(columns).toEqual([
        [String(OFFICE_PREVIEW_MAX_COLUMNS - 1), String(OFFICE_PREVIEW_MAX_COLUMNS), "20"],
        // Hidden columns keep their span past the limit, so they stay hidden.
        [String(OFFICE_PREVIEW_MAX_COLUMNS + 1), String(OFFICE_PREVIEW_MAX_COLUMNS + 30), null],
      ]);
    } finally {
      worker.terminate();
    }
  },
);

it("reports the final slide at maximum scroll after page visibility changes", async () => {
  const { OfficePages } = await import("./office/OfficePages");
  const changed = vi.fn();
  const container = document.createElement("div");
  container.style.cssText = "display:flex;flex-direction:column;width:400px;height:400px";
  await using screen = await render(
    <OfficePages
      pages={Array.from({ length: 6 }, () => ({ width: 400, height: 240 }))}
      kind="slide"
      paint={async () => undefined}
      onPageChange={changed}
      onError={(error) => {
        throw error;
      }}
    />,
    { container },
  );
  const scroller = screen.container.querySelector<HTMLElement>("[data-office-pages]")!;
  await vi.waitFor(() => expect(scroller.scrollHeight).toBeGreaterThan(scroller.clientHeight));
  await act(() => {
    scroller.scrollTop = scroller.scrollHeight;
  });
  await vi.waitFor(() => expect(changed).toHaveBeenLastCalledWith(5));
  await act(() => {
    scroller.scrollTop = 10;
  });
  await vi.waitFor(() => expect(changed).toHaveBeenLastCalledWith(0));
});

it("scrolls to a page requested before layout adds it once its row mounts", async () => {
  const { OfficePages } = await import("./office/OfficePages");
  const scroll = createRef<(index: number, y?: number) => void>();
  const container = document.createElement("div");
  container.style.cssText = "display:flex;flex-direction:column;width:400px;height:400px";
  const pages = (count: number) => (
    <OfficePages
      pages={Array.from({ length: count }, () => ({ width: 400, height: 240 }))}
      kind="page"
      paint={async () => undefined}
      scrollRef={scroll}
      onError={(error) => {
        throw error;
      }}
    />
  );
  await using screen = await render(pages(6), { container });
  const scroller = screen.container.querySelector<HTMLElement>("[data-office-pages]")!;
  await act(() => scroll.current?.(58));
  expect(scroller.scrollTop).toBe(0);
  await screen.rerender(pages(60));
  await vi.waitFor(() => {
    const row = screen.container.querySelector<HTMLElement>('[aria-label="Page 59"]');
    expect(row).not.toBeNull();
    expect(scroller.scrollTop).toBe(row!.offsetTop - 24);
  });
});

it("preserves merged text across tile clears", async () => {
  const { paintFrame } = await import("./office/sheet-frame");
  const canvas = new OffscreenCanvas(400, 80);
  const context = canvas.getContext("2d")!;
  paintFrame(
    context,
    {
      viewport: { x: 0, y: 0, width: 400, height: 80 },
      behind: { x: 0, y: 0 },
      panes: { width: 0, height: 0 },
      list: { width: 400, height: 80, commands: [] },
      tiles: [
        {
          x: 0,
          y: 0,
          clipX: 0,
          clipY: 0,
          list: {
            width: 208,
            height: 80,
            commands: [
              {
                op: "text",
                x: 2,
                y: 40,
                text: "MMMMMMMMMMMMMMMMMMMMMMMM",
                fontSize: 20,
                color: "#000",
                clip: { x: 0, y: 0, w: 400, h: 80 },
              },
            ],
          },
        },
        { x: 192, y: 0, clipX: 200, clipY: 0, list: { width: 208, height: 80, commands: [] } },
      ],
    },
    { ratio: 1, origin: { x: 0, y: 0 } },
  );
  const pixels = context.getImageData(240, 15, 100, 35).data;
  expect(pixels.some((value, index) => index % 4 === 3 && value > 0)).toBe(true);
});

it.each([
  "paragraphs",
  "runs",
  "tables",
  "auxiliary XML",
  "XML bytes",
  "renamed XML",
  "section after prefix",
  "oversized section",
])("bounds excessive Word %s before rendering DOM", async (scenario) => {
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

it.each([
  "relationship markup",
  "relationship bytes",
  "content type",
  "metadata type",
  "deep XML",
  "query path",
])("bounds XML hidden in media by %s", async (scenario) => {
  const { default: JSZip } = await import("jszip");
  const archive = new JSZip();
  const path = `word/media/payload.png${scenario === "query path" ? "?xml" : ""}`;
  archive.file(
    "word/document.xml",
    '<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p/></w:body></w:document>',
  );
  archive.file(
    "[Content_Types].xml",
    `<Types><Override PartName="/${path}" ContentType="${scenario === "content type" ? "application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml" : "image/png"}"/>${scenario === "metadata type" ? '<Default Extension="rels" ContentType="image/png"/>' : ""}</Types>`,
  );
  archive.file(
    "word/_rels/document.xml.rels",
    `<Relationships>${scenario === "content type" ? "" : `<Relationship Id="style" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="${path.slice(5)}"/>`}${scenario === "metadata type" ? "<unused/>".repeat(WORD_LIMITS.auxiliaryMarkup + 1) : ""}</Relationships>`,
  );
  archive.file(
    path,
    scenario === "relationship bytes"
      ? `<styles>${"x".repeat(WORD_LIMITS.auxiliaryPartBytes)}</styles>`
      : scenario === "deep XML"
        ? `${"<styles>".repeat(65)}${"</styles>".repeat(65)}`
        : `<styles>${"<style/>".repeat(WORD_LIMITS.auxiliaryMarkup + 1)}</styles>`,
  );
  const bytes = await archive.generateAsync({ type: "arraybuffer", compression: "DEFLATE" });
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
      worker.postMessage({ type: "open", kind: "docx", bytes }, [bytes]);
    });
    expect(failureText(result)).toContain("Preview limited");
  } finally {
    worker.terminate();
  }
});

const EXPANDED_WORD_ROLES = [
  "footnotes",
  "note roots",
  "endnotes",
  "header",
  "footer",
  "comments",
  "styles",
  "style chain",
  "style count",
  "style visits",
  "numbering",
  "picture numbering",
] as const;

async function expandedWordFixture(role: (typeof EXPANDED_WORD_ROLES)[number]) {
  const archive = new JSZip();
  const ns = "http://schemas.openxmlformats.org/wordprocessingml/2006/main";
  const type = role.startsWith("style")
    ? "styles"
    : role === "picture numbering"
      ? "numbering"
      : role === "note roots"
        ? "footnotes"
        : role;
  archive.file(
    "_rels/.rels",
    '<Relationships><Relationship Id="doc" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>',
  );
  const text = (value: string) => `<w:p><w:r><w:t>${value}</w:t></w:r></w:p>`;
  // Each copy of the 2,000-paragraph payload costs 6,000 markup units, so enough
  // references (or pages) exceed the expansion budget.
  const copies = Math.ceil(WORD_LIMITS.expandedMarkup / 6_000) + 1;
  archive.file(
    "word/document.xml",
    `<w:document xmlns:w="${ns}" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><w:body>${text("body retained")}${Array.from({ length: copies }, () => `<w:p><w:r><w:footnoteReference w:id="1"/><w:endnoteReference w:id="1"/><w:commentReference w:id="1"/><w:br w:type="page"/></w:r></w:p>`).join("")}<w:sectPr><w:headerReference w:type="default" r:id="aux"/><w:footerReference w:type="default" r:id="aux"/></w:sectPr></w:body></w:document>`,
  );
  archive.file(
    "word/_rels/document.xml.rels",
    `<Relationships><Relationship Id="aux" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/${type}" Target="media/aux.xml"/></Relationships>`,
  );
  const xml =
    role === "style chain" || role === "style count" || role === "style visits"
      ? `<w:styles xmlns:w="${ns}">${Array.from({ length: role === "style count" ? WORD_LIMITS.styles + 1 : role === "style visits" ? Math.ceil(WORD_LIMITS.styleVisits / 30) + 1 : 1_000 }, (_, i) => `<w:style w:styleId="s${i}" w:type="paragraph">${i ? `<w:basedOn w:val="s${role === "style visits" && i >= 30 ? 29 : i - 1}"/>` : ""}<w:pPr><w:spacing w:after="120"/></w:pPr></w:style>`).join("")}</w:styles>`
      : role === "styles"
        ? `<w:styles xmlns:w="${ns}">${Array.from({ length: 100 }, (_, i) => `<w:style w:styleId="${"s".repeat(2_000)}${i}" w:type="paragraph"><w:basedOn w:val="s0"/><w:pPr><w:spacing w:after="120"/></w:pPr></w:style>`).join("")}</w:styles>`
        : role.includes("numbering")
          ? `<w:numbering xmlns:w="${ns}">${role === "picture numbering" ? '<w:numPicBullet w:numPicBulletId="1"/>' : ""}<w:abstractNum w:abstractNumId="1">${Array.from({ length: 9 }, (_, i) => `<w:lvl w:ilvl="${i}"><w:lvlText w:val="%1."/></w:lvl>`).join("")}</w:abstractNum>${Array.from({ length: WORD_LIMITS.numberingReferences + 1 }, (_, i) => `<w:num w:numId="${i}"><w:abstractNumId w:val="1"/></w:num>`).join("")}</w:numbering>`
          : role === "header" || role === "footer"
            ? `<w:${role === "header" ? "hdr" : "ftr"} xmlns:w="${ns}">${text("omitted payload").repeat(2_000)}</w:${role === "header" ? "hdr" : "ftr"}>`
            : `<w:${role} xmlns:w="${ns}"><w:${role.slice(0, -1)} w:id="1">${text("omitted payload").repeat(2_000)}</w:${role.slice(0, -1)}></w:${role}>`;
  archive.file("word/media/aux.xml", xml);
  if (role === "note roots") {
    // Each note's XML repeats the 32 KB root, which the expansion budget charges twice.
    const notes = Math.ceil(WORD_LIMITS.expandedBytes / 64_000) + 1;
    archive.file(
      "word/document.xml",
      `<w:document xmlns:w="${ns}"><w:body>${text("body retained")}${Array.from({ length: notes }, (_, id) => `<w:p><w:r><w:footnoteReference w:id="${id}"/></w:r></w:p>`).join("")}</w:body></w:document>`,
    );
    archive.file(
      "word/media/aux.xml",
      `<w:footnotes xmlns:w="${ns}" padding="${"x".repeat(32_000)}">${Array.from({ length: notes }, (_, id) => `<w:footnote w:id="${id}">${text("omitted payload")}</w:footnote>`).join("")}</w:footnotes>`,
    );
  }
  return archive.generateAsync({ type: "blob", compression: "DEFLATE" });
}

// Rendering starts a Word engine worker per case, which compiles about 30 MB of WebAssembly and
// took 10-17 s per test on loaded CI runners. Omission and retention are prepareOffice decisions,
// so they are checked there.
it.each(EXPANDED_WORD_ROLES)(
  "keeps the body and omits expanded %s from the prepared document",
  async (role) => {
    const file = await expandedWordFixture(role);
    const { SaxesParser } = await import("saxes");
    const { prepareOffice } = await import("./officeArchive");
    const parse = vi.spyOn(SaxesParser.prototype, "write");
    try {
      const prepared = await prepareOffice(await file.arrayBuffer(), "docx");
      expect(prepared.truncated).toBe(true);
      if (role === "note roots")
        expect(
          parse.mock.calls.reduce(
            (sum, [chunk]) => sum + (typeof chunk === "string" ? chunk.length : 0),
            0,
          ),
        ).toBeLessThan(WORD_LIMITS.expandedBytes + 4 * 1024 * 1024);
      const bounded = await JSZip.loadAsync(prepared.bytes);
      const markup = await bounded.file("word/document.xml")!.async("string");
      expect(markup).toContain("body retained");
      expect(bounded.file("word/media/aux.xml")).toBeNull();
      // A dangling header or footer reference makes the engine reject the whole body.
      expect(markup).not.toMatch(/<w:(header|footer)Reference/);
      for (const entry of Object.values(bounded.files))
        if (!entry.dir) expect(await entry.async("string")).not.toContain("omitted payload");
    } finally {
      parse.mockRestore();
    }
  },
);

it.each([
  "ordinary parts",
  "unused parts",
  "independent styles",
  "inherited styles",
  "python-docx package",
  "default template styles",
  "binary package properties",
])("retains Word %s without a limit warning", async (scenario) => {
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
    expect(await bounded.file("word/styles.xml")!.async("string")).toContain('w:styleId="Table99"');
  }
  if (ordinary) {
    expect(markup).toMatch(/<w:headerReference/);
    expect(markup).toMatch(/<w:footerReference/);
    for (const role of ["header", "footer", "footnotes", "endnotes", "comments"])
      expect(await bounded.file(`word/${role}.xml`)!.async("string")).toContain(`${role} retained`);
  }
});

it.each([false, true])(
  "bounds shared-string text including CDATA %s per cell and across sheets in the worker",
  async (cdata) => {
    const { default: JSZip } = await import("jszip");
    const archive = new JSZip();
    archive.file(
      "xl/workbook.xml",
      '<workbook xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="one" sheetId="1" r:id="s"/><sheet name="two" sheetId="2" r:id="s"/></sheets></workbook>',
    );
    archive.file(
      "xl/_rels/workbook.xml.rels",
      '<Relationships><Relationship Id="s" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/></Relationships>',
    );
    const sharedPath = cdata ? "customStrings.xml" : "sharedStrings.xml";
    archive.file(
      "xl/_rels/workbook.xml.rels",
      (await archive.file("xl/_rels/workbook.xml.rels")!.async("string")).replace(
        "</Relationships>",
        `<Relationship Id="strings" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/sharedStrings" Target="${sharedPath}"/></Relationships>`,
      ),
    );
    const content = "x".repeat(32_767);
    archive.file(
      `xl/${sharedPath}`,
      `<sst><si><t>${cdata ? `<![CDATA[${content}]]>` : content}</t></si></sst>`,
    );
    archive.file(
      "xl/worksheets/sheet1.xml",
      `<worksheet><sheetData>${Array.from({ length: 500 }, (_, i) => `<row r="${i + 1}">${Array.from({ length: 50 }, (_, j) => `<c r="${j < 26 ? String.fromCharCode(65 + j) : "A" + String.fromCharCode(65 + j - 26)}${i + 1}" t="s"><v>${cdata ? "<![CDATA[0]]>" : "0"}</v></c>`).join("")}</row>`).join("")}</sheetData></worksheet>`.replace(
        '<c r="A1" t="s"><v><![CDATA[0]]></v></c>',
        `<c r="A1" t="inlineStr"><is><t><![CDATA[${content}]]></t></is></c>`,
      ),
    );
    const file = await archive.generateAsync({ type: "blob", compression: "DEFLATE" });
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
          .then((bytes) => worker.postMessage({ type: "open", kind: "xlsx", bytes }, [bytes]));
      });
      expect(result.type).toBe("xlsx");
      if (result.type !== "xlsx") throw new Error("Expected bounded workbook");
      const bounded = await JSZip.loadAsync(result.bytes);
      const sheet = new DOMParser().parseFromString(
        await bounded.file("xl/worksheets/sheet1.xml")!.async("string"),
        "application/xml",
      );
      const cells = [...sheet.getElementsByTagName("t")].map((cell) => cell.textContent ?? "");
      expect(cells.reduce((total, cell) => total + cell.length, 0)).toBe(1024 * 1024);
      expect(Math.max(...cells.map((cell) => cell.length))).toBe(4096);
      expect(result.truncated).toBe(true);
    } finally {
      worker.terminate();
    }
  },
);

// A body just over the read limit once each paragraph repeats its text this often.
it.each([1, Math.ceil(WORD_LIMITS.bodyBytes / 5_000 / 4)])(
  "counts shared Word settings once with %s text repetitions",
  async (repetitions) => {
    const { default: JSZip } = await import("jszip");
    const archive = new JSZip();
    const ns = "http://schemas.openxmlformats.org/wordprocessingml/2006/main";
    archive.file(
      "word/document.xml",
      `<w:document xmlns:w="${ns}"><w:body>${`<w:p><w:r><w:t>${"body".repeat(repetitions)}</w:t></w:r></w:p>`.repeat(5_000)}</w:body></w:document>`,
    );
    archive.file(
      "word/_rels/document.xml.rels",
      '<Relationships><Relationship Id="settings" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/settings" Target="settings.xml"/></Relationships>',
    );
    const settings = `<w:settings xmlns:w="${ns}"><w:unused>${"s".repeat(120_000)}</w:unused></w:settings>`;
    archive.file("word/settings.xml", settings);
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
        worker.postMessage({ type: "open", kind: "docx", bytes }, [bytes]);
      });
      expect(result.type).toBe("docx");
      if (result.type !== "docx") throw new Error("Expected a Word prefix");
      expect(result.truncated).toBe(repetitions > 1);
      const bounded = await JSZip.loadAsync(result.bytes);
      const document = await bounded.file("word/document.xml")!.async("string");
      const retainedSettings = await bounded.file("word/settings.xml")!.async("string");
      expect(document.match(/<w:p>/g)!.length).toBeGreaterThan(100);
      expect(document.length).toBeLessThanOrEqual(WORD_LIMITS.bodyBytes);
      expect(retainedSettings).toBe(settings);
    } finally {
      worker.terminate();
    }
  },
);

it.each(["repeated binary", "XML relationship alias", "duplicate relationship ID"])(
  "bounds Word image expansion for %s",
  async (scenario) => {
    const { default: JSZip } = await import("jszip");
    const archive = new JSZip();
    archive.file(
      "[Content_Types].xml",
      '<Types><Default Extension="png" ContentType="image/png"/></Types>',
    );
    archive.file(
      "word/_rels/document.xml.rels",
      `<Relationships><Relationship Id="image" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/${scenario === "XML relationship alias" ? "styles" : "image"}" Target="media/payload.png"/>${scenario === "duplicate relationship ID" ? '<Relationship Id="image" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="media/tiny.png"/>' : ""}</Relationships>`,
    );
    archive.file(
      "word/media/payload.png",
      scenario === "XML relationship alias" ? "<styles/>" : new Uint8Array(8 * 1024 * 1024),
    );
    if (scenario === "duplicate relationship ID")
      archive.file("word/media/tiny.png", new Uint8Array(1));
    archive.file(
      "word/document.xml",
      `<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><w:body><w:p>${'<w:r><a:blip r:embed="image"/></w:r>'.repeat(7)}</w:p></w:body></w:document>`,
    );
    const bytes = await archive.generateAsync({ type: "arraybuffer", compression: "DEFLATE" });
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
        worker.postMessage({ type: "open", kind: "docx", bytes }, [bytes]);
      });
      expect(failureText(result)).toContain("expanded markup");
    } finally {
      worker.terminate();
    }
  },
);

it.each(["XFD200", "XFD300", "XFD1048576", "AX500", "AZ9999999"])(
  "bounds spreadsheet cells at %s before padding",
  async (ref) => {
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
  },
);

it.each(['<u val="double"/>', '<u val="double"></u>'])(
  "shows workbook formats and underline %s",
  async (underline) => {
    const { default: JSZip } = await import("jszip");
    const archive = new JSZip();
    archive.file(
      "xl/workbook.xml",
      '<workbook xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="Styles" sheetId="1" r:id="rId1"/></sheets></workbook>',
    );
    archive.file(
      "xl/_rels/workbook.xml.rels",
      '<Relationships><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/></Relationships>',
    );
    archive.file(
      "xl/styles.xml",
      `<styleSheet><numFmts count="4"><numFmt numFmtId="164" formatCode="0.000"/><numFmt numFmtId="65535" formatCode="0.0000"/><numFmt numFmtId="007" formatCode="&quot;￥&quot;#,##0.00"/><numFmt numFmtId="82" formatCode="[$-010409]dd-mmm-yyyy"/></numFmts><fonts count="2"><font><sz val="11"/></font><font>${underline}<sz val="11"/></font></fonts><cellXfs count="4"><xf numFmtId="0" fontId="0"/><xf numFmtId="7" fontId="0"/><xf numFmtId="82" fontId="0"/><xf numFmtId="0" fontId="1"/></cellXfs></styleSheet>`,
    );
    archive.file(
      "xl/worksheets/sheet1.xml",
      '<worksheet><sheetData><row r="1"><c r="A1" s="1"><v>100</v></c><c r="B1" s="2"><v>44986</v></c><c r="C1" s="3" t="inlineStr"><is><t>Total</t></is></c></row></sheetData></worksheet>',
    );
    const { prepareOffice } = await import("./officeArchive");
    const prepared = await prepareOffice(
      await archive.generateAsync({ type: "arraybuffer" }),
      "xlsx",
    );
    const styles = await (
      await JSZip.loadAsync(prepared.bytes)
    )
      .file("xl/styles.xml")!
      .async("string");
    expect(styles).toContain(underline);
    expect(styles).toContain('numFmtId="007"');
    const worker = new Worker(new URL("./office/spreadsheet.worker.ts", import.meta.url), {
      type: "module",
    });
    try {
      const { createWorkerClient } = await import("./office/worker-rpc");
      const client = createWorkerClient<import("./office/sheet-protocol").SheetMethods>(worker);
      const bytes = prepared.bytes;
      await client.call("open", { bytes, view: prepared.view! }, { transfer: [bytes] });
      const cells = await client.call("cells", {
        sheet: 0,
        range: { top: 0, bottom: 0, left: 0, right: 1 },
      });
      // Ids under 164 that a workbook defines keep its formats, not Excel's built-in ones.
      expect(cells[0]).toEqual(["￥100.00", "01-Mar-2023"]);
    } finally {
      worker.terminate();
    }
    archive.file("xl/styles.xml", "<styleSheet><numFmts/><numFmts/></styleSheet>");
    await expect(
      prepareOffice(await archive.generateAsync({ type: "arraybuffer" }), "xlsx"),
    ).rejects.toMatchObject({ code: "workbook-duplicate-styles" });
  },
);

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

it.each([60, 100])("prepares all %i pages of a table-heavy Word report", async (pages) => {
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

it("loads an edited HTML file outside the workspace from a renewed URL", async () => {
  const { WorkspaceBrowserPreview } = await import("./FilePreviewPanel");
  const preview = (mutation: string) => (
    <WorkspaceBrowserPreview
      environmentId={EnvironmentId.make("test")}
      threadRef={{ environmentId: EnvironmentId.make("test"), threadId: ThreadId.make("test") }}
      draft={false}
      workspaceRoot="/repo"
      absolutePath="/tmp/report.html"
      title="Report"
      workspaceMutationId={mutation}
    />
  );
  assetUrlState.mockReturnValue({ _tag: "Success", url: "data:text/html,original", expiresAt: 0 });
  await using screen = await render(preview("first"));
  const opened = screen.container.querySelector("iframe");
  expect(opened?.getAttribute("src")).toMatch(/^data:text\/html,original/);

  assetUrlState.mockReturnValue({
    _tag: "Success",
    url: "data:text/html,original",
    expiresAt: 0,
    waiting: true,
  });
  await screen.rerender(preview("second"));
  expect(assetUrlState).toHaveBeenLastCalledWith(expect.anything(), expect.anything(), "second");
  expect(screen.container.querySelector("iframe")).toBe(opened);

  assetUrlState.mockReturnValue({ _tag: "Success", url: "data:text/html,edited", expiresAt: 0 });
  await screen.rerender(preview("second"));
  expect(screen.container.querySelector("iframe")?.getAttribute("src")).toMatch(
    /^data:text\/html,edited/,
  );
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
});

function planningPdf(
  titles = ["Quarterly outlook", "Delivery milestones", "Budget and risks"],
  firstHeight = 140,
  pageHeight = 792,
) {
  const objects = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    `<< /Type /Pages /Count ${titles.length} /Kids [${titles.map((_, index) => `${3 + index * 2} 0 R`).join(" ")}] >>`,
  ];
  const font = 3 + titles.length * 2;
  for (const [index, title] of titles.entries()) {
    const text = `/GS1 gs BT /F1 24 Tf 30 ${index === 0 ? 70 : 700} Td ${index === 0 ? "(Quarter) Tj /F2 24 Tf (ly outlook) Tj" : `(${title}) Tj`} ET`;
    objects.push(
      `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 ${index === 0 ? firstHeight : pageHeight}] /Rotate ${index === 2 ? 90 : 0} /Resources << /Font << /F1 ${font} 0 R /F2 ${font + 1} 0 R >> /ExtGState << /GS1 << /TR << /FunctionType 2 /Domain [0 1] /C0 [0] /C1 [1] /N 2 >> >> >> >> /Contents ${4 + index * 2} 0 R >>`,
      `<< /Length ${text.length} >>\nstream\n${text}\nendstream`,
    );
  }
  objects.push("<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>");
  objects.push("<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold >>");
  let source = "%PDF-1.4\n";
  const offsets = [0];
  for (const [index, object] of objects.entries()) {
    offsets.push(source.length);
    source += `${index + 1} 0 obj\n${object}\nendobj\n`;
  }
  const xref = source.length;
  source += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${offsets
    .slice(1)
    .map((offset) => `${String(offset).padStart(10, "0")} 00000 n \n`)
    .join("")}trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF`;
  return new Blob([source], { type: "application/pdf" });
}

it("retries a failed workspace PDF with a URL renewed after the retry", async () => {
  const { WorkspaceBrowserPreview } = await import("./FilePreviewPanel");
  using _native = vi.spyOn(navigator, "pdfViewerEnabled", "get").mockReturnValue(false);
  const expired = URL.createObjectURL(planningPdf());
  URL.revokeObjectURL(expired);
  const renewed = URL.createObjectURL(planningPdf());
  const preview = (src: string) => {
    assetUrlState.mockReturnValue({
      _tag: "Success",
      url: `${src}#preview`,
      fileRevision: "same-file",
      expiresAt: Number.MAX_SAFE_INTEGER,
    });
    const environmentId = EnvironmentId.make("test");
    return (
      <WorkspaceBrowserPreview
        environmentId={environmentId}
        threadRef={{ environmentId, threadId: ThreadId.make("pdf-renewal") }}
        draft={false}
        absolutePath="/repo/planning.pdf"
        workspaceRoot="/repo"
        title="Planning PDF"
        workspaceMutationId={null}
      />
    );
  };
  try {
    await using screen = await render(preview(expired));
    const retry = screen.getByRole("button", { name: "Try again", exact: true });
    await expect.element(retry).toBeVisible();
    await retry.click();
    await expect.element(retry).toBeVisible();
    await screen.rerender(preview(renewed));
    await expect.element(screen.getByText("1 / 3 pages")).toBeVisible();
  } finally {
    URL.revokeObjectURL(renewed);
  }
});

const failureText = (result: OfficeWorkerResult) =>
  result.type === "error" ? previewFailureText(result) : null;

it("does not call an OpenDocument sheet empty when its values are beyond the column limit", async () => {
  const file = await new JSZip()
    .file(
      "content.xml",
      '<office:document><table:table table:name="Shipments"><table:table-row><table:table-cell table:number-columns-repeated="50"/><table:table-cell office:value-type="string"><text:p>Final shipment</text:p></table:table-cell></table:table-row></table:table></office:document>',
    )
    .generateAsync({ type: "blob" });
  await using screen = await render(
    <div style={{ display: "flex", height: 400, width: 600 }}>
      <AttachmentFilePreview
        name="shipments.ods"
        mimeType="application/octet-stream"
        sizeBytes={file.size}
        file={file}
      />
    </div>,
  );
  await vi.waitFor(
    () => expect(screen.container.textContent).toContain("Limited to 500 rows and 50 columns"),
    { timeout: 10_000 },
  );
  expect(screen.container.textContent).not.toContain("This sheet is empty.");
  expect(screen.container.textContent).toContain(
    "This sheet has values beyond the previewed columns.",
  );
});

it("opens each spreadsheet sheet at its own reading position", async () => {
  const table = (name: string) =>
    `<table:table table:name="${name}">${Array.from(
      { length: 500 },
      (_, row) =>
        `<table:table-row><table:table-cell><text:p>${name} ${row}</text:p></table:table-cell></table:table-row>`,
    ).join("")}</table:table>`;
  const file = await new JSZip()
    .file("content.xml", `<office:document>${table("A")}${table("B")}</office:document>`)
    .generateAsync({ type: "blob" });
  await using screen = await render(
    <PreviewPositionKey value="book.ods">
      <div style={{ display: "flex", height: 400, width: 600 }}>
        <AttachmentFilePreview
          name="book.ods"
          mimeType="application/octet-stream"
          sizeBytes={file.size}
          file={file}
        />
      </div>
    </PreviewPositionKey>,
  );
  const scroller = () =>
    screen.container
      .querySelector<HTMLElement>("[data-preview-row]")
      ?.closest<HTMLElement>(".overflow-auto") ?? expect.unreachable();
  const firstVisibleRow = () => {
    const top = scroller().getBoundingClientRect().top;
    const row = Array.from(scroller().querySelectorAll<HTMLElement>("[data-preview-row]")).find(
      (node) => node.getBoundingClientRect().bottom > top + 1,
    );
    return Number(row?.dataset.previewRow);
  };
  await vi.waitFor(() => expect(screen.container.textContent).toContain("A 0"), {
    timeout: 10_000,
  });
  scroller().scrollTop = 300 * 29;
  scroller().dispatchEvent(new Event("scroll"));
  await vi.waitFor(() => expect(firstVisibleRow()).toBeGreaterThan(250));
  const saved = firstVisibleRow();

  await screen.getByRole("button", { name: "Next sheet" }).click();
  await vi.waitFor(() => expect(screen.container.textContent).toContain("B 0"));
  expect(firstVisibleRow(), "an unopened sheet starts at the top").toBe(0);

  await screen.getByRole("button", { name: "Previous sheet" }).click();
  await vi.waitFor(() => expect(firstVisibleRow()).toBe(saved));
});

it("labels a blank OpenDocument sheet name with its numbered fallback", async () => {
  const sheet = (name: string) =>
    `<table:table table:name="${name}"><table:table-row><table:table-cell><text:p>${name}</text:p></table:table-cell></table:table-row></table:table>`;
  const file = await new JSZip()
    .file("content.xml", `<office:document>${sheet("   ")}${sheet("Second")}</office:document>`)
    .generateAsync({ type: "blob" });
  await using screen = await render(
    <div style={{ display: "flex", height: 400, width: 600 }}>
      <AttachmentFilePreview
        name="book.ods"
        mimeType="application/octet-stream"
        sizeBytes={file.size}
        file={file}
      />
    </div>,
  );
  const picker = screen.getByRole("combobox", { name: "Sheet" });
  await expect.element(picker, { timeout: 10_000 }).toHaveTextContent("Sheet 1");
  await picker.click();
  await expect.element(page.getByRole("option", { name: "Sheet 1" })).toBeVisible();
  await page.getByRole("option", { name: "Second" }).click();
  await expect.element(picker).toHaveTextContent("Second");
});

it("labels a blank OpenDocument slide name with its numbered fallback", async () => {
  const file = await new JSZip()
    .file(
      "content.xml",
      '<office:document><draw:page draw:name="   "><text:p>Intro</text:p></draw:page></office:document>',
    )
    .generateAsync({ type: "blob" });
  await using screen = await render(
    <div style={{ display: "flex", height: 400, width: 600 }}>
      <AttachmentFilePreview
        name="deck.odp"
        mimeType="application/octet-stream"
        sizeBytes={file.size}
        file={file}
      />
    </div>,
  );
  await vi.waitFor(
    () => expect(screen.container.querySelector("iframe")?.title).toBe("deck.odp: Page 1"),
    { timeout: 10_000 },
  );
});

it("renders EPUB publisher styles and follows an anchored link to a fixed-layout section", async () => {
  const archive = new JSZip()
    .file("META-INF/container.xml", '<container><rootfile full-path="OPS/book.opf"/></container>')
    .file(
      "OPS/book.opf",
      `<package xmlns="http://www.idpf.org/2007/opf">
      <manifest>
        <item id="front" href="front.xhtml" media-type="application/xhtml+xml"/>
        <item id="art" href="art.xhtml" media-type="application/xhtml+xml"/>
        <item id="nav" href="nav.xhtml" media-type="application/xhtml+xml" properties="nav"/>
        <item id="poster" href="illustration.svg" media-type="image/svg+xml"/>
      </manifest>
      <spine page-progression-direction="rtl">
        <itemref idref="front"/><itemref idref="art" properties="rendition:layout-pre-paginated"/>
        <itemref idref="poster"/>
      </spine>
    </package>`,
    )
    .file(
      "OPS/nav.xhtml",
      `<html xmlns:epub="http://www.idpf.org/2007/ops"><body>
      <nav epub:type="toc"><ol><li><a href="art.xhtml#figure">Illustration</a></li></ol></nav>
    </body></html>`,
    )
    .file(
      "OPS/front.xhtml",
      `<!DOCTYPE html []><html xmlns:epub="http://www.idpf.org/2007/ops"><head>
      <link rel="stylesheet" href="styles/book.css"/>
    </head><body dir="rtl"><section epub:type="chapter">
      <p id="opening"><span id="pagebreak"/>Opening</p><pre>
      <code>npm test</code></pre><a href="art.xhtml#figure">See illustration</a>
      <a href="https://example.invalid/">External</a><a href="javascript:alert(1)">Unsafe</a><a href="ftp://example.invalid/book">Legacy link</a>
      <p id="caption"><a href="#opening"><big>Figure</big> <a href="art.xhtml#figure">See table</a> for details.</a></p>
      <math xmlns="http://www.w3.org/1998/Math/MathML"><mfrac><mi>x</mi><mn>2</mn></mfrac></math>
      <math xmlns="http://www.w3.org/1998/Math/MathML"><mfenced id="interval" open="[" close="]" separators=" ; "><mi>a</mi>
        <mi>b</mi><mi>c</mi></mfenced></math>
      <math xmlns="http://www.w3.org/1998/Math/MathML"><mfenced id="tuple" open="⟨" close="⟩"><mi>x</mi></mfenced></math>
      <video autoplay=""></video><video preload="metadata"></video>
      <object id="illustrated-object" type="image/svg+xml" data="illustration.svg" width="200" height="100">Illustration</object>
      <object type="application/x-example" data="illustration.svg"><p id="object-fallback">Fallback text</p></object>
      <form id="workbook" action="https://example.invalid/submit" onsubmit="return false">
        <fieldset><legend>Worksheet</legend>
          <label for="answer">Answer</label><input id="answer" type="checkbox" checked="" autofocus=""/>
          <textarea rows="5" cols="30">\nExample</textarea>
          <select><option>First</option><option selected="">Second</option></select>
          <button type="submit" formaction="https://example.invalid/submit">Submit</button>
          <input type="image" src="illustration.svg" width="100" height="50" alt="Submit illustration"/>
          <meter min="0" max="100" value="75"/>
        </fieldset>
      </form>
      <table border="0" cellpadding="0" cellspacing="0"><tr><td align="center" valign="top">Value</td></tr></table>
      <svg xmlns="http://www.w3.org/2000/svg" width="20" height="20">
        <style>#swatch { fill: red; }</style><rect id="swatch" width="20" height="20"/>
      </svg>
      <style>#swatch { fill: blue; }</style>
    </section></body></html>`,
    )
    .file(
      "OPS/styles/book.css",
      `@import "accent.css";
      @namespace epub "http://www.idpf.org/2007/ops";
      section[epub|type="chapter"] { background-image: url("../illustration.svg"); }
      #opening { background-image: url("data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVQIHWP4z8DwHwAFgAI/ScLbtAAAAABJRU5ErkJggg=="); }`,
    )
    .file("OPS/styles/accent.css", "\uFEFF#opening { color: rgb(30, 45, 60); }")
    .file(
      "OPS/illustration.svg",
      `<?xml-stylesheet href="styles/poster.css" type="text/css"?>
        <svg xmlns="http://www.w3.org/2000/svg" xmlns:epub="http://www.idpf.org/2007/ops" epub:type="figure" viewBox="0 0 200 100">
          <defs><marker id="arrow" viewBox="0 0 10 10" refX="10" refY="5" orient="auto">
            <path d="M 0 0 L 10 5 L 0 10 z" />
          </marker></defs>
          <rect id="poster" epub:type="cover-image" width="200" height="100"/>
          <line x1="10" y1="10" x2="100" y2="10" stroke="black" marker-end="url(#arrow)"/>
        </svg>`,
    )
    .file("OPS/styles/poster.css", "#poster { fill: rgb(230, 200, 12); }")
    .file(
      "OPS/art.xhtml",
      `<html><head><meta name="viewport" content="width=1000,height=500"/><base href="https://publisher.example/edition/"/></head>
      <body><svg xmlns="http://www.w3.org/2000/svg" id="figure" viewBox="0 0 200 100"><rect width="200" height="100" fill="gold"/></svg>
      <a href="/illustrations">More illustrations</a></body></html>`,
    );
  const file = await archive.generateAsync({ type: "blob" });
  await using screen = await render(
    <div style={{ display: "flex", height: 400, width: 600 }}>
      <AttachmentFilePreview
        name="illustrated.epub"
        mimeType="application/epub+zip"
        sizeBytes={file.size}
        file={file}
      />
    </div>,
  );
  function frame() {
    return screen.container.querySelector("iframe");
  }
  // The cold worker parse takes most of a second; wait for the frame's onLoad pass before asserting.
  await vi.waitFor(
    () => {
      const doc = frame()?.contentDocument;
      expect(doc?.body.dir).toBe("rtl");
      expect(doc?.querySelector("epub-nested-link")).toBeNull();
    },
    { timeout: 10_000 },
  );
  await vi.waitFor(() => {
    const doc = frame()?.contentDocument;
    expect(doc?.querySelector("pre")?.textContent).toBe("\n      npm test");
    expect(doc?.getElementById("pagebreak")?.textContent).toBe("");
    const caption = doc?.querySelector("#caption > a");
    expect(caption?.textContent).toBe("Figure See table for details.");
    expect(caption?.querySelector("big")?.textContent).toBe("Figure");
    expect(caption?.querySelector("a")?.getAttribute("data-epub-anchor")).toBe("figure");
    expect(doc?.querySelector('a[href="#"][aria-disabled="true"]')?.textContent).toBe(
      "Legacy link",
    );
    const table = doc?.querySelector("table");
    const cell = table?.querySelector("td");
    expect(table?.querySelector(":scope > tr > td")).toBe(cell);
    expect(doc!.defaultView!.getComputedStyle(table!).borderSpacing).toBe("0px");
    const cellStyle = doc!.defaultView!.getComputedStyle(cell!);
    expect(cellStyle.paddingTop).toBe("0px");
    expect(cellStyle.textAlign).toMatch(/center$/);
    expect(cellStyle.verticalAlign).toBe("top");
    expect(doc?.querySelector("mfrac")?.namespaceURI).toBe("http://www.w3.org/1998/Math/MathML");
    expect(
      Array.from(doc?.querySelectorAll("#interval mo") ?? [], (operator) => operator.textContent),
    ).toEqual(["[", ";", ";", "]"]);
    const tupleFences = Array.from(doc?.querySelectorAll("#tuple > mo") ?? []);
    expect(tupleFences.map((operator) => operator.textContent)).toEqual(["⟨", "⟩"]);
    for (const fence of tupleFences) expect(fence.getBoundingClientRect().width).toBeGreaterThan(0);
    const videos = doc?.querySelectorAll("video");
    expect(videos?.[0]?.getAttribute("preload")).toBeNull();
    expect(videos?.[0]?.autoplay).toBe(false);
    expect(videos?.[1]?.preload).toBe("metadata");
    expect(doc?.querySelector("object")).toBeNull();
    expect(doc?.querySelector("#object-fallback")?.textContent).toBe("Fallback text");
    const illustration = doc?.querySelector<HTMLImageElement>("img#illustrated-object");
    expect(illustration?.alt).toBe("Illustration");
    expect(illustration?.naturalWidth).toBeGreaterThan(0);
    const workbook = doc?.querySelector<HTMLFormElement>("#workbook");
    expect(workbook?.querySelector("legend")?.textContent).toBe("Worksheet");
    expect(workbook?.hasAttribute("action")).toBe(false);
    expect(workbook?.hasAttribute("onsubmit")).toBe(false);
    const answer = workbook?.querySelector<HTMLInputElement>("#answer");
    expect(answer?.labels?.[0]?.textContent).toBe("Answer");
    expect(answer?.checked).toBe(true);
    expect(answer?.autofocus).toBe(false);
    expect(workbook?.querySelector("textarea")?.value).toBe("\nExample");
    expect(workbook?.querySelector("select")?.value).toBe("Second");
    expect(workbook?.querySelector("button")?.hasAttribute("formaction")).toBe(false);
    expect(workbook?.querySelector<HTMLInputElement>('input[type="image"]')?.src).toMatch(/^blob:/);
    expect(workbook?.querySelector("meter")?.value).toBe(75);
    expect(
      workbook?.querySelectorAll(
        "input:disabled, textarea:disabled, select:disabled, button:disabled",
      ),
    ).toHaveLength(5);
    expect(doc?.querySelector('a[data-epub-external][href="#"]')?.textContent).toBe("External");
    expect(
      doc?.querySelector('a[href="https://example.invalid/"],a[href^="javascript:"]'),
    ).toBeNull();
    expect(doc!.defaultView!.getComputedStyle(doc!.querySelector("#opening")!).color).toBe(
      "rgb(30, 45, 60)",
    );
    expect(
      doc!.defaultView!.getComputedStyle(doc!.querySelector("#opening")!).backgroundImage,
    ).toContain("blob:");
    expect(doc!.defaultView!.getComputedStyle(doc!.querySelector("#swatch")!).fill).toBe(
      "rgb(0, 0, 255)",
    );
    expect(
      doc!.defaultView!.getComputedStyle(doc!.querySelector("section")!).backgroundImage,
    ).toContain("blob:");
  });
  const link = frame()!.contentDocument!.querySelector<HTMLAnchorElement>("a[href]")!;
  link.click();
  await vi.waitFor(() => {
    const doc = frame()?.contentDocument;
    expect(doc?.querySelector("svg#figure rect")).toBeTruthy();
    expect(doc?.querySelector("base")).toBeNull();
    expect(doc?.querySelector('a[href="#"]')?.getAttribute("data-epub-external")).toBe(
      "https://publisher.example/illustrations",
    );
    expect(frame()?.contentWindow?.innerWidth).toBe(1000);
    expect(frame()?.getBoundingClientRect().width).toBeGreaterThan(0);
    expect(frame()?.getBoundingClientRect().width).toBeLessThan(1000);
  });
  await screen.getByRole("button", { name: "Next chapter" }).click();
  await vi.waitFor(() => {
    const doc = frame()?.contentDocument;
    const poster = doc?.querySelector("#poster");
    expect(poster).toBeTruthy();
    expect(doc!.defaultView!.getComputedStyle(poster!).fill).toBe("rgb(230, 200, 12)");
    expect(doc?.querySelector("marker#arrow")?.getAttribute("orient")).toBe("auto");
    expect(doc?.querySelector("line")?.getAttribute("marker-end")).toBe("url(#arrow)");
    expect(doc?.scrollingElement?.scrollHeight).toBe(100);
  });
  await screen.getByRole("button", { name: "Previous chapter" }).click();
  await vi.waitFor(() =>
    expect(frame()?.contentDocument?.querySelector("svg#figure")).toBeTruthy(),
  );
  await screen.getByRole("button", { name: "Previous chapter" }).click();
  await vi.waitFor(() => expect(frame()?.contentDocument?.querySelector("#opening")).toBeTruthy());
});

it("highlights EPUB narration cues during playback and pauses on chapter change", async () => {
  const sampleRate = 8_000;
  const pcm = new Uint8Array(44 + sampleRate * 2 * 8);
  const header = new DataView(pcm.buffer);
  const encoder = new TextEncoder();
  pcm.set(encoder.encode("RIFF"), 0);
  pcm.set(encoder.encode("WAVEfmt "), 8);
  pcm.set(encoder.encode("data"), 36);
  header.setUint32(4, pcm.length - 8, true);
  header.setUint32(16, 16, true);
  header.setUint16(20, 1, true);
  header.setUint16(22, 1, true);
  header.setUint32(24, sampleRate, true);
  header.setUint32(28, sampleRate * 2, true);
  header.setUint16(32, 2, true);
  header.setUint16(34, 16, true);
  header.setUint32(40, pcm.length - 44, true);
  const { default: JSZip } = await import("jszip");
  const file = await new JSZip()
    .file(
      "META-INF/container.xml",
      '<container><rootfiles><rootfile full-path="book.opf"/></rootfiles></container>',
    )
    .file(
      "book.opf",
      `<package><manifest>
      <item id="chapter" href="chapter.xhtml" media-type="application/xhtml+xml" media-overlay="read"/>
      <item id="end" href="end.xhtml" media-type="application/xhtml+xml"/>
      <item id="read" href="read.smil" media-type="application/smil+xml"/>
    </manifest><spine><itemref idref="chapter"/><itemref idref="end"/></spine></package>`,
    )
    .file(
      "chapter.xhtml",
      '<html><body><p id="first">First phrase</p><p id="second">Second phrase</p></body></html>',
    )
    .file("end.xhtml", "<html><body><p>End</p></body></html>")
    .file(
      "read.smil",
      `<smil xmlns="http://www.w3.org/ns/SMIL"><body>
      <par><text src="chapter.xhtml#first"/><audio src="audio.wav" clipEnd="4s"/></par>
      <par><text src="chapter.xhtml#second"/><audio src="audio.wav" clipBegin="4s" clipEnd="8s"/></par>
    </body></smil>`,
    )
    .file("audio.wav", pcm)
    .generateAsync({ type: "blob" });
  await using screen = await render(
    <div className="flex h-[480px] w-[360px]">
      <AttachmentFilePreview
        name="read-along.epub"
        mimeType="application/epub+zip"
        sizeBytes={file.size}
        file={file}
      />
    </div>,
  );
  const read = screen.getByRole("button", { name: "Read aloud" });
  await expect.element(read).toBeVisible();
  const player = screen.container.querySelector("audio")!;
  player.muted = true;
  const activePhrase = () =>
    screen.container
      .querySelector("iframe")
      ?.contentDocument?.querySelector(".supaterm-epub-narration-active")?.id;
  await read.click();
  await vi.waitFor(() => expect(activePhrase()).toBe("first"));
  player.currentTime = 4.1;
  await vi.waitFor(() => expect(activePhrase()).toBe("second"));
  await screen.getByRole("button", { name: "Next chapter" }).click();
  await vi.waitFor(() => expect(player.paused).toBe(true));
});

it.each([
  ["firmware", "Save it to open in an app that supports this format."],
  [".cache", "Save it to open in an app that supports this format."],
  ["a.dir/firmware", "Save it to open in an app that supports this format."],
  ["blob.foo", "Save it to open in an app that supports foo files."],
] as const)(
  "describes unsupported binary attachment %s without misreading its name as an extension",
  async (name, expected) => {
    const file = new Blob([new Uint8Array([0, 1, 2, 3])], { type: "application/octet-stream" });
    await using screen = await render(
      <AttachmentFilePreview name={name} mimeType={file.type} sizeBytes={file.size} file={file} />,
    );
    await expect
      .element(screen.getByText("No preview for this file", { exact: true }))
      .toBeVisible();
    await expect.element(screen.getByText(expected, { exact: true })).toBeVisible();
  },
);

it("selects only rendered Markdown attachment content on Cmd/Ctrl+A", async () => {
  const file = new Blob(["# Heading\n\nRendered attachment body.\n"], { type: "text/markdown" });
  await using screen = await render(
    <>
      <p>Surrounding chat thread.</p>
      <div className="flex h-80 flex-col">
        <AttachmentFilePreview
          name="notes.md"
          mimeType="text/markdown"
          sizeBytes={file.size}
          file={file}
        />
      </div>
    </>,
  );
  const body = screen.getByText("Rendered attachment body.");
  await expect.element(body).toBeVisible();

  await userEvent.click(body);
  await userEvent.keyboard("{ControlOrMeta>}a{/ControlOrMeta}");

  const selection = window.getSelection()?.toString() ?? "";
  expect(selection).toContain("Rendered attachment body.");
  expect(selection).not.toContain("Surrounding chat thread.");
  expect(selection).not.toContain("notes.md");
});

it("offers to save audio the browser cannot decode instead of a player that always fails", async () => {
  const aiff = new Blob([new Uint8Array(12)], { type: "audio/aiff" });
  await using screen = await render(
    <AttachmentFilePreview
      name="speech.aiff"
      mimeType="audio/aiff"
      sizeBytes={aiff.size}
      file={aiff}
    />,
  );
  await expect.element(screen.getByText("No preview for this file")).toBeVisible();
  expect(screen.container.querySelector("audio")).toBeNull();
});
