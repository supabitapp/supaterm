import { compileResolvedKeybindingsConfig } from "@supaterm/shared/keybindings";
import { EnvironmentId, MessageId, ThreadId } from "@supaterm/contracts/baseSchemas";
import { DEFAULT_RESOLVED_KEYBINDINGS, isMacPlatform } from "@supaterm/shared/keybindings";
import { useEffect } from "react";
import { expect, it, vi } from "vite-plus/test";
import { userEvent } from "vite-plus/test/browser";

import { useThreadSelectionStore } from "~/threadSelectionStore";
import { surfaceShortcutKey } from "~/lib/surfaceShortcutKey";
import { render } from "../../../test/render";
import { FindBar } from "../FindBar";
import type { ChatComposerHandle } from "./ChatComposer";
import { useAssistantCitationTarget } from "./useAssistantCitationTarget";
import { ThreadFindBar } from "./ThreadFindBar";
import { useChatShortcuts } from "./useChatShortcuts";

const shortcutContext = {
  terminalFocus: false,
  terminalOpen: false,
  previewFocus: false,
  previewOpen: false,
  isWeb: true,
  isDesktop: false,
  modelPickerOpen: false,
};

const focusOnMount = (element: HTMLElement | null) => element?.focus();

// Stands in for the right panel's launcher, which needs the whole app around it. Like the
// real one it takes focus, advertises its letters in `data-surface-launcher-keys`, and
// claims one from its own window capture listener unless the key was already handled.
function Launcher(props: { keys: string; received: string[] }) {
  useEffect(() => {
    const claim = (event: KeyboardEvent) => {
      if (event.defaultPrevented) return;
      const key = surfaceShortcutKey(event);
      if (key === null || !props.keys.toLowerCase().includes(key)) return;
      event.preventDefault();
      props.received.push(event.key);
    };
    window.addEventListener("keydown", claim, true);
    return () => window.removeEventListener("keydown", claim, true);
  }, [props.keys, props.received]);
  return (
    <div role="group" aria-label="Open a surface" data-surface-launcher-keys={props.keys}>
      <button ref={focusOnMount} type="button" data-surface-launcher-action>
        Browser
      </button>
    </div>
  );
}

// The chat's shortcut listener registers when the chat mounts, so a launcher that opens
// later registers after it. Tests mount the chat first and add the launcher by rerendering.
function Chat(props: {
  composerKeys: string[];
  scriptKeybindings?: ReturnType<typeof compileResolvedKeybindingsConfig>;
  scriptsRan?: string[];
  launcher?: { keys: string; received: string[] };
  stops?: string[];
  findCloses?: string[];
  steps?: number[];
  branchOpens?: string[];
  disabled?: boolean;
  previewFocus?: boolean;
}) {
  const stepRef = useChatShortcuts({
    threadFindKey: "env-1:thread-1",
    enabled: !props.disabled,
    isInputOwner: () => true,
    keybindings: DEFAULT_RESOLVED_KEYBINDINGS,
    scriptKeybindings: props.scriptKeybindings ?? [],
    getShortcutContext: (target) => ({
      ...shortcutContext,
      previewFocus: props.previewFocus ?? shortcutContext.previewFocus,
      composerFocus: target instanceof HTMLTextAreaElement,
      composerEmpty: target instanceof HTMLTextAreaElement && !target.value,
    }),
    threadFindActive: props.findCloses !== undefined,
    // Type-to-focus only calls insertTextAtEnd, so the stand-in composer implements just that.
    composerRef: {
      current: {
        insertTextAtEnd: (key: string) => {
          props.composerKeys.push(key);
          return true;
        },
      } as Partial<ChatComposerHandle> as ChatComposerHandle,
    },
    branchToolbarRef: { current: null },
    composerShortcutAvailability: { draftProjectControls: true, branchPicker: true },
    closeThreadFind: () => props.findCloses?.push("main"),
    commands: {
      "composer.branch": () => void props.branchOpens?.push("open"),
      "thread.stop": () => {
        props.stops?.push("main");
      },
    },
    fallback: (command) =>
      props.scriptsRan ? () => void props.scriptsRan?.push(command) : undefined,
  });
  if (props.steps)
    return (
      <ThreadFindBar
        open
        query="clamp"
        matchCount={4}
        status={null}
        onRetry={() => {}}
        activeIndex={0}
        navigationId={1}
        settled
        focusRequestId={0}
        onQueryChange={() => {}}
        stepRef={stepRef}
        onStep={(step) => props.steps?.push(step)}
        onClose={() => {}}
      />
    );
  return props.launcher ? <Launcher {...props.launcher} /> : null;
}

