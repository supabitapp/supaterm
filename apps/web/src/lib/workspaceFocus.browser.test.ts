import { describe, expect, it, vi } from "vite-plus/test";
import { fakeTimers } from "../../test/render";
import { createWorkspaceFocusController } from "./workspaceFocus";

function setup() {
  const root = document.createElement("div");
  document.body.append(root);
  const controller = createWorkspaceFocusController(document);
  const area = (name: string, order: number, parent: HTMLElement = root) => {
    const element = document.createElement("section");
    element.dataset.workspaceArea = name;
    element.dataset.workspaceOrder = String(order);
    element.tabIndex = -1;
    const button = document.createElement("button");
    button.textContent = name;
    element.append(button);
    parent.append(element);
    return { element, button };
  };
  const append = (html: string) => {
    root.insertAdjacentHTML("beforeend", html);
    return root.lastElementChild as HTMLElement;
  };
  return {
    area,
    append,
    controller,
    [Symbol.dispose]() {
      controller.dispose();
      root.remove();
    },
  };
}

/** Mirrors MessagesTimeline's scroller, which takes focus so the keyboard scrolls it. */
function conversationScroller(height: number) {
  const timeline = document.createElement("div");
  timeline.style.cssText = `height: ${height}px; overflow-y: auto`;
  timeline.tabIndex = -1;
  timeline.dataset.workspaceFocusDefault = "";
  return timeline;
}

/** After a garbage collection, a pop-out's event recreates the root as its own window's class. */
function moveToPopoutRealm(root: ShadowRoot) {
  const frame = document.createElement("iframe");
  document.body.append(frame);
  const view = frame.contentWindow as Window & typeof globalThis;
  Object.setPrototypeOf(root, view.ShadowRoot.prototype);
  return { [Symbol.dispose]: () => frame.remove() };
}

/** Markup parsed from HTML in a pop-out is made by the pop-out's window. */
function moveElementToPopoutRealm(element: HTMLPreElement) {
  const frame = document.createElement("iframe");
  document.body.append(frame);
  const view = frame.contentWindow as Window & typeof globalThis;
  Object.setPrototypeOf(element, view.HTMLPreElement.prototype);
  return { [Symbol.dispose]: () => frame.remove() };
}

