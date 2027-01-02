import { EnvironmentId, ThreadId } from "@supaterm/contracts/baseSchemas";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { type ReactElement } from "react";
import { createPortal } from "react-dom";
import { describe, expect, it, vi, onTestFinished } from "vite-plus/test";
import { userEvent } from "vite-plus/test/browser";

import { act, render } from "../../test/render";
import "../index.css";

import { filesystemEnvironment } from "../state/filesystem";
import { useRightPanelStore } from "../rightPanelStore";
import {
  CHAT_MARKDOWN_REMARK_PLUGINS_WITH_BREAKS,
  CHAT_USER_MARKDOWN_REMARK_PLUGINS,
  remarkEnableOrderedListNumbers,
} from "@supaterm/shared/markdownPipeline";
import remarkParse from "remark-parse";
import { unified } from "unified";
import { setMarkdownTaskChecked } from "@supaterm/shared/markdownTaskList";
import { getSyntaxHighlighterPromise } from "../lib/syntaxHighlighting";
import { HostImageUrlContext } from "./chat/hostImageUrl";
import { MarkdownFindContext } from "./chat/markdownFindContext";
import { useThreadFindHighlights } from "./chat/threadFindHighlights";

const { workspaceSearch, filesystemMetadata } = vi.hoisted(() => ({
  workspaceSearch: vi.fn(),
  filesystemMetadata: vi.fn(),
}));
const parsedSources = vi.hoisted(() => [] as string[]);
const resolvedFaviconUrls = vi.hoisted(() => new Set<string>());
const nativeFileDrag = vi.hoisted(() => ({ enabled: false }));
vi.mock(import("@supaterm/shared/favicon"), async (original) => {
  const actual = await original();
  return {
    ...actual,
    faviconUrlForOrigin: (...args: Parameters<typeof actual.faviconUrlForOrigin>) => {
      const resolved = actual.faviconUrlForOrigin(...args);
      if (resolved === null) return null;
      resolvedFaviconUrls.add(resolved);
      // Avoid live favicon fetches (and empty-404 onError races) in browser tests.
      return "data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7";
    },
  };
});
vi.mock(import("../useNativeFileDrag"), async (original) => {
  const actual = await original();
  return {
    useNativeFileDrag: (...args: Parameters<typeof actual.useNativeFileDrag>) => {
      const drag = actual.useNativeFileDrag(...args);
      return nativeFileDrag.enabled ? { ...drag, draggable: true } : drag;
    },
  };
});
vi.mock(import("mdast-util-from-markdown"), async (original) => {
  const actual = await original();
  return {
    ...actual,
    fromMarkdown: ((source: string, ...rest: never[]) => {
      parsedSources.push(String(source));
      return (actual.fromMarkdown as (...args: unknown[]) => unknown)(source, ...rest);
    }) as typeof actual.fromMarkdown,
  };
});

vi.mock(import("../state/use-atom-query-runner"), async (original) => ({
  ...(await original()),
  useAtomQueryRunner: ((family: unknown) =>
    family === filesystemEnvironment.getMetadata ? filesystemMetadata : workspaceSearch) as never,
}));

// Atoms derived from the server config run in the real registry over a missing config.
vi.mock(import("../state/server"), async (original) => {
  const actual = await original();
  const { Atom } = await import("effect/reactivity");
  const noConfig = Atom.make(null);
  const hostConfig = (os: string, windowsDrivePaths: boolean) =>
    Atom.make({
      environment: { platform: { os }, capabilities: { windowsDrivePaths } },
      availableEditors: [],
      settings: { providerInstances: {} },
      providers: [],
    });
  const hostConfigs: Record<string, ReturnType<typeof hostConfig>> = {
    "host-linux": hostConfig("linux", false),
    "host-windows": hostConfig("windows", true),
  };
  return {
    ...actual,
    serverEnvironment: {
      ...actual.serverEnvironment,
      configValueAtom: ((environmentId: string) => hostConfigs[environmentId] ?? noConfig) as never,
    },
  };
});
vi.mock(import("../state/session"), async (original) => {
  const { AuthStandardClientScopes } = await import("@supaterm/contracts/auth");
  const granted = new Set<string>(AuthStandardClientScopes);
  const hasScope = (environmentId: unknown, scope: string) =>
    environmentId !== null && granted.has(scope);
  return {
    ...(await original()),
    useEnvironmentScope: hasScope as never,
    readEnvironmentScope: hasScope as never,
    readPreparedConnection: ((environmentId: unknown) =>
      environmentId === "media" ? { httpBaseUrl: "http://media.test" } : null) as never,
  };
});
const deniedEnvironmentId = vi.hoisted(() => "denied-environment");
vi.mock(import("../state/filesystem"), async (original) => {
  const actual = await original();
  return {
    ...actual,
    useFilesystemReadAccess: ((environmentId: EnvironmentId | null) =>
      environmentId === deniedEnvironmentId
        ? { canReadFiles: false, isPending: false, error: null }
        : actual.useFilesystemReadAccess(environmentId)) as never,
  };
});
const contextMenuChoice = vi.hoisted(() => ({ value: null as string | null }));
vi.mock(import("../localApi"), async (original) => {
  const actual = await original();
  return {
    ...actual,
    readLocalApi: (() =>
      contextMenuChoice.value === null
        ? actual.readLocalApi()
        : { contextMenu: { show: async () => contextMenuChoice.value } }) as never,
  };
});
const threadWorktrees = vi.hoisted(() => new Map<string, string>());
vi.mock(import("../state/entities"), async (original) => {
  const actual = await original();
  return {
    ...actual,
    readThreadShell: ((ref: { threadId: string }) => {
      const worktreePath = threadWorktrees.get(ref.threadId);
      return worktreePath === undefined ? actual.readThreadShell(ref as never) : { worktreePath };
    }) as never,
  };
});
vi.mock(import("../remoteOpen"), async (original) => ({
  ...(await original()),
  useRemoteOpenResolution: () => ({ state: { mode: "local-exec" }, isResolved: true }) as never,
}));
// Each test picks the rendered diagram text; the Mermaid worker is not what these tests exercise.
vi.mock(import("../diagrams/mermaidRenderer"), async (original) => ({
  ...(await original()),
  renderMermaidDiagram: vi.fn(),
  peekMermaidDiagram: vi.fn(),
}));
import { peekMermaidDiagram, renderMermaidDiagram } from "../diagrams/mermaidRenderer";
import { stubDiagramGeometry } from "../../test/diagramGeometry";

const appearance = vi.hoisted(() => ({
  value: "light" as "light" | "dark",
  listeners: new Set<() => void>(),
}));
vi.mock(import("../hooks/useTheme"), async (original) => {
  const { useSyncExternalStore } = await import("react");
  const subscribe = (listener: () => void) => {
    appearance.listeners.add(listener);
    return () => appearance.listeners.delete(listener);
  };
  return {
    ...(await original()),
    useRenderedAppearance: () => useSyncExternalStore(subscribe, () => appearance.value),
  };
});

const assetPaths = vi.hoisted(() => new Set<string>());
vi.mock(import("../assets/assetUrls"), async (original) => {
  const actual = await original();
  return {
    ...actual,
    useAssetUrlState: (...args: Parameters<typeof actual.useAssetUrlState>) => {
      const resource = args[1];
      if (resource && "path" in resource && resource.path) assetPaths.add(resource.path);
      return actual.useAssetUrlState(...args);
    },
  };
});

const settingsOverrides = vi.hoisted(() => ({ mathRenderingEnabled: false }));
vi.mock(import("../hooks/useSettings"), async (original) => {
  const actual = await original();
  type Settings = ReturnType<typeof actual.getClientSettings>;
  function useClientSettings<T = Settings>(select?: (settings: Settings) => T): T {
    const settings = { ...actual.getClientSettings(), ...settingsOverrides };
    return select ? select(settings) : (settings as T);
  }
  return { ...actual, useClientSettings };
});

import ChatMarkdown from "./ChatMarkdown";
import { ChunkedMarkdown } from "./files/ChunkedMarkdown";
import { splitMarkdown } from "@supaterm/shared/markdownFileChunks";
import {
  chatMarkdownClipboardPayload,
  serializeRenderedMarkdownFragment,
  serializeTableElementForChat,
  serializeTableElementToCsv,
  serializeTableElementToHtml,
} from "@supaterm/shared/markdownClipboard";

const renderDiagram = vi.mocked(renderMermaidDiagram);
const diagramResult = (label: string) => ({
  svg: `<svg xmlns="http://www.w3.org/2000/svg" role="img" aria-label="${label}"><text>${label}</text></svg>`,
  width: 100,
  height: 100,
  type: "flowchart" as const,
});

function setup() {
  appearance.value = "light";
  parsedSources.length = 0;
  resolvedFaviconUrls.clear();
  settingsOverrides.mathRenderingEnabled = false;
  nativeFileDrag.enabled = false;
  renderDiagram.mockReset().mockResolvedValue(diagramResult("Diagram"));
  vi.mocked(peekMermaidDiagram).mockReset();
  threadWorktrees.clear();
  assetPaths.clear();
  contextMenuChoice.value = null;
  workspaceSearch.mockReset().mockResolvedValue(AsyncResult.success({ entries: [] }));
  filesystemMetadata.mockReset().mockResolvedValue(AsyncResult.success({ entries: [null] }));
}

function renderText(text: string, props: Partial<Parameters<typeof ChatMarkdown>[0]> = {}) {
  return render(<ChatMarkdown cwd="/tmp/project" text={text} {...props} />);
}

function buttonsLabelled(container: HTMLElement, label: string | RegExp) {
  return [...container.querySelectorAll<HTMLButtonElement>("button")].filter((button) => {
    const ariaLabel = button.getAttribute("aria-label") ?? "";
    return typeof label === "string" ? ariaLabel === label : label.test(ariaLabel);
  });
}

const SOURCE_NUMBER_PLUGINS = [remarkEnableOrderedListNumbers];

it("uses prose before inline math for direction and counts display math in a quote", async () => {
  setup();
  settingsOverrides.mathRenderingEnabled = true;
  await using screen = await renderText(
    [
      "- المتغيرات: $a$، $b$، $c$",
      "- القيم: $x$، $y$، $z$",
      "",
      "> الصيغة:",
      ">",
      "> $$\\text{total cost} = \\text{base price}$$",
    ].join("\n"),
  );
  expect(screen.container.querySelector("ul")?.dir).toBe("rtl");
  expect(screen.container.querySelector("blockquote")?.dir).toBe("ltr");
});