// router: false because the chat shortcuts and the launcher stand-in never navigate.
const options = { router: false } as const;

it("leaves the launcher's letters to the launcher, in either case", async () => {
  const composerKeys: string[] = [];
  const received: string[] = [];
  await using screen = await render(<Chat composerKeys={composerKeys} />, options);
  await screen.rerender(<Chat composerKeys={composerKeys} launcher={{ keys: "BT", received }} />);

  await userEvent.keyboard("tT");

  expect(received).toEqual(["t", "T"]);
  expect(composerKeys).toEqual([]);
});

it("still types other letters into the composer while the launcher is open", async () => {
  const composerKeys: string[] = [];
  const received: string[] = [];
  await using screen = await render(<Chat composerKeys={composerKeys} />, options);
  await screen.rerender(<Chat composerKeys={composerKeys} launcher={{ keys: "BT", received }} />);

  await userEvent.keyboard("a ");

  expect(composerKeys).toEqual(["a"]);
  expect(received).toEqual([]);
});

it("does not hijack typing into the composer while the preview panel has focus", async () => {
  const composerKeys: string[] = [];
  await using _screen = await render(<Chat composerKeys={composerKeys} previewFocus />, options);

  await userEvent.keyboard("a");

  expect(composerKeys).toEqual([]);
});

it("runs bare Escape stop only after inner Escape dismissals decline it", async () => {
  const stops: string[] = [];
  const findCloses: string[] = [];
  const props = { composerKeys: [], stops };
  await using screen = await render(
    <>
      <Chat {...props} />
      <button type="button" onKeyDown={(event) => event.preventDefault()}>
        Action
      </button>
    </>,
    options,
  );
  await userEvent.click(screen.getByRole("button", { name: "Action" }));
  await userEvent.keyboard("{Escape}");
  expect(stops).toEqual([]);

  await screen.rerender(<Chat {...props} />);
  window.addEventListener(
    "keydown",
    (event) => {
      event.preventDefault();
      event.stopPropagation();
    },
    { capture: true, once: true },
  );
  await userEvent.keyboard("{Escape}");
  expect(stops).toEqual([]);

  await screen.rerender(
    <>
      <Chat {...props} />
      <div data-composer-stash-drawer="true" />
    </>,
  );
  await userEvent.keyboard("{Escape}");
  expect(stops).toEqual([]);

  await screen.rerender(<Chat {...props} />);
  const selection = useThreadSelectionStore.getState();
  using _clearSelection = { [Symbol.dispose]: selection.clearSelection };
  selection.toggleThread("env:other");
  await userEvent.keyboard("{Escape}");
  expect(stops).toEqual([]);
  selection.clearSelection();

  await screen.rerender(<Chat {...props} findCloses={findCloses} />);
  await userEvent.keyboard("{Escape}");
  expect(findCloses).toEqual(["main"]);
  expect(stops).toEqual([]);

  await screen.rerender(
    <>
      <Chat {...props} />
      <textarea aria-label="Composer" />
    </>,
  );
  await userEvent.keyboard("{Escape}");
  expect(stops).toEqual(["main"]);
  const composer = screen.getByLabelText("Composer");
  await userEvent.click(composer);
  await userEvent.keyboard("{Escape}");
  expect(stops).toEqual(["main", "main"]);
  await composer.fill("draft");
  await userEvent.keyboard("{Escape}");
  expect(stops).toEqual(["main", "main"]);
  await userEvent.keyboard("{Control>}c{/Control}");
  expect(stops).toEqual(["main", "main", "main"]);
});

