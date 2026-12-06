import { describe, expect, it, vi } from "vite-plus/test";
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

  it("returns a finished timeline prompt's focus to the composer of its own pane", async () => {
    using fixture = setup();
    const pane = (id: string, focused: boolean) =>
      fixture.append(`<div data-chat-pane="${id}" data-focused="${focused}"></div>`);
    const left = pane("left", false);
    const right = pane("right", true);
    const leftConversation = fixture.area("conversation", 1, left);
    const leftComposer = fixture.area("composer", 2, left);
    fixture.area("conversation", 1, right);
    fixture.area("composer", 2, right);
    const control = document.createElement("button");
    control.textContent = "Submit";
    leftConversation.element.append(control);
    control.focus();
    control.disabled = true;
    await vi.waitFor(() => expect(document.activeElement).toBe(leftComposer.button));
  });

  it("falls back to the main content when the whole area disappears", async () => {
    using fixture = setup();
    const composer = fixture.area("composer", 2);
    const details = fixture.area("details", 3);
    details.button.focus();
    details.element.hidden = true;
    await vi.waitFor(() => expect(document.activeElement).toBe(composer.button));
  });

  it("waits for a requested area to mount", async () => {
    using fixture = setup();
    fixture.area("composer", 2);
    fixture.controller.request({ area: "pull-requests" });
    const list = fixture.area("pull-requests", 1);
    await vi.waitFor(() => expect(document.activeElement).toBe(list.button));
  });
});