it("treats a thread link on the app's own origin as a thread, not a web page", async () => {
  setup();
  const origin = window.location.origin;
  const otherPort = new URL(origin);
  otherPort.port = String(Number(otherPort.port || 80) + 1);
  await using screen = await render(
    <ChatMarkdown
      cwd={undefined}
      text={[
        `- [Short](${origin}/0b9f6c1e-3d52-4c7a-9e18-5f2a7d40c6b3/thread-1)`,
        `- [Elsewhere](${otherPort.origin}/env-1/thread-1)`,
      ].join("\n")}
    />,
  );
  await expect.element(screen.getByText("Elsewhere")).toBeVisible();
  const webLinks = [...screen.container.querySelectorAll("a[target=_blank]")].map(
    (anchor) => anchor.textContent,
  );
  expect(webLinks).toEqual(["Elsewhere"]);
});

it("keeps a same-origin file link a web link when its first segment names no environment", async () => {
  setup();
  const origin = window.location.origin;
  await using screen = await render(
    <ChatMarkdown
      cwd={undefined}
      environmentId={EnvironmentId.make("env-1")}
      text={[
        `- [Download APK](${origin}/build-shelf/Reader-a1b2.apk)`,
        `- [Manual](${origin}/build-shelf/manual)`,
        "- [Elsewhere](https://files.example.test/build-shelf/manual)",
      ].join("\n")}
    />,
  );
  await expect.element(screen.getByText("Elsewhere")).toBeVisible();
  const webLinks = [...screen.container.querySelectorAll("a[target=_blank]")].map((anchor) =>
    anchor.getAttribute("href"),
  );
  expect(webLinks).toEqual([
    `${origin}/build-shelf/Reader-a1b2.apk`,
    `${origin}/build-shelf/manual`,
    "https://files.example.test/build-shelf/manual",
  ]);
});

it("reuses the parse of a remounted message that has stable extra plugins", async () => {
  setup();
  const parsed = vi.fn();
  const countingPlugins = [() => () => void parsed()];
  const message = (
    <ChatMarkdown cwd="/tmp/project" text="Cached text" extraRemarkPlugins={countingPlugins} />
  );
  {
    await using first = await render(
      <ChatMarkdown
        cwd="/tmp/project"
        text="Cached text"
        extraRemarkPlugins={countingPlugins}
        isStreaming
      />,
    );
    await first.rerender(message);
  }
  await using screen = await render(message);
  await expect.element(screen.getByText("Cached text")).toBeVisible();
  expect(parsed).toHaveBeenCalledTimes(1);
  const changed = vi.fn();
  await screen.rerender(
    <ChatMarkdown
      cwd="/tmp/project"
      text="Cached text"
      extraRemarkPlugins={[() => () => void changed()]}
    />,
  );
  expect(changed).toHaveBeenCalledTimes(1);
});

describe("Markdown fence previews", () => {
  it.each(["markdown"])(
    "switches a %s fence between source and rendered Markdown",
    async (language) => {
      setup();
      const source = "# Release notes\n\nThis is **ready**.";
      const text = [`\`\`\`${language}`, source, "```"].join("\n");
      const message = (isStreaming: boolean) => (
        <ChatMarkdown
          cwd="/tmp/project"
          text={text}
          isStreaming={isStreaming}
          previewMarkdownFences
        />
      );

      await using screen = await render(message(true));
      const showPreview = screen.getByRole("button", { name: "Show rendered markdown" });
      const heading = screen.getByRole("heading", { name: "Release notes" });
      await expect.element(showPreview).not.toBeInTheDocument();

      await screen.rerender(message(false));
      await expect.element(heading).not.toBeInTheDocument();
      await showPreview.click();
      await expect.element(heading).toBeVisible();
      expect(screen.container.querySelector("strong")?.textContent).toBe("ready");

      using write = vi.spyOn(navigator.clipboard, "writeText").mockResolvedValue(undefined);
      await screen.getByRole("button", { name: "Copy code" }).click();
      expect(write).toHaveBeenCalledWith(source);

      await screen.getByRole("button", { name: "Show markdown source" }).click();
      await expect.element(heading).not.toBeInTheDocument();
      await expect.element(showPreview).toBeVisible();
    },
  );
});

describe("ChatMarkdown code block language", () => {
  it("labels a gitignore fence as gitignore while it highlights as ini", async () => {
    setup();
    await getSyntaxHighlighterPromise("ini");
    await using screen = await render(
      <ChatMarkdown cwd="/tmp/project" text={"```gitignore\n# deps\nnode_modules/\n```"} />,
    );

    await expect.element(screen.getByText("gitignore", { exact: true })).toBeVisible();
    expect(screen.container.querySelector("[aria-label='Language: ini']")).toBeNull();
    expect(screen.container.querySelector("[data-language]")?.getAttribute("data-language")).toBe(
      "gitignore",
    );
    // Plain-text fallback paints every token one colour; ini colours the comment apart.
    await expect
      .poll(
        () =>
          new Set(
            Array.from(
              screen.container.querySelectorAll<HTMLElement>(".chat-markdown-shiki span[style]"),
              (span) => span.style.color,
            ).filter(Boolean),
          ).size,
      )
      .toBeGreaterThan(1);
  });

  it("shows the first block of a language without hiding its text once the highlighter is loaded", async () => {
    setup();
    await getSyntaxHighlighterPromise("text");
    const container = document.createElement("div");
    let hidTheCode = false;
    const observer = new MutationObserver(() => {
      hidTheCode ||= container.querySelector("pre.invisible") !== null;
    });
    observer.observe(container, { childList: true, subtree: true });
    onTestFinished(() => observer.disconnect());

    await using screen = await render(
      <ChatMarkdown cwd="/tmp/project" text={"```elixir\nIO.puts(1)\n```"} />,
      { container },
    );

    await vi.waitFor(() =>
      expect(screen.container.querySelector(".chat-markdown-shiki")?.textContent).toContain(
        "IO.puts(1)",
      ),
    );
    expect(hidTheCode).toBe(false);
  });
});

describe("ChatMarkdown raw HTML code block", () => {
  it("keeps the lines of a raw HTML code block split by <br>", async () => {
    setup();
    await using screen = await render(
      <ChatMarkdown cwd="/tmp/project" text={"<pre><code>npm install<br>npm test</code></pre>"} />,
    );

    await vi.waitFor(() =>
      expect(screen.container.querySelector(".chat-markdown-shiki")?.textContent).toBe(
        "npm install\nnpm test",
      ),
    );
    using write = vi.spyOn(navigator.clipboard, "writeText").mockResolvedValue(undefined);
    await screen.getByRole("button", { name: "Copy code" }).click();
    expect(write).toHaveBeenCalledWith("npm install\nnpm test");
  });
});

it("loads a host image through the page's own route when there is no environment", async () => {
  setup();
  const pixel =
    "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=";
  const hostImageUrl = vi.fn((_path: string) => pixel);
  await using screen = await render(
    <HostImageUrlContext value={hostImageUrl}>
      <ChatMarkdown cwd={undefined} text="![Shot](</work/my shot.png>)" />
    </HostImageUrlContext>,
  );
  await expect.element(screen.getByAltText("Shot")).toHaveAttribute("src", pixel);
  expect(new Set(hostImageUrl.mock.calls.map(([path]) => path))).toEqual(
    new Set(["/work/my shot.png"]),
  );
});

describe("ChatMarkdown favicon privacy", () => {
  it("suppresses private link images while preserving public links across updates", async () => {
    setup();
    const markdown = (url: string) => <ChatMarkdown cwd="/tmp/project" text={`[Link](${url})`} />;
    await using screen = await render(markdown("https://example.com"));
    const { container, rerender } = screen;
    const expectedExampleFaviconUrl =
      "https://t2.gstatic.com/faviconV2?client=SOCIAL&type=FAVICON&fallback_opts=TYPE,SIZE,URL&nfrp=2&url=http%3A%2F%2Fexample.com&size=32";
    expect([...resolvedFaviconUrls]).toEqual([expectedExampleFaviconUrl]);
    expect(container.querySelectorAll("img")).toHaveLength(1);
    for (const url of ["http://192.168.1.10:8080", "http://localhost:3000", "http://home.arpa"]) {
      await rerender(markdown(url));
      expect(container.querySelectorAll("img")).toHaveLength(0);
    }
    expect([...resolvedFaviconUrls]).toEqual([expectedExampleFaviconUrl]);
    await rerender(markdown("https://example.com"));
    expect(container.querySelectorAll("img")).toHaveLength(1);
    await rerender(markdown("https://github.com/supabitapp/supaterm/pull/1"));
    expect(container.querySelectorAll("img")).toHaveLength(0);
    expect(container.querySelector("a svg")).not.toBeNull();
  });
});