it("ignores threadFindActive on a disabled shortcut host when checking bare Escape stop", async () => {
  const stops: string[] = [];
  await using _screen = await render(
    <>
      <Chat composerKeys={[]} disabled findCloses={[]} />
      <Chat composerKeys={[]} stops={stops} />
    </>,
    options,
  );
  await userEvent.keyboard("{Escape}");
  expect(stops).toEqual(["main"]);
});

it("consumes bare Escape when dismissing a live citation before stopping the run", async () => {
  const stops: string[] = [];
  const request = {
    key: "k1",
    citation: {
      version: 1,
      environmentId: EnvironmentId.make("env-1"),
      threadId: ThreadId.make("thread-1"),
      messageId: MessageId.make("msg-1"),
      text: "quoted answer",
      start: 0,
      end: 13,
      prefix: "",
      suffix: "",
    },
  } as const;
  function Citation({ active }: { active: boolean }) {
    const { target, positioning, onListLoad } = useAssistantCitationTarget({
      request: active ? request : null,
      phase: active ? { _tag: "ready", rowId: "row-1" } : null,
      viewport: null,
      onManualNavigation: () => {},
    });
    return (
      <>
        <Chat composerKeys={[]} stops={stops} />
        <button type="button" onClick={onListLoad}>
          Load list
        </button>
        <button type="button" onClick={target?.onComplete}>
          {target && !positioning ? "Highlighted" : "Complete citation"}
        </button>
      </>
    );
  }
  await using screen = await render(<Citation active={false} />, options);
  await userEvent.click(screen.getByRole("button", { name: "Load list" }));
  await userEvent.click(screen.getByRole("button", { name: "Complete citation" }));
  await screen.rerender(<Citation active />);
  await userEvent.keyboard("{Enter}");
  const highlight = screen.getByRole("button", { name: "Highlighted" });
  await expect.element(highlight).toBeVisible();
  await userEvent.keyboard("{Escape}");
  await expect.element(highlight).not.toBeInTheDocument();
  expect(stops).toEqual([]);
  await userEvent.keyboard("{Escape}");
  expect(stops).toEqual(["main"]);
});

it("runs a custom Cmd+E binding while conversation text is selected", async () => {
  using _platform = vi.spyOn(navigator, "platform", "get").mockReturnValue("MacIntel");
  const scriptsRan: string[] = [];
  const scriptKeybindings = compileResolvedKeybindingsConfig([
    { key: "mod+e", command: "script.dev.run" },
  ]);
  await using screen = await render(
    <>
      <Chat composerKeys={[]} scriptKeybindings={scriptKeybindings} scriptsRan={scriptsRan} />
      <div data-thread-find-key="env-1:thread-1">
        <p>clamp</p>
      </div>
    </>,
    options,
  );
  await userEvent.keyboard("{Meta>}e{/Meta}");
  expect(scriptsRan).toEqual(["script.dev.run"]);

  await userEvent.dblClick(screen.getByText("clamp"));
  expect(document.getSelection()?.toString()).toBe("clamp");
  await userEvent.keyboard("{Meta>}e{/Meta}");
  expect(scriptsRan).toEqual(["script.dev.run", "script.dev.run"]);
});

it("steps an open find before the branch picker even after focus leaves the input", async () => {
  using _platform = vi.spyOn(navigator, "platform", "get").mockReturnValue("Linux x86_64");
  const branchOpens: string[] = [];
  const steps: number[] = [];
  const mod = isMacPlatform(navigator.platform) ? "Meta" : "Control";
  await using screen = await render(
    <Chat composerKeys={[]} findCloses={[]} branchOpens={branchOpens} steps={steps} />,
    options,
  );
  const previous = `{${mod}>}{Shift>}G{/Shift}{/${mod}}`;
  await userEvent.click(screen.getByRole("searchbox", { name: "Find in thread" }));
  await userEvent.keyboard(`{${mod}>}g{/${mod}}`);
  await userEvent.keyboard(previous);
  expect(steps).toEqual([1, -1]);
  expect(branchOpens).toEqual([]);
  await userEvent.keyboard("{Alt>}{Enter}{/Alt}");
  expect(steps).toEqual([1, -1]);

  await userEvent.click(screen.getByRole("button", { name: "Previous match" }));
  expect(steps).toEqual([1, -1, -1]);
  await userEvent.keyboard(previous);
  expect(steps).toEqual([1, -1, -1, -1]);
  expect(branchOpens).toEqual([]);
  await screen.rerender(<Chat composerKeys={[]} branchOpens={branchOpens} />);
  await userEvent.keyboard(previous);
  expect(branchOpens).toEqual(["open"]);
});