describe("workspace area focus", () => {
  it("cycles in workspace order in both directions, independent of DOM order", () => {
    using fixture = setup();
    const panel = fixture.area("panel", 3);
    const sidebar = fixture.area("sidebar", 0);
    const conversation = fixture.area("conversation", 1);
    const composer = fixture.area("composer", 2);
    sidebar.button.focus();
    fixture.controller.move(1);
    // Without a timeline (an empty thread), the region takes focus rather than its first button.
    expect(document.activeElement).toBe(conversation.element);
    fixture.controller.move(1);
    expect(document.activeElement).toBe(composer.button);
    fixture.controller.move(1);
    expect(document.activeElement).toBe(panel.button);
    fixture.controller.move(1);
    expect(document.activeElement).toBe(sidebar.button);
    fixture.controller.move(-1);
    expect(document.activeElement).toBe(panel.button);
  });

  it("returns to an editor whose shadow root belongs to a pop-out's window", () => {
    using fixture = setup();
    const composer = fixture.area("composer", 2);
    const panel = fixture.area("panel", 3);
    const editor = document.createElement("div");
    editor.contentEditable = "true";
    editor.textContent = "const a = 1;";
    const host = document.createElement("div");
    panel.element.append(host);
    const root = host.attachShadow({ mode: "open" });
    root.append(editor);
    using _popout = moveToPopoutRealm(root);

    editor.focus();
    fixture.controller.move(-1);
    expect(document.activeElement).toBe(composer.button);
    fixture.controller.move(1);
    expect(host.shadowRoot!.activeElement).toBe(editor);
  });

  it("gives each side-by-side pane its own stops, in pane order", () => {
    using fixture = setup();
    const pane = (id: string, focused: boolean) =>
      fixture.append(`<div data-chat-pane="${id}" data-focused="${focused}"></div>`);
    const left = pane("left", false);
    const right = pane("right", true);
    const leftComposer = fixture.area("composer", 2, left);
    const leftConversation = fixture.area("conversation", 1, left);
    const rightConversation = fixture.area("conversation", 1, right);
    const rightComposer = fixture.area("composer", 2, right);
    const sidebar = fixture.area("sidebar", 0);
    sidebar.button.focus();

    fixture.controller.move(1);
    expect(document.activeElement).toBe(leftConversation.element);
    fixture.controller.move(1);
    expect(document.activeElement).toBe(leftComposer.button);
    fixture.controller.move(1);
    expect(document.activeElement).toBe(rightConversation.element);
    fixture.controller.move(1);
    expect(document.activeElement).toBe(rightComposer.button);
    fixture.controller.move(1);
    expect(document.activeElement).toBe(sidebar.button);

    expect(fixture.controller.focus("content")).toBe(true);
    expect(document.activeElement).toBe(rightComposer.button);
  });

  it("returns to a code block parsed from HTML in a pop-out", () => {
    using fixture = setup();
    const composer = fixture.area("composer", 2);
    const conversation = fixture.area("conversation", 1);
    const timeline = conversationScroller(100);
    timeline.innerHTML = '<pre tabindex="0">const a = 1;</pre>';
    conversation.element.append(timeline);
    const code = timeline.querySelector("pre")!;
    using _popout = moveElementToPopoutRealm(code);

    code.focus();
    fixture.controller.move(1);
    expect(document.activeElement).toBe(composer.button);
    fixture.controller.move(-1);
    expect(document.activeElement).toBe(code);
  });

  it("recovers focus when a focused code block parsed in a pop-out is removed", async () => {
    using fixture = setup();
    const composer = fixture.area("composer", 2);
    const conversation = fixture.area("conversation", 1);
    conversation.element.insertAdjacentHTML("beforeend", '<pre tabindex="0">const a = 1;</pre>');
    const code = conversation.element.querySelector("pre")!;
    using _popout = moveElementToPopoutRealm(code);

    code.focus();
    code.remove();
    await vi.waitFor(() => expect(document.activeElement).toBe(composer.button));
  });

  it("skips hidden, inert, and maximized-away areas", () => {
    using fixture = setup();
    const sidebar = fixture.area("sidebar", 0);
    const conversation = fixture.area("conversation", 1);
    const composer = fixture.area("composer", 2);
    const panel = fixture.area("panel", 3);
    const terminal = fixture.area("terminal", 4);
    conversation.element.dataset.chatColumnMaximizedAway = "true";
    composer.element.hidden = true;
    panel.element.dataset.workspaceUnavailable = "true";
    terminal.element.inert = true;
    sidebar.button.focus();
    expect(fixture.controller.move(1)).toBe(true);
    expect(document.activeElement).toBe(sidebar.button);
  });

  it("keeps focus inside a dialog or an open popup", () => {
    using fixture = setup();
    fixture.area("sidebar", 0);
    fixture.area("panel", 3);
    const dialog = fixture.append('<div role="dialog" tabindex="-1">Confirm</div>');
    dialog.focus();
    expect(fixture.controller.move(1)).toBe(false);
    expect(document.activeElement).toBe(dialog);
    dialog.remove();

    const popup = fixture.append(
      '<div role="listbox" data-slot="select-popup"><button role="option">Choice</button></div>',
    );
    const choice = popup.querySelector("button")!;
    choice.focus();
    expect(fixture.controller.move(1)).toBe(false);
    expect(document.activeElement).toBe(choice);
  });

  it.each([
    ["panel", "panel", "removed"],
    ["conversation", "composer", "removed"],
    ["conversation", "composer", "disabled"],
  ])("recovers focus from a %s control to the %s when %s", async (source, destination, change) => {
    using fixture = setup();
    const composer = fixture.area("composer", 2);
    const area = fixture.area(source, 3);
    const control = document.createElement("button");
    control.id = "pending-request";
    control.textContent = "Submit";
    if (source === "conversation") {
      // Timeline prompts sit in the scrolling timeline among other controls.
      const timeline = conversationScroller(50);
      const other = document.createElement("button");
      other.style.cssText = "display: block; height: 100px";
      timeline.append(control, other);
      area.element.append(timeline);
    } else area.element.append(control);
    control.focus();
    if (change === "disabled") control.disabled = true;
    else control.remove();
    const expected = destination === "composer" ? composer.button : area.button;
    await vi.waitFor(() => expect(document.activeElement).toBe(expected));
  });

  it.each([
    ["side chat prompt", "removed"],
    ["main prompt", "disabled"],
    ["side chat Send button", "disabled"],
    ["main Send button", "disabled"],
  ])("keeps recovery from a %s that is %s in its own chat", async (source, change) => {
    using fixture = setup();
    const chat = (parent: HTMLElement) => {
      const conversation = fixture.area("conversation", 1, parent);
      const composer = fixture.area("composer", 2, parent);
      const send = document.createElement("button");
      send.setAttribute("aria-label", "Send message");
      composer.element.append(send);
      return { conversation, composer, send };
    };
    const main = chat(fixture.append('<div data-chat-pane="main" data-focused="false"></div>'));
    const pane = fixture.append('<div data-chat-pane="side" data-focused="true"></div>');
    const side = chat(pane);
    const own = source.startsWith("main") ? main : side;
    const control = source.endsWith("prompt")
      ? own.conversation.element.appendChild(document.createElement("button"))
      : own.send;
    control.focus();
    if (change === "disabled") control.disabled = true;
    else control.remove();
    await vi.waitFor(() => expect(document.activeElement).toBe(own.composer.button));
  });

  it("returns to the timeline instead of a control hidden under the composer", () => {
    using fixture = setup();
    const conversation = fixture.area("conversation", 1);
    const composer = fixture.area("composer", 2);
    const timeline = conversationScroller(200);
    timeline.style.scrollPaddingBottom = "100px";
    const covered = document.createElement("button");
    covered.style.cssText = "display: block; margin-top: 150px";
    const spacer = document.createElement("div");
    spacer.style.height = "400px";
    timeline.append(covered, spacer);
    conversation.element.append(timeline);
    covered.focus({ preventScroll: true });
    fixture.controller.move(1);
    expect(document.activeElement).toBe(composer.button);
    fixture.controller.move(-1);
    expect(document.activeElement).toBe(timeline);
  });

  it("falls back to the main content when the whole area disappears", async () => {
    using fixture = setup();
    const composer = fixture.area("composer", 2);
    const details = fixture.area("details", 3);
    details.button.focus();
    details.element.hidden = true;
    await vi.waitFor(() => expect(document.activeElement).toBe(composer.button));
  });

  it("waits for the active group rather than focusing another visible tool", () => {
    using fixture = setup();
    const panel = fixture.area("panel", 3);
    const other = document.createElement("div");
    other.setAttribute("data-right-panel-surface-content", "visible");
    other.append(document.createElement("button"));
    const selected = document.createElement("div");
    selected.setAttribute("data-right-panel-surface-content", "active");
    panel.element.append(other, selected);
    expect(fixture.controller.focus("panel")).toBe(false);
    const loaded = document.createElement("button");
    selected.append(loaded);
    expect(fixture.controller.focus("panel")).toBe(true);
    expect(document.activeElement).toBe(loaded);
  });

  it("leaves lost focus to a requested panel that is still loading", async () => {
    using _timers = fakeTimers();
    using fixture = setup();
    const composer = fixture.area("composer", 2);
    const panel = fixture.area("panel", 3);
    const surface = document.createElement("div");
    surface.dataset.rightPanelSurfaceContent = "";
    panel.element.append(surface);
    const visited = vi.fn();
    composer.button.addEventListener("focus", visited);

    panel.button.focus();
    fixture.controller.request({ area: "panel" });
    panel.button.remove();
    vi.advanceTimersByTime(100);
    expect(visited).not.toHaveBeenCalled();

    const loaded = document.createElement("button");
    surface.append(loaded);
    await vi.advanceTimersByTimeAsync(100);
    expect(document.activeElement).toBe(loaded);
  });

  it("recovers focus lost during a request once the request times out", async () => {
    using _timers = fakeTimers();
    using fixture = setup();
    const composer = fixture.area("composer", 2);
    const details = fixture.area("details", 3);

    details.button.focus();
    fixture.controller.request({ area: "panel" });
    details.button.remove();
    await vi.advanceTimersByTimeAsync(2100);

    expect(document.activeElement).not.toBe(document.body);
    expect([composer.element, details.element]).toContain(
      document.activeElement?.closest("[data-workspace-area]"),
    );
  });

  it("recovers focus lost during a request when a key press cancels the request", async () => {
    using _timers = fakeTimers();
    using fixture = setup();
    const composer = fixture.area("composer", 2);
    const details = fixture.area("details", 3);

    details.button.focus();
    fixture.controller.request({ area: "panel" });
    details.button.remove();
    await vi.advanceTimersByTimeAsync(100);
    expect(document.activeElement).toBe(document.body);
    document.body.dispatchEvent(new KeyboardEvent("keydown", { key: "a", bubbles: true }));
    await vi.advanceTimersByTimeAsync(2100);

    expect(document.activeElement).not.toBe(document.body);
    expect([composer.element, details.element]).toContain(
      document.activeElement?.closest("[data-workspace-area]"),
    );
  });

  it("waits for a requested area to mount", async () => {
    using fixture = setup();
    fixture.area("composer", 2);
    fixture.controller.request({ area: "pull-requests" });
    const list = fixture.area("pull-requests", 1);
    await vi.waitFor(() => expect(document.activeElement).toBe(list.button));
  });
});