describe("ChatMarkdown streaming", () => {
  it("runs only a complete single-line shell block after a click", async () => {
    setup();
    const onRunShellCommand = vi.fn();
    const message = (text: string, isStreaming = false) => (
      <ChatMarkdown
        cwd="/tmp/project"
        text={text}
        isStreaming={isStreaming}
        onRunShellCommand={onRunShellCommand}
      />
    );
    await using screen = await render(message("```bash\necho hello\n```", true));
    const { container, rerender } = screen;
    const runButtons = () => buttonsLabelled(container, "Run in terminal");
    expect(runButtons()).toHaveLength(0);

    await rerender(message("```bash\necho hello\n```"));
    await act(async () => runButtons()[0]!.click());
    expect(onRunShellCommand).toHaveBeenCalledExactlyOnceWith("echo hello");

    for (const text of [
      "~~~bash\necho tilde\n~~~",
      "> ```bash\n> echo quote\n> ```",
      "````bash\necho four\n````",
      "- Command\n\n  ```bash\n  echo list\n  ```",
      "```bash\r\necho crlf\r\n```\r",
      "```bash\necho trailing blank\n\n```",
    ]) {
      await rerender(message(text));
      expect(runButtons()).toHaveLength(1);
    }

    for (const text of [
      "```typescript\necho hello\n```",
      "```bash\n\n```",
      "```bash\necho hello\\\n```",
      "```bash\necho safe \u202e#\n```",
      "```bash\necho incomplete",
      "~~~bash\necho incomplete",
      "````bash\necho incomplete\n```",
      '<pre><code class="language-bash">echo html</code></pre>',
    ]) {
      await rerender(message(text));
      expect(buttonsLabelled(container, /^Run /)).toHaveLength(0);
    }
  });

  describe("multi-line shell scripts", () => {
    const onRunShellCommand = vi.fn();
    const script = (code: string) => (
      <ChatMarkdown
        cwd="/tmp/project"
        text={`\`\`\`bash\n${code}\n\`\`\``}
        onRunShellCommand={onRunShellCommand}
      />
    );
    const dialog = () => document.querySelector('[role="alertdialog"]');
    const dialogButton = (label: string) =>
      [...(dialog()?.querySelectorAll("button") ?? [])].find(
        (button) => button.textContent === label,
      );

    async function openDialog(code: string) {
      setup();
      onRunShellCommand.mockReset();
      const screen = await render(script(code));
      const [runButton] = buttonsLabelled(screen.container, /^Run \d+ lines in terminal$/);
      await act(async () => runButton!.click());
      return screen;
    }

    it("runs the script only after the dialog confirms it", async () => {
      const code = "vp i\ncat > .env <<'EOF'\nA=1\nEOF";
      await using _screen = await openDialog(code);
      await vi.waitFor(() => expect(dialog()?.textContent).toContain("Run 4 lines in terminal?"));
      expect(onRunShellCommand).not.toHaveBeenCalled();

      await act(async () => dialogButton("Run")!.click());
      expect(onRunShellCommand).toHaveBeenCalledExactlyOnceWith(code);
    });

    it("does not run the script when the dialog is cancelled", async () => {
      await using _screen = await openDialog("echo one\necho two");
      await vi.waitFor(() => expect(dialogButton("Cancel")).toBeDefined());
      await act(async () => dialogButton("Cancel")!.click());
      await vi.waitFor(() => expect(dialog()).toBeNull());
      expect(onRunShellCommand).not.toHaveBeenCalled();
    });

    it("drops the confirmation when the script changes while it is open", async () => {
      await using screen = await openDialog("echo one\necho two");
      await vi.waitFor(() => expect(dialog()).not.toBeNull());
      await screen.rerender(script("echo one\necho three"));
      await vi.waitFor(() => expect(dialog()).toBeNull());
      await screen.rerender(script("echo one\necho two"));
      expect(dialog()).toBeNull();
      expect(onRunShellCommand).not.toHaveBeenCalled();
    });

    it.each([
      "echo one\necho two\\",
      "$ echo one\noutput",
      "echo one\necho \u202etwo",
      "echo\tone",
    ])("does not offer to run %j", async (code) => {
      setup();
      await using screen = await render(script(code));
      expect(buttonsLabelled(screen.container, /^Run /)).toHaveLength(0);
    });
  });

  function spyOnStreamChunks(highlighter: Awaited<ReturnType<typeof getSyntaxHighlighterPromise>>) {
    const create = highlighter.createStreamTokenizer.bind(highlighter);
    const chunks = vi.fn<(chunk: string) => void>();
    const factory = vi.spyOn(highlighter, "createStreamTokenizer").mockImplementation((options) => {
      const stream = create(options);
      const enqueue = stream.enqueue.bind(stream);
      vi.spyOn(stream, "enqueue").mockImplementation((chunk) => {
        chunks(chunk);
        return enqueue(chunk);
      });
      return stream;
    });
    return Object.assign(factory, { chunks });
  }

  it("does not retokenize completed lines when streaming finishes", async () => {
    setup();
    const highlighter = await getSyntaxHighlighterPromise("typescript");
    using highlight = spyOnStreamChunks(highlighter);
    const text = "```typescript\nconst completed = 1;\nconst current = 2;";
    await using screen = await render(<ChatMarkdown cwd="/tmp/project" text={text} isStreaming />);
    const { rerender } = screen;
    await vi.waitFor(() => expect(highlight.chunks).toHaveBeenCalled());
    highlight.chunks.mockClear();
    await rerender(<ChatMarkdown cwd="/tmp/project" text={text + "\n```"} />);
    expect(highlight.chunks.mock.calls.every(([code]) => !code.includes("const completed"))).toBe(
      true,
    );
  });

  it("does not retokenize completed lines while the last line streams", async () => {
    const highlighter = await getSyntaxHighlighterPromise("typescript");
    using highlight = spyOnStreamChunks(highlighter);
    const message = (code: string) => (
      <ChatMarkdown
        cwd="/tmp/project"
        text={`\`\`\`typescript\nconst completed = 1;\n${code}`}
        isStreaming
      />
    );
    setup();
    await using screen = await render(message("const cur"));
    const { rerender } = screen;
    await vi.waitFor(() => expect(highlight.chunks).toHaveBeenCalled());
    highlight.chunks.mockClear();
    for (const code of ["const curr", "const current = 2;", "const current = 2;\nconst next"]) {
      await rerender(message(code));
    }
    expect(highlight.chunks).toHaveBeenCalled();
    expect(highlight.chunks.mock.calls.every(([code]) => !code.includes("const completed"))).toBe(
      true,
    );
  });

  it("recovers without duplicating code after a tokenizer fails during an append", async () => {
    setup();
    const highlighter = await getSyntaxHighlighterPromise("typescript");
    const create = highlighter.createStreamTokenizer.bind(highlighter);
    let fail = true;
    using _factory = vi
      .spyOn(highlighter, "createStreamTokenizer")
      .mockImplementation((options) => {
        const tokenizer = create(options);
        const enqueue = tokenizer.enqueue.bind(tokenizer);
        tokenizer.enqueue = (chunk) => {
          const result = enqueue(chunk);
          if (fail) {
            fail = false;
            throw new Error("Tokenization failed after consuming the chunk");
          }
          return result;
        };
        return tokenizer;
      });
    using _warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const message = (code: string) => (
      <ChatMarkdown cwd="/tmp/project" text={`\`\`\`typescript\n${code}`} isStreaming />
    );
    await using screen = await render(message("const first = 1;"));
    await vi.waitFor(() => expect(fail).toBe(false));
    const code = "const first = 1;\nconst second = 2;";
    await screen.rerender(message(code));
    await vi.waitFor(() => {
      expect(screen.container.querySelector(".chat-markdown-shiki code")?.textContent).toBe(
        `${code}\n`,
      );
    });
  });

  it("recovers highlighting after a failed fence changes without resetting its controls", async () => {
    setup();
    const highlighter = await getSyntaxHighlighterPromise("text");
    const createStreamTokenizer = highlighter.createStreamTokenizer.bind(highlighter);
    const codeToTokens = highlighter.codeToTokens.bind(highlighter);
    let fail = true;
    using _createStreamTokenizer = vi
      .spyOn(highlighter, "createStreamTokenizer")
      .mockImplementation((...args) => {
        if (fail) throw new Error("Temporary highlighter failure");
        return createStreamTokenizer(...args);
      });
    using _codeToTokens = vi.spyOn(highlighter, "codeToTokens").mockImplementation((...args) => {
      if (fail) throw new Error("Temporary highlighter failure");
      return codeToTokens(...args);
    });
    using _consoleError = vi.spyOn(console, "error").mockImplementation(() => {});
    using _consoleWarn = vi.spyOn(console, "warn").mockImplementation(() => {});

    await using screen = await render(
      <ChatMarkdown cwd="/tmp/project" text={"```text\ninitial\n```"} isStreaming />,
    );
    const { container, rerender } = screen;
    const codeBlock = container.querySelector<HTMLElement>('[data-language="text"]')!;
    const initialWrap = codeBlock.dataset.wrap === "true";
    await act(async () =>
      buttonsLabelled(container, initialWrap ? "Disable line wrap" : "Wrap lines")[0]!.click(),
    );
    expect(container.querySelectorAll(".chat-markdown-shiki")).toHaveLength(0);

    fail = false;
    await rerender(
      <ChatMarkdown cwd="/tmp/project" text={"```text\nrecovered\n```"} isStreaming />,
    );
    await vi.waitFor(() =>
      expect(container.querySelectorAll(".chat-markdown-shiki")).toHaveLength(1),
    );
    expect(container.querySelector('[data-language="text"]')).toBe(codeBlock);
    expect(codeBlock.dataset.wrap).toBe(String(!initialWrap));
  });

  it("preserves code controls and details without highlighting an unchanged fence again", async () => {
    setup();
    const highlighter = await getSyntaxHighlighterPromise("ts");
    using highlight = vi.spyOn(highlighter, "codeToTokens");
    using writeText = vi
      .spyOn(navigator.clipboard, "writeText")
      .mockImplementation(async () => undefined);
    const text = [
      "```ts",
      "First code block",
      "```",
      "",
      "<details><summary>More</summary>",
      "",
      "Details content",
      "",
      "</details>",
      "",
      "Streaming reply",
    ].join("\n");

    await using screen = await render(<ChatMarkdown cwd="/tmp/project" text={text} isStreaming />);
    const { container, rerender } = screen;
    const codeBlock = container.querySelector<HTMLElement>('[data-language="ts"]')!;
    const initialWrap = codeBlock.dataset.wrap === "true";
    await act(async () => {
      buttonsLabelled(container, initialWrap ? "Disable line wrap" : "Wrap lines")[0]!.click();
      buttonsLabelled(container, "Copy code")[0]!.click();
    });
    await act(async () =>
      container.querySelector<HTMLButtonElement>("[data-markdown-details-summary]")!.click(),
    );
    const details = container.querySelector<HTMLElement>("[data-markdown-details]")!;
    expect(details.dataset.markdownDetailsOpen).toBe("true");
    expect(container.textContent).toContain("Details content");
    expect(writeText).toHaveBeenCalledWith("First code block");
    await vi.waitFor(() => expect(highlight).toHaveBeenCalledTimes(1));

    for (let index = 0; index < 10; index += 1) {
      await rerender(<ChatMarkdown cwd="/tmp/project" text={`${text} ${index}`} isStreaming />);
    }

    expect(highlight).toHaveBeenCalledTimes(1);
    expect(container.querySelector('[data-language="ts"]')).toBe(codeBlock);
    expect(codeBlock.dataset.wrap).toBe(String(!initialWrap));
    expect(container.querySelector("[data-markdown-details]")).toBe(details);
    expect(details.dataset.markdownDetailsOpen).toBe("true");
    await rerender(
      <ChatMarkdown
        cwd="/tmp/project"
        text={text.replace("First code block", "Updated code block")}
        isStreaming
      />,
    );
    const copy = [
      ...buttonsLabelled(container, "Copied"),
      ...buttonsLabelled(container, "Copy code"),
    ][0]!;
    await act(async () => copy.click());
    expect(writeText).toHaveBeenLastCalledWith("Updated code block");
    expect(highlight).toHaveBeenCalledTimes(2);
  });

  it("edits the current task text and marker after reusing a renderer", async () => {
    setup();
    let editedText: string | undefined;
    let rerender: (next: ReactElement) => Promise<void> = async () => {};
    const message = (text: string): ReactElement => (
      <ChatMarkdown
        cwd="/tmp/project"
        text={text}
        onTaskListChange={({ markerOffset, checked }) => {
          editedText = setMarkdownTaskChecked(text, markerOffset, checked);
          void rerender(message(editedText));
        }}
      />
    );
    await using rendered = await render(message("- [ ] First\n- [ ] Second"));
    rerender = rendered.rerender;
    const { container } = rendered;
    const checkboxes = () => container.querySelectorAll<HTMLInputElement>('input[type="checkbox"]');
    const original = checkboxes()[1]!;
    await rerender(message("- [ ] A longer first task\n- [ ] Second"));
    expect(checkboxes()[1]).toBe(original);

    await act(async () => original.click());
    expect(editedText).toBe("- [ ] A longer first task\n- [x] Second");
    await vi.waitFor(() => expect(checkboxes()[1]!.checked).toBe(true));
    await rerender(message("- [ ] A longer first task\n- [ ] Second"));
    expect(checkboxes()[1]).toBe(original);
    expect(checkboxes()[1]!.checked).toBe(false);
  });

  it("toggles a task from its own checkbox, not from a raw HTML one in the same item", async () => {
    setup();
    const onTaskListChange = vi.fn();
    await using rendered = await render(
      <ChatMarkdown
        cwd="/tmp/project"
        text="- [ ] task <input type=checkbox> QA"
        onTaskListChange={onTaskListChange}
      />,
    );
    const [task, html] =
      rendered.container.querySelectorAll<HTMLInputElement>('input[type="checkbox"]');
    await act(async () => html!.click());
    expect(onTaskListChange).not.toHaveBeenCalled();
    await act(async () => task!.click());
    expect(onTaskListChange).toHaveBeenCalledWith({ markerOffset: 2, checked: true });
  });

  it.each([
    { fadeInitialBlocks: true, fadesAtMount: true },
    { fadeInitialBlocks: false, fadesAtMount: false },
  ])(
    "arms the block fade at mount only when initial blocks fade: $fadeInitialBlocks",
    async ({ fadeInitialBlocks, fadesAtMount }) => {
      const message = (text: string) => (
        <ChatMarkdown
          cwd="/tmp/project"
          text={text}
          isStreaming
          fadeInitialBlocks={fadeInitialBlocks}
        />
      );
      await using screen = await render(message("First thought"));
      const { container, rerender } = screen;
      const streaming = () =>
        container.querySelector<HTMLElement>('div[class^="chat-markdown"]')!.dataset.streaming;
      expect(streaming()).toBe(fadesAtMount ? "" : undefined);

      await rerender(message("First thought\n\nSecond thought"));
      expect(streaming()).toBe("");
    },
  );
});