it("leaves Mod+G and Mod+Shift+G to a focused find bar or code search panel", async () => {
  using _platform = vi.spyOn(navigator, "platform", "get").mockReturnValue("Linux x86_64");
  const branchOpens: string[] = [];
  const threadSteps: number[] = [];
  const barSteps: boolean[] = [];
  const panelKeys: string[] = [];
  // Like the code editor, whose panel is inside its shadow root.
  const mountSearchPanel = (host: HTMLDivElement | null) => {
    if (!host || host.shadowRoot) return;
    const panel = document.createElement("div");
    panel.dataset.searchPanel = "";
    panel.innerHTML = '<input aria-label="Find in code" /><button>Match case</button>';
    panel.addEventListener("keydown", (event) => panelKeys.push(event.key));
    host.attachShadow({ mode: "open" }).append(panel);
  };
  const view = (closed: boolean) => (
    <>
      <Chat
        composerKeys={[]}
        branchOpens={branchOpens}
        {...(closed ? {} : { steps: threadSteps })}
      />
      <FindBar
        label="Find in page"
        query="needle"
        countLabel="1/3"
        noResults={false}
        navigationDisabled={false}
        focusRequestId={0}
        onQueryChange={() => {}}
        onStep={(forward) => barSteps.push(forward)}
        onClose={() => {}}
      />
      <div ref={mountSearchPanel} />
    </>
  );
  await using screen = await render(view(true), options);
  for (const closed of [true, false]) {
    await screen.rerender(view(closed));
    barSteps.length = 0;
    await userEvent.click(screen.getByRole("searchbox", { name: "Find in page" }));
    await userEvent.keyboard("{Control>}g{/Control}");
    await userEvent.keyboard("{Control>}{Shift>}G{/Shift}{/Control}");
    expect(barSteps).toEqual([true, false]);

    for (const control of [
      screen.getByRole("textbox", { name: "Find in code" }),
      screen.getByRole("button", { name: "Match case" }),
    ]) {
      panelKeys.length = 0;
      await userEvent.click(control);
      await userEvent.keyboard("{Control>}{Shift>}G{/Shift}{/Control}");
      expect(panelKeys).toContain("G");
    }
  }
  expect(threadSteps).toEqual([]);
  expect(branchOpens).toEqual([]);
});

it("does not type an IME processing key into the composer before composition starts", async () => {
  const composerKeys: string[] = [];
  await using _screen = await render(<Chat composerKeys={composerKeys} />, options);
  const key = new KeyboardEvent("keydown", {
    key: "a",
    code: "KeyA",
    keyCode: 229,
    bubbles: true,
    cancelable: true,
  });
  document.body.dispatchEvent(key);
  expect(key.defaultPrevented).toBe(false);
  expect(composerKeys).toEqual([]);
});

it("keeps Space out of the composer while a video is fullscreen", async () => {
  const composerKeys: string[] = [];
  await using screen = await render(
    <>
      <Chat composerKeys={composerKeys} />
      <video controls aria-label="clip" />
    </>,
    options,
  );
  const video = screen.getByLabelText("clip").element();
  using _fullscreen = vi.spyOn(document, "fullscreenElement", "get").mockReturnValue(video);

  await userEvent.keyboard(" ");

  expect(document.activeElement).toBe(document.body);
  expect(composerKeys).toEqual([]);
});