describe("ChatMarkdown diagrams", () => {
  it.each([
    { text: "```mermaid\ngraph TD\n A-->B\n```", streaming: false, expected: "diagram" },
    { text: "~~~MERMAID\ngraph TD\n A-->B\n~~~", streaming: false, expected: "diagram" },
    {
      text: "```mermaid\ngraph TD\n A-->B\n```\n\nFollowing text",
      streaming: true,
      expected: "diagram",
    },
    {
      text: "> ```mermaid\n> graph TD\n>  A-->B\n> ```",
      streaming: false,
      expected: "diagram",
    },
    {
      text: "```mermaid\ngraph TD\n A-->B",
      streaming: true,
      expected: "graph TD\n A-->B\n",
    },
  ])(
    "renders completed fences while retaining unfinished source: $text",
    async ({ text, streaming, expected }) => {
      using _geometry = stubDiagramGeometry();
      vi.mocked(renderMermaidDiagram).mockReset().mockResolvedValue({
        svg: '<svg xmlns="http://www.w3.org/2000/svg"><text>diagram</text></svg>',
        width: 100,
        height: 100,
        type: "flowchart",
      });
      await using screen = await renderText(text, { cwd: undefined, isStreaming: streaming });
      const { container } = screen;
      await vi.waitFor(() =>
        expect(
          (container.querySelector("code") ?? container.querySelector("svg text"))?.textContent,
        ).toBe(expected),
      );
      expect(renderMermaidDiagram).toHaveBeenCalledTimes(expected === "diagram" ? 1 : 0);
    },
  );
});

describe("ChatMarkdown workspace file opens", () => {
  const threadRef = {
    environmentId: EnvironmentId.make("workspace"),
    threadId: ThreadId.make("thread"),
  };

  it("opens a path from markdown rendered in another checkout under that checkout", async () => {
    setup();
    const scratchThread = { ...threadRef, threadId: ThreadId.make("scratch-thread") };
    threadWorktrees.set(scratchThread.threadId, "/scratch/thread");
    filesystemMetadata.mockResolvedValue(AsyncResult.success({ entries: [{ kind: "file" }] }));
    using openFile = vi.spyOn(useRightPanelStore.getState(), "openFile");
    await using screen = await renderText("[State](packages/state/filesystem.ts)", {
      cwd: "/repo-a",
      threadRef: scratchThread,
    });
    expect([...screen.container.querySelectorAll("a")].map((a) => a.textContent)).toEqual([
      "State",
    ]);
    await act(async () => screen.container.querySelector("a")!.click());

    await vi.waitFor(() =>
      expect(openFile).toHaveBeenCalledExactlyOnceWith(
        scratchThread,
        "/repo-a/packages/state/filesystem.ts",
        undefined,
      ),
    );
  });

  it("opens media from markdown rendered in another checkout under that checkout", async () => {
    setup();
    const scratchThread = { ...threadRef, threadId: ThreadId.make("scratch-thread") };
    threadWorktrees.set(scratchThread.threadId, "/scratch/thread");
    using openFile = vi.spyOn(useRightPanelStore.getState(), "openFile");
    await using screen = await renderText("![shot](shot.png)", {
      cwd: "/repo-a",
      threadRef: scratchThread,
    });

    contextMenuChoice.value = "open-file";
    await act(async () =>
      screen.container
        .querySelector('[data-markdown-copy="![shot](shot.png)"]')!
        .dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true })),
    );

    await vi.waitFor(() =>
      expect(openFile).toHaveBeenCalledExactlyOnceWith(scratchThread, "/repo-a/shot.png"),
    );
  });

  // regression: a reply cites a file its delegate wrote with a leading `./`
  it("opens a ./ path from the agent's folders without searching for it", async () => {
    setup();
    filesystemMetadata.mockImplementation(async ({ input }: { input: { paths: string[] } }) =>
      AsyncResult.success({
        entries: input.paths.map((path) => (path.startsWith("/child/") ? { kind: "file" } : null)),
      }),
    );
    using openFile = vi.spyOn(useRightPanelStore.getState(), "openFile");
    await using screen = await renderText("`./src/newFile.ts:12` and `././src/newFile.ts`", {
      cwd: "/repo",
      threadRef,
      agentDirectories: () => ({ worked: [() => ["/child"]] }),
    });
    const opened = [];
    for (const link of screen.container.querySelectorAll("a")) {
      await act(async () => link.click());
      await vi.waitFor(() => expect(openFile).toHaveBeenCalledTimes(opened.length + 1));
      opened.push(openFile.mock.lastCall?.slice(1));
    }

    expect(opened).toEqual([
      ["/child/src/newFile.ts", 12],
      ["/child/src/newFile.ts", undefined],
    ]);
    expect(workspaceSearch).not.toHaveBeenCalled();
  });
  // regression: #63956 a Windows host finds a file under any case, in a folder `git -C` named too
  it("opens the workspace's file under another case before one where git -C ran", async () => {
    setup();
    filesystemMetadata.mockImplementation(async ({ input }: { input: { paths: string[] } }) =>
      AsyncResult.success({
        entries: input.paths.map((path) =>
          path.startsWith("C:\\other") ? { kind: "file" } : null,
        ),
      }),
    );
    workspaceSearch.mockResolvedValue(
      AsyncResult.success({ entries: [{ path: "packages/app/SRC/utils.ts", kind: "file" }] }),
    );
    using openFile = vi.spyOn(useRightPanelStore.getState(), "openFile");
    await using screen = await renderText("`src/utils.ts`", {
      cwd: "C:\\chat",
      threadRef,
      agentDirectories: () => ({ worked: [], git: () => ["C:\\other"] }),
    });
    await act(async () => screen.container.querySelector("a")!.click());

    await vi.waitFor(() => expect(openFile).toHaveBeenCalledOnce());
    expect(openFile.mock.lastCall?.slice(1)).toEqual(["packages/app/SRC/utils.ts", undefined]);
  });
});

describe("ChatMarkdown media previews", () => {
  it("previews a media link from the agent's working directory it names", async () => {
    setup();
    const threadRef = { environmentId: EnvironmentId.make("media"), threadId: ThreadId.make("t") };
    filesystemMetadata.mockImplementation(async ({ input }: { input: { paths: string[] } }) =>
      AsyncResult.success({
        entries: input.paths.map((path) => (path === "/agent/shot.png" ? { kind: "file" } : null)),
      }),
    );
    await using screen = await renderText("[Shot](shot.png)", {
      cwd: "/repo",
      threadRef,
      agentDirectories: () => ({ worked: [() => ["/agent"]] }),
    });
    contextMenuChoice.value = "preview-media";
    await act(async () =>
      screen.container
        .querySelector("a")!
        .dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true })),
    );

    await vi.waitFor(() =>
      expect(workspaceSearch).toHaveBeenCalledWith({
        environmentId: threadRef.environmentId,
        input: { resource: expect.objectContaining({ path: "/agent/shot.png" }) },
      }),
    );
  });

  it("names a linked audio file by its decoded filename and plays the escaped URL", async () => {
    setup();
    // These URLs don't serve audio; a load error would swap each player for its failed chip.
    const stopLoadError = (event: Event) => event.stopPropagation();
    document.addEventListener("error", stopLoadError, true);
    onTestFinished(() => document.removeEventListener("error", stopLoadError, true));
    await using screen = await renderText(
      "![](https://example.com/My%20Song.mp3?v=1)\n\n![](https://example.com/bad%E0%A4%A.mp3)",
    );

    await vi.waitFor(() => {
      const audio = [...screen.container.querySelectorAll("audio")];
      expect(audio.map((element) => element.getAttribute("aria-label"))).toEqual([
        "My Song.mp3",
        "bad%E0%A4%25A.mp3",
      ]);
      expect(audio[0]!.getAttribute("src")).toBe("https://example.com/My%20Song.mp3?v=1");
    });
  });
});

describe("ChatMarkdown skill mentions", () => {
  it("renders a skill mention in a table cell as a chip, as in a paragraph", async () => {
    setup();
    await using screen = await renderText(
      "Use $review here.\n\n| Skill | Score |\n| --- | --- |\n| $review | 9.5/10 |",
      {
        skills: [
          {
            name: "review",
            displayName: "Review",
            description: "Reviews the current branch.",
            path: "/skills/review/SKILL.md",
          },
        ],
      },
    );

    const paragraph = screen.container.querySelector("p")!;
    const cell = screen.container.querySelector("td")!;
    expect(buttonsLabelled(paragraph, "Skill Review. Show details")).toHaveLength(1);
    expect(buttonsLabelled(cell, "Skill Review. Show details")).toHaveLength(1);
    expect(cell.textContent).not.toContain("$review");
  });
});

describe("ChatMarkdown inline code selection", () => {
  it("selects the whole line on triple-click beside a favicon link or a file chip", async () => {
    setup();
    await using screen = await renderText(
      "Before [docs](https://example.com/docs) after words\n\nBefore [App.tsx](/tmp/project/src/App.tsx) after words",
    );
    const tripleClickWord = async (paragraph: HTMLElement, word: string) => {
      const text = [...paragraph.childNodes].find((node) => node.textContent?.includes(word))!;
      const range = document.createRange();
      range.setStart(text, text.textContent!.indexOf(word));
      range.setEnd(text, text.textContent!.indexOf(word) + word.length);
      const wordBox = range.getBoundingClientRect();
      const paragraphBox = paragraph.getBoundingClientRect();
      window.getSelection()?.removeAllRanges();
      await userEvent.tripleClick(paragraph, {
        position: {
          x: wordBox.left - paragraphBox.left + wordBox.width / 2,
          y: wordBox.top - paragraphBox.top + wordBox.height / 2,
        },
      });
      return window.getSelection()?.toString().trim();
    };

    const paragraphs = screen.container.querySelectorAll("p");
    expect(paragraphs).toHaveLength(2);
    const selections = [];
    const lines = [];
    for (const paragraph of paragraphs) {
      lines.push(paragraph.textContent?.trim(), paragraph.textContent?.trim());
      selections.push(
        await tripleClickWord(paragraph, "Before"),
        await tripleClickWord(paragraph, "after"),
      );
    }
    expect(selections).toEqual(lines);
  });

  it("selects the whole line on triple-click beside a desktop-draggable inline-code file chip", async () => {
    setup();
    // Desktop on macOS and Windows makes local file chips draggable for native file drags.
    nativeFileDrag.enabled = true;
    filesystemMetadata.mockResolvedValue(AsyncResult.success({ entries: [{ kind: "file" }] }));
    await using screen = await renderText(
      "The template (`config/app.yaml.example`) and two docs still say 5 fps.",
      {
        threadRef: {
          environmentId: EnvironmentId.make("workspace"),
          threadId: ThreadId.make("thread"),
        },
      },
    );
    await vi.waitFor(() =>
      expect(
        screen.container.querySelector("a.chat-markdown-file-link")?.getAttribute("draggable"),
      ).toBe("true"),
    );
    const paragraph = screen.container.querySelector("p")!;
    const text = [...paragraph.childNodes].find((node) =>
      node.textContent?.includes("and two docs"),
    )!;
    const range = document.createRange();
    range.setStart(text, text.textContent!.indexOf("and"));
    range.setEnd(text, text.textContent!.indexOf("and") + 3);
    const wordBox = range.getBoundingClientRect();
    const paragraphBox = paragraph.getBoundingClientRect();
    await userEvent.tripleClick(paragraph, {
      position: {
        x: wordBox.left - paragraphBox.left + wordBox.width / 2,
        y: wordBox.top - paragraphBox.top + wordBox.height / 2,
      },
    });
    expect(window.getSelection()?.toString().trim()).toBe(paragraph.textContent?.trim());
  });
});

describe("ChatMarkdown copy", () => {
  it("round-trips footnote references and rich definitions", async () => {
    setup();
    const source = [
      "# Title[^a]",
      "",
      "1. [More](https://example.com/)[^a]",
      "",
      "| Item |",
      "| --- |",
      "| Cell[^my-note] |",
      "",
      "[^a]: First paragraph.",
      "",
      "    Second paragraph.",
      "",
      "    - List item.",
      "",
      "    > Quote.",
      "",
      "    ```text",
      "    sample()",
      "    ```",
      "",
      "[^my-note]: Other note.",
    ].join("\n");
    await using screen = await renderText(source);
    const footnotes = screen.container.querySelector("section[data-footnotes]")!;
    await vi.waitFor(() =>
      expect(footnotes.querySelector("pre:not([aria-hidden])")?.textContent).toContain("sample()"),
    );
    const range = document.createRange();
    range.selectNodeContents(screen.container);
    const selection = window.getSelection()!;
    selection.removeAllRanges();
    selection.addRange(range);
    const copied = chatMarkdownClipboardPayload(selection)?.text;
    expect(copied).toBe(source);
    await using pasted = await renderText(copied!);
    await vi.waitFor(() =>
      expect(
        pasted.container.querySelector("section pre:not([aria-hidden])")?.textContent,
      ).toContain("sample()"),
    );
    expect(pasted.container.querySelector("section[data-footnotes]")?.textContent).toBe(
      footnotes.textContent,
    );
  });

  it.each([
    ["<ul><li>Parent<ul><li>Child</li></ul></li></ul>", "- Parent\n  - Child", "li li"],
    ["<ul><li>Intro<p>Details</p></li></ul>", "- Intro\n\n  Details", "li p"],
    [
      "<ul><li>Note<blockquote>Quoted</blockquote></li></ul>",
      "- Note\n  > Quoted",
      "li blockquote",
    ],
    ["<ul><li>Intro<h3>Title</h3></li></ul>", "- Intro\n  ### Title", "li h3"],
    ["<blockquote>Lead<ul><li>Item</li></ul></blockquote>", "> Lead\n>\n> - Item", "blockquote ul"],
    ["<blockquote>Lead<p>Details</p></blockquote>", "> Lead\n>\n> Details", "blockquote p"],
    ["<blockquote>Lead<h3>Title</h3></blockquote>", "> Lead\n>\n> ### Title", "blockquote h3"],
    [
      "<dl><dt>Term</dt><dd>Meaning</dd><dt>Other</dt><dd>Second</dd></dl>",
      "Term\n\nMeaning\n\nOther\n\nSecond",
      "dl dd",
    ],
    ["<ul><li>Intro<div>Block</div></li></ul>", "- Intro\n  Block", "li div"],
    ["<blockquote>Intro<div>Block</div></blockquote>", "> Intro\n>\n> Block", "blockquote div"],
    ["<div>Intro<section>Block</section></div>", "Intro\n\nBlock", "div section"],
    [
      "<ul><li>Sizes<table><tr><th>Name</th></tr><tr><td>a</td></tr></table></li></ul>",
      "- Sizes\n  | Name |\n  | --- |\n  | a |",
      "li table",
    ],
    [
      "<blockquote>Sizes<table><tr><th>Name</th></tr><tr><td>a</td></tr></table></blockquote>",
      "> Sizes\n>\n> | Name |\n> | --- |\n> | a |",
      "blockquote table",
    ],
    [
      '<ul><li>Run<pre><code class="language-ts">const x = 1;</code></pre></li></ul>',
      "- Run\n  const x = 1;",
      "li pre",
    ],
  ])(
    "copies compact raw HTML %s with each block on its own line",
    async (source, copy, selector) => {
      setup();
      await using screen = await renderText(source);
      expect(screen.container.querySelector(selector)).not.toBeNull();
      const range = document.createRange();
      range.selectNodeContents(screen.container);
      const selection = window.getSelection()!;
      selection.removeAllRanges();
      selection.addRange(range);
      expect(chatMarkdownClipboardPayload(selection)?.text).toBe(copy);
    },
  );

  it.each([
    "<table><tr><th>Word</th></tr><tr><td><dl><dt>Term</dt><dd>Meaning</dd></dl></td></tr></table>",
    "| Word |\n| --- |\n| Term<hr>Meaning |",
  ])("keeps blocks separate when copying cells from %s", async (source) => {
    setup();
    await using screen = await renderText(source);
    const table = screen.container.querySelector("table")!;
    expect(serializeTableElementToCsv(table)).toBe("Word\nTerm Meaning");
    expect(serializeTableElementToHtml(table)).toMatch(/<td style="[^"]*">Term<br>Meaning<\/td>/);
    expect(serializeTableElementForChat(table).text).toMatch(/\nTerm Meaning\n/);
  });

  it.each([
    [
      "> first quoted line\n>\n> second quoted line",
      "first",
      "second quoted line",
      "> first quoted line\n>\n> second quoted line",
    ],
    [
      "> - quoted item a\n> - quoted item b",
      "item a",
      "quoted item b",
      "> - item a\n> - quoted item b",
    ],
    [
      "> outer\n>\n> > inner one\n> >\n> > inner two",
      "inner one",
      "inner two",
      "> > inner one\n> >\n> > inner two",
    ],
    ["> first quoted line\n>\n> second quoted line", "quoted", "quoted", "quoted"],
    ["> [!NOTE]\n> - item a\n> - item b", "item a", "item b", "> [!NOTE]\n> - item a\n> - item b"],
    [
      "> [!NOTE]\n> first para\n>\n> second para",
      "first",
      "second para",
      "> [!NOTE]\n> first para\n>\n> second para",
    ],
    [
      "> [!TIP]\n> > inner one\n> >\n> > inner two",
      "inner one",
      "two",
      "> [!TIP]\n> > inner one\n> >\n> > inner two",
    ],
    ["> - outer\n>   - child a\n>   - child b", "child a", "child b", "> - child a\n> - child b"],
    [
      "> | k | v |\n> | - | - |\n> | r1a | r1b |\n> | r2a | r2b |",
      "r1a",
      "r2b",
      "> | r1a | r1b |\n> | --- | --- |\n> | r2a | r2b |",
    ],
    [
      "> [!NOTE]\n> | k | v |\n> | - | - |\n> | r1a | r1b |\n> | r2a | r2b |",
      "r1a",
      "r2b",
      "> [!NOTE]\n> | r1a | r1b |\n> | --- | --- |\n> | r2a | r2b |",
    ],
    [
      "> - item\n>\n>   | k | v |\n>   | - | - |\n>   | r1a | r1b |\n>   | r2a | r2b |",
      "r1a",
      "r2b",
      "> | r1a | r1b |\n> | --- | --- |\n> | r2a | r2b |",
    ],
    ["> | k | v |\n> | - | - |\n> | **bold** tail | x |", "bold", "tail", "**bold** tail"],
    [
      "> 1. outer\n>    1. child a\n>    2. child b\n>    3. child c",
      "child b",
      "child c",
      "> 2. child b\n> 3. child c",
    ],
    [
      "> - outer\n>   - child a\n>   - child b",
      "outer",
      "child b",
      "> outer\n> - child a\n> - child b",
    ],
  ])("keeps the quote when copying %j from %j to %j", async (source, from, to, copy) => {
    setup();
    await using screen = await renderText(source);
    const walker = document.createTreeWalker(screen.container, NodeFilter.SHOW_TEXT);
    const texts: Text[] = [];
    while (walker.nextNode()) texts.push(walker.currentNode as Text);
    const start = texts.find((text) => text.data.includes(from))!;
    const end = texts.find((text) => text.data.includes(to))!;
    const range = document.createRange();
    range.setStart(start, start.data.indexOf(from));
    range.setEnd(end, end.data.indexOf(to) + to.length);
    const selection = window.getSelection()!;
    selection.removeAllRanges();
    selection.addRange(range);
    const payload = chatMarkdownClipboardPayload(selection);
    expect(payload?.text).toBe(copy);
    const html = new DOMParser().parseFromString(payload?.html ?? "", "text/html");
    expect(html.querySelectorAll("li:not(ul > li, ol > li)")).toHaveLength(0);
  });

  it("copies matching footnote labels from separate rendered file chunks", async () => {
    setup();
    const text = `Claim[^1].\n\n${"Words. ".repeat(1300)}\n\nAgain[^note].\n\n[^1]: First.\n[^note]: Second.`;
    const split = splitMarkdown(text, undefined, { math: false, mathHtmlBlocks: true });
    expect(split.chunks.length).toBeGreaterThan(1);
    await using screen = await render(
      <div className="flex h-[600px] flex-col">
        <ChunkedMarkdown
          {...split}
          cwd="/tmp/project"
          relativePath="notes.md"
          threadRef={{ environmentId: EnvironmentId.make("test"), threadId: ThreadId.make("test") }}
          workspaceMutationId={null}
        />
      </div>,
    );
    const root = screen.container;
    const ref = 'a[data-footnote-ref][href="#user-content-fn-note"]';
    await vi.waitFor(() => expect(root.querySelector(ref)?.textContent).toBe("2"));
    const anchor = root.querySelector(ref)!;
    const note = root.querySelector('section[data-footnotes] li[id$="fn-note"]')!;
    expect(copiedMarkdown(anchor.closest("p")!.parentElement!)).toBe("Again[^note].");

    const range = document.createRange();
    const selection = window.getSelection()!;
    range.selectNodeContents(anchor.firstChild!);
    selection.removeAllRanges();
    selection.addRange(range);
    const clipboardData = new DataTransfer();
    anchor.dispatchEvent(new ClipboardEvent("copy", { bubbles: true, clipboardData }));
    expect(clipboardData.getData("text/plain")).toBe("[^note]");

    range.selectNode(note);
    selection.removeAllRanges();
    selection.addRange(range);
    const payload = chatMarkdownClipboardPayload(selection)!;
    expect(payload.text).toBe("[^note]: Second.");
    const pasted = new DOMParser().parseFromString(payload.html, "text/html").body;
    expect(pasted.textContent?.trim()).toBe("Second.");
  });

  it("copies part of inline code without prose escapes", async () => {
    setup();
    await using screen = await renderText("Read `items[0]*_x` and a*b*c.");
    const code = screen.container.querySelector("p code")!.firstChild!;
    const range = document.createRange();
    range.setStart(code, 0);
    range.setEnd(code, "items[0]*_".length);
    const selection = window.getSelection()!;
    selection.removeAllRanges();
    selection.addRange(range);
    expect(chatMarkdownClipboardPayload(selection)?.text).toBe("items[0]*_");
  });

  it("copies an image's literal character references as text", async () => {
    setup();
    await using screen = await renderText(
      'See ![Q&amp;amp;A](missing.png "Use &amp;copy; here") now.',
    );
    const paragraph = screen.container.querySelector("p")!;
    const range = document.createRange();
    range.selectNodeContents(paragraph);
    const selection = window.getSelection()!;
    selection.removeAllRanges();
    selection.addRange(range);
    const text = chatMarkdownClipboardPayload(selection)?.text;
    expect(text).toBe('See ![Q\\&amp;A](missing.png "Use \\&copy; here") now.');
    // Pasted back, the image reads as it did.
    await using pasted = await renderText(text!);
    expect(pasted.container.querySelector("p")!.textContent).toBe(paragraph.textContent);
  });

  function copiedMarkdown(container: HTMLElement): string | undefined {
    const paragraph = container.querySelector("p")!;
    const range = document.createRange();
    range.selectNodeContents(paragraph);
    const selection = window.getSelection()!;
    selection.removeAllRanges();
    selection.addRange(range);
    return chatMarkdownClipboardPayload(selection)?.text;
  }

  const imageSourceCases: ReadonlyArray<{
    readonly label: string;
    readonly markdown: string;
    readonly copy: string;
    readonly pastedCopy?: string;
    readonly remote?: true;
    readonly theme?: "dark";
  }> = [
    {
      label: "a literal character reference in a file name",
      markdown: "See ![Shot](Q&amp;amp;A.png) now.",
      copy: "![Shot](Q&amp;amp;A.png)",
    },
    {
      label: "an ordinary query ampersand in a URL",
      markdown: "See ![Shot](https://example.com/a.png?a=1&b=2) now.",
      copy: "![Shot](https://example.com/a.png?a=1&b=2)",
      remote: true,
    },
    {
      label: "a drive path with a space and parentheses",
      markdown: String.raw`See ![Shot](<C:\My (Shots)\a.png>) now.`,
      copy: "![Shot](<C:%5CMy%20(Shots)%5Ca.png>)",
    },
    {
      label: "a non-drive backslash in a theme image",
      theme: "dark",
      markdown: String.raw`See <picture><source media="(prefers-color-scheme: dark)" srcset="dir\.supaterm\shot.png"><img src="fallback.png" alt="Shot"></picture> now.`,
      copy: String.raw`![Shot](dir\\.supaterm\\shot.png)`,
      pastedCopy: "![Shot](dir%5C.supaterm%5Cshot.png)",
    },
  ];

  it.each(imageSourceCases)(
    "copies $label so the pasted image keeps its source",
    async ({ markdown, copy, pastedCopy = copy, remote, theme }) => {
      setup();
      if (theme !== undefined) appearance.value = theme;
      const threadRef = {
        environmentId: EnvironmentId.make("test"),
        threadId: ThreadId.make("test"),
      };
      const renderImageMessage = (text: string) => renderText(text, { threadRef });
      const copyAttribute = (container: HTMLElement) =>
        container.querySelector("[data-markdown-copy]")?.getAttribute("data-markdown-copy");

      await using screen = await renderImageMessage(markdown);
      expect(copyAttribute(screen.container)).toBe(copy);
      expect(copiedMarkdown(screen.container)).toBe(`See ${copy} now.`);
      const shown = [...assetPaths];
      expect(shown).toHaveLength(remote ? 0 : 1);
      assetPaths.clear();

      // Pasted back, the image still points at the same file.
      await using pasted = await renderImageMessage(`See ${copy} now.`);
      expect(copyAttribute(pasted.container)).toBe(pastedCopy);
      expect(copiedMarkdown(pasted.container)).toBe(`See ${pastedCopy} now.`);
      expect([...assetPaths]).toEqual(shown);
    },
  );

  it.each([
    "See ![a\\*b\\*c](missing.png) now.",
    "See ![the \\`config\\` file](missing.png) now.",
    "See ![x \\~\\~old\\~\\~ y](missing.png) now.",
    "See ![\\_draft\\_ shot](missing.png) now.",
    String.raw`See ![C:\Users\alice\shot_1.png](missing.png) now.`,
    "See ![\\<https://example.com\\> and \\<dev@example.com\\>](missing.png) now.",
    'See <img src="missing.png" alt="&amp;#10; one&#10;&#10;# two"> now.',
    'See <img src="missing.png" alt="Shot" title="one&#13;&#10;&#13;&#10;two"> now.',
    'See ![Shot](<> "my caption") now.',
    "See ![costs \\$a\\$ or \\$b\\$](missing.png) now.",
  ])("copies an image's literal Markdown as text: %s", async (source) => {
    setup();
    settingsOverrides.mathRenderingEnabled = true;
    await using screen = await renderText(source);
    const paragraph = screen.container.querySelector("p")!;
    const range = document.createRange();
    range.selectNodeContents(paragraph);
    const selection = window.getSelection()!;
    selection.removeAllRanges();
    selection.addRange(range);
    const text = chatMarkdownClipboardPayload(selection)?.text;
    // Pasted back, the image reads as it did.
    await using pasted = await renderText(text!);
    expect(pasted.container.querySelector("p")!.textContent).toBe(paragraph.textContent);
  });

  it.each([
    {
      source: "10. First\n11. Second\n12. Third\n\nAfter.",
      from: "Second",
      text: "11. Second\n12. Third\n\nAfter.",
    },
    {
      source: "1. A\n2. B\n7. C\n8. D\n\nAfter.",
      from: "D",
      userMessage: true,
      text: "8. D\n\nAfter.",
    },
    {
      source: "1. Outer\n2. Next\n   1. Inner\n   2. Deeper\n\nAfter.",
      from: "Deeper",
      text: "2. 2. Deeper\n\nAfter.",
    },
    {
      source: "1. Install\n2. Configure\n3. Deploy",
      from: "Configure",
      to: "Deploy",
      text: "2. Configure\n3. Deploy",
    },
    {
      source: "1. A\n2. B\n7. C\n8. D",
      from: "B",
      to: "C",
      userMessage: true,
      text: "2. B\n7. C",
    },
    {
      source: "- Install\n- Configure\n- Deploy",
      from: "Configure",
      to: "Deploy",
      text: "- Configure\n- Deploy",
    },
  ])(
    "copies $text with the markers its list shows",
    async ({ source, from, to, userMessage, text }) => {
      setup();
      await using screen = await renderText(
        source,
        userMessage ? { extraRemarkPlugins: SOURCE_NUMBER_PLUGINS } : {},
      );
      const itemText = (shown: string) =>
        [...screen.container.querySelectorAll("li")]
          .flatMap((item) => [...item.childNodes])
          .find((node) => node.nodeType === Node.TEXT_NODE && node.textContent === shown)!;
      const end = to
        ? itemText(to)
        : [...screen.container.querySelectorAll("p")].at(-1)!.firstChild!;
      const range = document.createRange();
      range.setStart(itemText(from), 0);
      range.setEnd(end, end.textContent!.length);
      const selection = window.getSelection()!;
      selection.removeAllRanges();
      selection.addRange(range);
      const payload = chatMarkdownClipboardPayload(selection);
      expect(payload?.text).toBe(text);
      // Rich paste reads back as the same list.
      expect(
        serializeRenderedMarkdownFragment(
          new DOMParser().parseFromString(payload!.html, "text/html").body,
        ),
      ).toBe(text);
    },
  );

  it.each([
    {
      label: "the full table",
      from: "Name",
      to: "20",
      text: "| Name | Role | Score |\n| :--- | :---: | ---: |\n| Alice | Engineer | 10 |\n| Bob | Designer | 20 |",
      cells: 9,
    },
    {
      label: "cells in one row",
      from: "Alice",
      to: "Engineer",
      text: "| Alice | Engineer |\n| :--- | :---: |",
      cells: 2,
    },
    {
      label: "a row whose selection stops at the start of the next row",
      from: "Name",
      to: "Alice",
      skipTo: true,
      text: "| Name | Role | Score |\n| :--- | :---: | ---: |",
      cells: 3,
    },
    {
      label: "one cell whose selection stops at the start of the next cell, as plain text",
      from: "Alice",
      to: "Engineer",
      skipTo: true,
      text: "Alice",
      cells: 0,
    },
    {
      label: "an empty cell the selection ends in",
      source: "| Item | Note |\n| --- | --- |\n| Alpha |  |",
      from: "Item",
      to: "",
      text: "| Item | Note |\n| --- | --- |\n| Alpha |  |",
      cells: 4,
    },
    {
      label: "cells from a middle column into the next row",
      from: "Engineer",
      to: "20",
      text: "|  | Engineer | 10 |\n| :--- | :---: | ---: |\n| Bob | Designer | 20 |",
      cells: 6,
    },
    {
      label: "cells from a middle column into the paragraph after the table",
      source:
        "| Key | Pair | Note |\n| --- | --- | --- |\n| A1 | B1 | C1 |\n| A2 | B2 | C2 |\n\nAfter",
      from: "B1",
      to: "After",
      text: "|  | B1 | C1 |\n| --- | --- | --- |\n| A2 | B2 | C2 |\n\nAfter",
      cells: 6,
    },
    {
      label: "cells from a nested table's second cell into the next outer row",
      source:
        "<table><tr><td><table><tr><td>I1</td><td>I2</td></tr></table></td><td>O1</td></tr><tr><td>O2</td><td>O3</td></tr></table>",
      from: "I2",
      to: "O3",
      text: "| \\| I2 \\| \\| --- \\| | O1 |\n| --- | --- |\n| O2 | O3 |",
      cells: 5,
    },
  ])(
    "copies $label from a rendered table",
    async ({
      source = "| Name | Role | Score |\n| :--- | :---: | ---: |\n| Alice | Engineer | 10 |\n| Bob | Designer | 20 |",
      from,
      to,
      skipTo,
      text,
      cells,
    }) => {
      setup();
      await using screen = await renderText(source);
      const cellNode = (shown: string) => {
        const cell = [...screen.container.querySelectorAll("th, td, p")].find(
          (cell) => cell.textContent === shown,
        )!;
        return cell.firstChild ?? cell;
      };
      const end = cellNode(to);
      const range = document.createRange();
      range.setStart(cellNode(from), 0);
      range.setEnd(end, skipTo ? 0 : end.textContent!.length);
      const selection = window.getSelection()!;
      selection.removeAllRanges();
      selection.addRange(range);

      const payload = chatMarkdownClipboardPayload(selection);
      expect(payload?.text).toBe(text);
      const pasted = new DOMParser().parseFromString(payload!.html, "text/html");
      expect(serializeRenderedMarkdownFragment(pasted.body)).toBe(text);
      expect(pasted.querySelectorAll("table th, table td")).toHaveLength(cells);
    },
  );

  it.each([
    {
      label: "a raw HTML image and the paragraph after it",
      source: '<img alt="Shot" src="https://example.com/shot.png">\n\nText after',
      text: "![Shot](https://example.com/shot.png)\n\nText after",
    },
    {
      label: "a raw HTML image and the rule after it",
      source: '<img alt="Shot" src="https://example.com/shot.png">\n\n---\n\nText after',
      text: "![Shot](https://example.com/shot.png)\n\n---\n\nText after",
    },
  ])("keeps $label apart when copied", async ({ source, text }) => {
    setup();
    await using screen = await renderText(source);
    const selection = window.getSelection()!;
    selection.selectAllChildren(screen.container);
    expect(chatMarkdownClipboardPayload(selection)?.text).toBe(text);
  });

  it("keeps a checkbox cell the selection ends at", async () => {
    setup();
    await using screen = await renderText(
      '| Task | Done |\n| --- | --- |\n| Alpha | <input type="checkbox"> |\n| Beta | <input type="checkbox" checked> |',
    );
    const cells = screen.container.querySelectorAll("th, td");
    const end = cells[3]!;
    const range = document.createRange();
    range.setStart(cells[0]!, 0);
    range.setEnd(end, end.childNodes.length);
    const selection = window.getSelection()!;
    selection.removeAllRanges();
    selection.addRange(range);

    expect(chatMarkdownClipboardPayload(selection)?.text).toBe(
      "| Task | Done |\n| --- | --- |\n| Alpha | [ ] |",
    );
  });

  it("copies a checkbox cell selected by itself as its marker", async () => {
    setup();
    await using screen = await renderText(
      '| Task | Done |\n| --- | --- |\n| Alpha | <input type="checkbox"> |\n| Beta | <input type="checkbox" checked> |',
    );
    const cells = screen.container.querySelectorAll("td");
    const copied = (cell: Element) => {
      const range = document.createRange();
      range.selectNodeContents(cell);
      const selection = window.getSelection()!;
      selection.removeAllRanges();
      selection.addRange(range);
      return chatMarkdownClipboardPayload(selection)?.text;
    };

    expect([copied(cells[1]!), copied(cells[3]!)]).toEqual(["[ ]", "[x]"]);
  });
});

describe("ChatMarkdown editor deep links", () => {
  const hrefs = (container: HTMLElement) =>
    [...container.querySelectorAll("a")].map((link) => link.getAttribute("href"));

  it("keeps local editor file links", async () => {
    setup();
    await using screen = await renderText(
      "[file.md line 3](cursor://file/Users/me/repo/file.md:3) and [same](vscode://file/Users/me/repo/file.md:3:7)",
    );
    expect(hrefs(screen.container)).toEqual([
      "cursor://file/Users/me/repo/file.md:3",
      "vscode://file/Users/me/repo/file.md:3:7",
    ]);
  });

  it("still drops other editor links and unknown schemes", async () => {
    setup();
    await using screen = await renderText(
      "[prompt](cursor://anysphere.cursor-deeplink/prompt?text=hi) [user](cursor://me@file/Users/me/file.md) [unknown](foo://file/Users/me/file.md)",
    );
    expect(screen.container.innerHTML).not.toContain("://");
    expect(hrefs(screen.container).filter(Boolean)).toEqual([]);
  });
});

describe("ChatMarkdown Windows file links", () => {
  const environmentId = EnvironmentId.make("env-windows");
  const renderWindows = (text: string, parseRawHtml: boolean) =>
    renderText(text, {
      cwd: "C:/Users/shawn/project",
      environmentId,
      lineBreaks: !parseRawHtml,
      parseRawHtml,
    });
  const fileHrefs = (container: HTMLElement) =>
    [...container.querySelectorAll(".chat-markdown-file-link")].map((chip) =>
      chip.getAttribute("href"),
    );

  it("still rejects unsafe schemes", async () => {
    setup();
    for (const parseRawHtml of [true, false]) {
      await using screen = await renderWindows(
        "[unsafe](javascript:alert(1)) and [unknown](d:alert(1))",
        parseRawHtml,
      );
      const { container } = screen;
      expect(container.innerHTML).not.toContain("javascript:");
      expect(container.innerHTML).not.toContain("d:alert");
      expect(fileHrefs(container)).toEqual([]);
    }
  });
});

describe("ChatMarkdown thread find", () => {
  function FindProbe(props: {
    container: HTMLElement;
    query: string;
    activeOccurrence?: number;
    children: ReactElement;
  }) {
    useThreadFindHighlights({
      container: props.container,
      query: props.query,
      activeRowId: "row",
      activeOccurrence: props.activeOccurrence ?? 0,
      navigationId: 0,
      onActiveRange: () => {},
    });
    return (
      <div data-timeline-row-id="row">
        <div data-thread-find-text>
          <MarkdownFindContext value={props.query !== ""}>{props.children}</MarkdownFindContext>
        </div>
      </div>
    );
  }
  // Highlights live in a document-wide registry the rendered tree does not own.
  const clearHighlights = () => ({ [Symbol.dispose]: () => CSS.highlights.clear() });
  const activeHighlights = () =>
    [...(CSS.highlights.get("supaterm-thread-find-active") ?? [])].map((range) =>
      (range as Range).toString(),
    );

  it("keeps Mermaid diagrams rendered until find selects a match in their source", async () => {
    setup();
    using _highlights = clearHighlights();
    const container = document.createElement("div");
    const diagram = "```mermaid\ngraph TD; Alpha-->Beta\n```";
    const probe = (query: string) => (
      <FindProbe container={container} query={query}>
        <ChatMarkdown cwd={undefined} text={`Needle first.\n\n${diagram}\n\n${diagram}`} />
      </FindProbe>
    );
    vi.mocked(renderMermaidDiagram).mockResolvedValue({
      svg: '<svg xmlns="http://www.w3.org/2000/svg"><text>Rendered diagram</text></svg>',
      width: 100,
      height: 100,
      type: "flowchart",
    });
    const diagrams = () => (container.textContent?.match(/Rendered diagram/g) ?? []).length;

    await using screen = await render(probe("Needle"), { container });
    // Diagrams render once the browser reports them in view.
    await vi.waitFor(() => expect(diagrams()).toBe(2));
    await screen.rerender(probe("Alpha"));
    await vi.waitFor(() => expect(diagrams()).toBe(1));
    await vi.waitFor(() => expect(activeHighlights()).toEqual(["Alpha"]));
  });
});

describe("ChatMarkdown inline code paths of another OS", () => {
  const windowsPath = String.raw`C:\Users\alice\Downloads\report.pdf`;
  const posixPath = "/home/alice/notes/plan.md";

  it.each([
    // A Linux host cannot reach `C:\…`; the reply names a file on another machine.
    { host: "host-linux", chips: [posixPath] },
    // Windows reads root paths on its current drive.
    { host: "host-windows", chips: [windowsPath, posixPath] },
    // Older servers do not say, so their chips stay.
    { host: "host-older", chips: [windowsPath, posixPath] },
  ])("links on $host: $chips", async ({ host, chips }) => {
    setup();
    await using screen = await renderText(`See \`${windowsPath}\` and \`${posixPath}\`.`, {
      cwd: host === "host-windows" ? "C:/Users/alice/project" : "/home/alice/project",
      environmentId: EnvironmentId.make(host),
    });
    const { container } = screen;
    await vi.waitFor(() =>
      expect(
        [...container.querySelectorAll(".chat-markdown-file-link")].map((chip) =>
          chip.getAttribute("href"),
        ),
      ).toEqual(chips),
    );
    // An unlinked path still reads as code.
    if (!chips.includes(windowsPath)) {
      expect(container.querySelector("code")?.textContent).toBe(windowsPath);
    }
  });

  // Prose drive paths link as a Markdown link to them does, through a file URL.
  const windowsUrlPath = windowsPath.replaceAll("\\", "/");

  it.each([
    { host: "host-linux", chips: [posixPath] },
    { host: "host-windows", chips: [windowsUrlPath, posixPath] },
    { host: "host-older", chips: [windowsUrlPath, posixPath] },
  ])("links prose paths on $host: $chips", async ({ host, chips }) => {
    setup();
    await using screen = await renderText(`See ${windowsPath} and ${posixPath}.`, {
      cwd: host === "host-windows" ? "C:/Users/alice/project" : "/home/alice/project",
      environmentId: EnvironmentId.make(host),
    });
    const { container } = screen;
    await vi.waitFor(() =>
      expect(
        [...container.querySelectorAll(".chat-markdown-file-link")].map((chip) =>
          chip.getAttribute("href"),
        ),
      ).toEqual(chips),
    );
    // An unlinked path still reads as written.
    if (!chips.includes(windowsUrlPath)) {
      expect(container.textContent).toContain(`See ${windowsPath} and`);
    }
  });

  it.each([
    // Unlinked `C:\…` code does not make a chip with the same name show its folder.
    { host: "host-linux", labels: ["app.ts"] },
    { host: "host-windows", labels: ["app.ts · ci/src", "app.ts · project/src"] },
    { host: "host-older", labels: ["app.ts · ci/src", "app.ts · project/src"] },
  ])("names chips on $host: $labels", async ({ host, labels }) => {
    setup();
    await using screen = await renderText("See `C:\\ci\\src\\app.ts` and `src/app.ts`.", {
      cwd: host === "host-windows" ? "C:/Users/alice/project" : "/home/alice/project",
      environmentId: EnvironmentId.make(host),
    });
    await vi.waitFor(() =>
      expect(
        [...screen.container.querySelectorAll(".chat-markdown-file-link")].map(
          (chip) => chip.textContent,
        ),
      ).toEqual(labels),
    );
  });
});

describe("ChatMarkdown copy of file link labels", () => {
  const userMarkdown = unified()
    .use(remarkParse)
    .use(CHAT_MARKDOWN_REMARK_PLUGINS_WITH_BREAKS)
    .use(CHAT_USER_MARKDOWN_REMARK_PLUGINS);
  const label = (node: unknown): string => {
    const n = node as { value?: string; children?: unknown[] };
    return n.value ?? (n.children ?? []).map(label).join("");
  };

  it.each([
    "file:///C:/work/[id]/page.tsx",
    String.raw`file:///C:\work\app\page.tsx`,
    "file:///home/me/[id]/page.tsx",
  ])("copies the label as shown: %s", async (url) => {
    setup();
    await using screen = await renderText(`See <${url}> here`, {
      className: "user-message-markdown",
      lineBreaks: true,
      parseRawHtml: false,
      extraRemarkPlugins: CHAT_USER_MARKDOWN_REMARK_PLUGINS,
    });
    const copy = screen.container
      .querySelector("[data-markdown-copy]")
      ?.getAttribute("data-markdown-copy");
    const paragraph = userMarkdown.parse(copy ?? "").children[0];
    if (paragraph?.type !== "paragraph") throw new Error("Expected a paragraph");
    expect(label(paragraph.children[0])).toBe(url);
  });

  it("copies a destination with an unmatched parenthesis that parses back to the file", async () => {
    setup();
    const url = "file:///home/me/a(b/page.tsx";
    await using screen = await renderText(`See <${url}> here`, {
      className: "user-message-markdown",
      lineBreaks: true,
      parseRawHtml: false,
      extraRemarkPlugins: CHAT_USER_MARKDOWN_REMARK_PLUGINS,
    });
    const copy = screen.container
      .querySelector("[data-markdown-copy]")
      ?.getAttribute("data-markdown-copy");
    type Node = { type: string; url?: string; children?: Node[] };
    const urls = (node: Node): unknown[] =>
      node.type === "link" ? [node.url] : (node.children ?? []).flatMap(urls);
    expect(urls(userMarkdown.parse(copy ?? ""))).toEqual(["/home/me/a(b/page.tsx"]);
  });
});

describe("ChatMarkdown copy of line breaks", () => {
  it.each([{ text: "first line\nsecond line", user: true }])(
    "copies each line break once: $text",
    async ({ text, user }) => {
      setup();
      await using screen = await renderText(
        text,
        user
          ? {
              className: "user-message-markdown",
              lineBreaks: true,
              parseRawHtml: false,
              extraRemarkPlugins: CHAT_USER_MARKDOWN_REMARK_PLUGINS,
            }
          : undefined,
      );
      const range = document.createRange();
      range.selectNodeContents(screen.container);
      const selection = window.getSelection()!;
      selection.removeAllRanges();
      selection.addRange(range);

      expect(chatMarkdownClipboardPayload(selection)?.text).toBe("first line\nsecond line");
    },
  );
});

describe("ChatMarkdown copy of a triple-clicked paragraph", () => {
  it.each([
    "## Next steps",
    "> [!NOTE]\n> Check the logs.",
    "<details><summary>More</summary>\n\nHidden body\n\n</details>",
  ])("leaves out the block after it: %s", async (block) => {
    setup();
    await using screen = await renderText(`Intro words here\n\n${block}`);
    const paragraph = screen.container.querySelector("p")!;
    window.getSelection()?.removeAllRanges();
    await userEvent.tripleClick(paragraph, { position: { x: 5, y: 5 } });

    expect(chatMarkdownClipboardPayload(window.getSelection()!)?.text).toBe("Intro words here");
  });
});

describe("ChatMarkdown copy of a details block", () => {
  it("keeps raised and lowered numbers in its summary", async () => {
    setup();
    await using screen = await renderText(
      "<details><summary>Rate 10<sup>6</sup> of H<sub>2</sub>O</summary>\n\nHidden body\n\n</details>",
    );
    const range = document.createRange();
    range.selectNodeContents(screen.container);
    window.getSelection()?.removeAllRanges();
    window.getSelection()?.addRange(range);

    expect(chatMarkdownClipboardPayload(window.getSelection()!)?.text).toContain(
      "<summary>Rate 10⁶ of H₂O</summary>",
    );
  });

  it("keeps the line break in its summary", async () => {
    setup();
    await using screen = await renderText(
      "<details><summary>Build logs<br>12 files changed</summary>\n\nHidden body\n\n</details>",
    );
    const range = document.createRange();
    range.selectNodeContents(screen.container);
    window.getSelection()?.removeAllRanges();
    window.getSelection()?.addRange(range);

    expect(chatMarkdownClipboardPayload(window.getSelection()!)?.text).toContain(
      "<summary>Build logs<br>12 files changed</summary>",
    );
  });

  it("keeps its summary when a table holding it is copied as CSV, HTML or for chat", async () => {
    setup();
    await using screen = await renderText(
      "<table><tr><th>Step</th><th>Output</th></tr><tr><td>Build</td><td><details><summary>Logs</summary>\n\nHidden body\n\n</details></td></tr></table>",
    );
    const table = screen.container.querySelector("table")!;

    expect(serializeTableElementToCsv(table)).toBe("Step,Output\nBuild,Logs");
    expect(serializeTableElementForChat(table).text).toContain("Build  Logs");
    expect(serializeTableElementToHtml(table)).toContain(">Logs</td>");
  });

  it.each([false, true])("keeps its summary in the rich text copy (open: %s)", async (open) => {
    setup();
    await using screen = await renderText(
      "Before\n\n<details><summary>Build logs</summary>\n\nHidden body\n\n</details>\n\nAfter",
    );
    if (open) {
      await userEvent.click(screen.getByRole("button", { name: "Build logs" }));
      await expect.element(screen.getByText("Hidden body")).toBeVisible();
    }
    const range = document.createRange();
    range.selectNodeContents(screen.container);
    window.getSelection()?.removeAllRanges();
    window.getSelection()?.addRange(range);

    const html = chatMarkdownClipboardPayload(window.getSelection()!)?.html ?? "";
    const pasted = document.createElement("div");
    pasted.innerHTML = html;
    expect(pasted.textContent?.replace(/\s+/g, " ").trim()).toBe(
      open ? "Before Build logs Hidden body After" : "Before Build logs After",
    );
  });

  it("keeps the numbers of an ordered list when a table holding it is copied", async () => {
    setup();
    await using screen = await renderText(
      '<table><tr><th>Steps</th></tr><tr><td><ol start="3"><li>Install</li><li class="task-list-item"><input type="checkbox">Verify</li><li><p>Run</p><ol><li>Check</li></ol></li></ol></td></tr></table>',
    );
    const table = screen.container.querySelector("table")!;

    expect(serializeTableElementToCsv(table)).toBe("Steps\n3. Install [ ]Verify 5. Run Check");
    expect(serializeTableElementForChat(table).text).toContain("3. Install [ ]Verify 5. Run Check");
    expect(serializeTableElementToHtml(table)).toContain(
      ">3. Install<br>[ ]Verify<br>5. Run<br>Check</td>",
    );
  });
});

it("follows a link to a heading in a separate reply in the same pop-out", async () => {
  setup();
  const frame = document.body.appendChild(document.createElement("iframe"));
  onTestFinished(() => frame.remove());
  const doc = frame.contentDocument!;
  const mainScroll = vi.fn();
  const popoutScroll = vi.fn();
  await using _screen = await render(
    <>
      <ChatMarkdown cwd={undefined} text="## Details" />
      {createPortal(
        <>
          <ChatMarkdown cwd={undefined} text="[Go to details](#details)" />
          <ChatMarkdown cwd={undefined} text="## Details" />
        </>,
        doc.body,
      )}
    </>,
  );
  document.querySelector("h2")!.scrollIntoView = mainScroll;
  doc.querySelector("h2")!.scrollIntoView = popoutScroll;
  doc.querySelector("a")!.click();
  expect(popoutScroll).toHaveBeenCalledOnce();
  expect(mainScroll).not.toHaveBeenCalled();
});
