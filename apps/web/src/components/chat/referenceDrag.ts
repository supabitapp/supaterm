import { contextMenuSourceOf, openContextMenuFromKeyboard } from "../../contextMenuSource";
import { readLocalApi } from "../../localApi";
import type { MouseEvent as ReactMouseEvent } from "react";
import { EnvironmentId, ThreadId } from "@supaterm/contracts/baseSchemas";
import { PullRequestContextMetadata } from "@supaterm/contracts/composerContext";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { type RefObject, useEffect, useEffectEvent } from "react";

import { randomUUID } from "~/lib/utils";
import { eventDocument, isElementOfAnyWindow } from "~/lib/ownerWindow";

import { COMPOSER_MENTION_DRAG_TYPE, FILE_ENVIRONMENT_TYPE } from "./composerMentionDrag";
import {
  THREAD_CONTEXT_DROP_EVENT,
  endThreadContextDrag,
  findThreadContextDropTarget,
  overThreadContextTarget,
  type ThreadContextDragLabel,
} from "./threadContextDrag";

const DraggedReference = Schema.Union([
  Schema.Struct({
    type: Schema.Literal("thread"),
    environmentId: EnvironmentId,
    threadId: ThreadId,
    title: Schema.String,
  }),
  Schema.Struct({
    type: Schema.Literal("pull-request"),
    pullRequest: PullRequestContextMetadata,
  }),
  Schema.Struct({ type: Schema.Literal("link"), url: Schema.String, title: Schema.String }),
  Schema.Struct({
    type: Schema.Literal("file"),
    workspaceRoot: Schema.optional(Schema.String),
    environmentId: Schema.NullOr(EnvironmentId),
    path: Schema.String,
  }),
  Schema.Struct({
    type: Schema.Literal("mention"),
    workspaceRoot: Schema.optional(Schema.String),
    text: Schema.String,
    environmentId: Schema.NullOr(EnvironmentId),
  }),
]);
export type DraggedReference = typeof DraggedReference.Type;

const decodeEnvironment = Schema.decodeUnknownOption(EnvironmentId);

const REFERENCE_DRAG_TYPE = "application/x-supaterm-reference";
const REFERENCE_ATTRIBUTE = "data-drag-reference";
const REFERENCE_DROP_EVENT = "supaterm-reference-drop";

const ReferenceJson = Schema.fromJsonString(DraggedReference);
const decodeReference = Schema.decodeUnknownOption(ReferenceJson);
const encodeReference = Schema.encodeSync(ReferenceJson);

export function referenceDragProps(reference: DraggedReference) {
  return { draggable: true, [REFERENCE_ATTRIBUTE]: encodeReference(reference) } as const;
}

function referenceFromUrl(url: string, title: string): DraggedReference | null {
  return /^https?:\/\//iu.test(url) && URL.canParse(url) ? { type: "link", url, title } : null;
}

const mentionTitle = (text: string) =>
  [...text.matchAll(/\[((?:\\.|[^\]\\])*)\]\(/g)]
    .map(([, name]) => name!.replace(/\\(.)/g, "$1"))
    .join(", ") || text;

function referenceTitle(reference: DraggedReference): string {
  switch (reference.type) {
    case "thread":
      return reference.title;
    case "pull-request":
      return `#${reference.pullRequest.number} ${reference.pullRequest.title}`;
    case "link":
      return reference.title || reference.url;
    case "file":
      return reference.path.slice(reference.path.lastIndexOf("/") + 1) || reference.path;
    case "mention":
      return mentionTitle(reference.text);
  }
}

function referenceOfElement(element: Element): DraggedReference | null {
  const written = element.getAttribute(REFERENCE_ATTRIBUTE);
  if (written !== null) return Option.getOrNull(decodeReference(written));
  const href = element.getAttribute("href");
  return href === null ? null : referenceFromUrl(href, element.textContent.trim());
}

const dragLabel = (reference: DraggedReference): ThreadContextDragLabel => ({
  title: referenceTitle(reference),
  count: 1,
});

let nativeDrag: { reference: DraggedReference; source: Document; token: string } | null = null;

const EMPTY_IMAGE = "data:image/gif;base64,R0lGODlhAQABAAAAACH5BAEKAAEALAAAAAABAAEAAAICTAEAOw==";

const carriesReference = (transfer: DataTransfer) =>
  nativeDrag !== null && transfer.types.includes(REFERENCE_DRAG_TYPE);

function scopedReference(
  source: EventTarget | null,
  reference: DraggedReference,
): DraggedReference {
  if ((reference.type !== "file" && reference.type !== "mention") || !isElementOfAnyWindow(source))
    return reference;
  const workspaceRoot = source.closest<HTMLElement>("[data-reference-workspace]")?.dataset
    .referenceWorkspace;
  return workspaceRoot ? { ...reference, workspaceRoot } : reference;
}

function dropReference(element: Element, reference: DraggedReference): boolean {
  const { target } = findThreadContextDropTarget(element);
  if (reference.type === "thread") {
    target?.dispatchEvent(new CustomEvent(THREAD_CONTEXT_DROP_EVENT, { detail: [reference] }));
  } else {
    target?.dispatchEvent(new CustomEvent(REFERENCE_DROP_EVENT, { detail: reference }));
  }
  return target !== null;
}

export function startReferenceDrag(view: Document): () => void {
  let dragging = false;
  const emptyImage = view.createElement("img");
  emptyImage.src = EMPTY_IMAGE;
  const end = () => {
    if (!dragging) return;
    dragging = false;
    endThreadContextDrag();
  };
  const onDragEnd = () => {
    if (nativeDrag?.source === view) nativeDrag = null;
    end();
  };
  const onDragStart = (event: DragEvent) => {
    onDragEnd();
    if (event.defaultPrevented || !event.dataTransfer || !isElementOfAnyWindow(event.target)) {
      return;
    }
    const mention = event.dataTransfer.getData(COMPOSER_MENTION_DRAG_TYPE);
    if (event.target.closest('[contenteditable="true"]')) return;
    const selection = view.getSelection();
    if (selection && !selection.isCollapsed && selection.containsNode(event.target, true)) return;
    const element = event.target.closest(`[${REFERENCE_ATTRIBUTE}], a[href]`);
    const reference: DraggedReference | null = mention
      ? {
          type: "mention",
          text: mention,
          environmentId: Option.getOrNull(
            decodeEnvironment(event.dataTransfer.getData(FILE_ENVIRONMENT_TYPE)),
          ),
        }
      : element === null
        ? null
        : referenceOfElement(element);
    if (reference === null) return;
    nativeDrag = {
      reference: scopedReference(event.target, reference),
      source: view,
      token: randomUUID(),
    };
    event.dataTransfer.setData(REFERENCE_DRAG_TYPE, nativeDrag.token);
    if (!event.dataTransfer.types.includes("text/uri-list")) {
      event.dataTransfer.setData("text/plain", referenceTitle(reference));
    }
    event.dataTransfer.setDragImage(emptyImage, 0, 0);
  };
  const onDragOver = (event: DragEvent) => {
    const { dataTransfer } = event;
    if (dataTransfer === null || !isElementOfAnyWindow(event.target)) return;
    if (!carriesReference(dataTransfer)) return;
    dragging = true;
    const found = findThreadContextDropTarget(event.target);
    overThreadContextTarget(
      found,
      nativeDrag && {
        ...dragLabel(nativeDrag.reference),
        x: event.clientX,
        y: event.clientY,
        view,
      },
    );
    if (found.target === null) return;
    event.preventDefault();
    event.stopPropagation();
    dataTransfer.dropEffect = dataTransfer.effectAllowed === "move" ? "move" : "copy";
  };
  const onDragLeave = (event: DragEvent) => {
    if (event.relatedTarget === null) end();
  };
  const onDrop = (event: DragEvent) => {
    end();
    const { dataTransfer } = event;
    if (dataTransfer === null || !carriesReference(dataTransfer)) return;
    if (!isElementOfAnyWindow(event.target)) return;
    if (!nativeDrag || nativeDrag.token !== dataTransfer.getData(REFERENCE_DRAG_TYPE)) return;
    const { reference } = nativeDrag;
    nativeDrag = null;
    if (findThreadContextDropTarget(event.target).target === null) return;
    event.preventDefault();
    event.stopPropagation();
    dropReference(event.target, reference);
  };
  view.addEventListener("dragstart", onDragStart);
  view.addEventListener("dragover", onDragOver, true);
  view.addEventListener("dragleave", onDragLeave, true);
  view.addEventListener("drop", onDrop, true);
  view.addEventListener("dragend", onDragEnd, true);
  return () => {
    onDragEnd();
    view.removeEventListener("dragstart", onDragStart);
    view.removeEventListener("dragover", onDragOver, true);
    view.removeEventListener("dragleave", onDragLeave, true);
    view.removeEventListener("drop", onDrop, true);
    view.removeEventListener("dragend", onDragEnd, true);
  };
}

export function followPointerReferenceDrag(
  event: Event,
  reference: DraggedReference,
): (cancelled: boolean) => boolean {
  const view = eventDocument(event);
  const scoped = scopedReference(event.target, reference);
  const label = { ...dragLabel(reference), view };
  const strip = isElementOfAnyWindow(event.target)
    ? event.target.closest("[data-right-panel-tab-list]")
    : null;
  let point: { x: number; y: number } | null = null;
  const onMove = (move: PointerEvent) => {
    point = { x: move.clientX, y: move.clientY };
    const over = view.elementFromPoint(point.x, point.y);
    const found = findThreadContextDropTarget(over);
    if (found.target !== null) {
      overThreadContextTarget(found, { ...point, ...label });
    } else if (strip === null || !strip.contains(over)) {
      overThreadContextTarget({ target: null }, { ...point, ...label });
    } else {
      endThreadContextDrag();
    }
  };
  view.addEventListener("pointermove", onMove, true);
  return (cancelled) => {
    view.removeEventListener("pointermove", onMove, true);
    endThreadContextDrag();
    const over = point === null ? null : view.elementFromPoint(point.x, point.y);
    return !cancelled && over !== null && dropReference(over, scoped);
  };
}

export function followPointerFileDrag(
  event: Event,
  reference: Extract<DraggedReference, { type: "file" }>,
  onLeave: () => void,
) {
  const view = eventDocument(event);
  const drag = followPointerReferenceDrag(event, reference);
  const listening = new AbortController();
  const options = { capture: true, signal: listening.signal };
  const end = (cancelled: boolean) => {
    listening.abort();
    drag(cancelled);
  };
  const onMove = (move: PointerEvent) => {
    const { innerWidth, innerHeight } = view.defaultView ?? window;
    const { clientX: x, clientY: y } = move;
    if (x >= 0 && y >= 0 && x < innerWidth && y < innerHeight) return;
    end(true);
    onLeave();
  };
  const onUp = () => {
    end(false);
    const stopClick = (click: MouseEvent) => {
      click.preventDefault();
      click.stopPropagation();
    };
    view.addEventListener("click", stopClick, { capture: true, once: true });
    window.setTimeout(() => view.removeEventListener("click", stopClick, true));
  };
  const onKey = (key: KeyboardEvent) => {
    if (key.key !== "Escape") return;
    key.preventDefault();
    key.stopPropagation();
    end(true);
  };
  const selection = view.getSelection();
  if (
    isElementOfAnyWindow(event.target) &&
    selection &&
    event.target.contains(selection.anchorNode)
  ) {
    selection.removeAllRanges();
  }
  view.addEventListener("selectstart", (start) => start.preventDefault(), options);
  view.addEventListener("pointermove", onMove, options);
  view.addEventListener("pointerup", onUp, options);
  view.addEventListener("pointercancel", () => end(true), options);
  view.addEventListener("keydown", onKey, options);
}

export function useReferenceDrop(
  targetRef: RefObject<EventTarget | null>,
  onDrop: (reference: DraggedReference) => void,
) {
  const handleDrop = useEffectEvent(onDrop);
  // oxlint-disable-next-line supaterm/no-unreasoned-state-sync -- subscribes the composer to references dropped on its chat
  useEffect(() => {
    const target = targetRef.current;
    if (!target) return;
    const listener = (event: Event) => handleDrop((event as CustomEvent<DraggedReference>).detail);
    target.addEventListener(REFERENCE_DROP_EVENT, listener);
    return () => target.removeEventListener(REFERENCE_DROP_EVENT, listener);
  }, [targetRef]);
}

export function messageDestination(source: Element) {
  const doc = source.ownerDocument;
  const local = source.closest("[data-reference-workspace]");
  const selector = "[data-thread-context-drop]";
  const forms = doc.querySelectorAll<HTMLElement>(selector);
  const target =
    local?.querySelector<HTMLElement>(selector) ??
    doc.querySelector<HTMLElement>(
      '[data-chat-pane][data-focused="true"] [data-thread-context-drop]',
    ) ??
    (forms.length === 1 ? forms[0] : null);
  if (!target) return null;
  const key = target.dataset.threadContextDrop;
  const title = forms.length > 1 ? target.dataset.messageDestination : undefined;
  return {
    title,
    menuItem: (label: string) => ({
      id: "add-to-message" as const,
      label,
      ...(title ? { detail: title } : {}),
    }),
    add: (reference: DraggedReference) =>
      target.isConnected &&
      target.dataset.threadContextDrop === key &&
      dropReference(target, scopedReference(source, reference)),
  };
}

export function referenceActions(reference: DraggedReference, label: string) {
  return {
    ...referenceDragProps(reference),
    onKeyDown: openContextMenuFromKeyboard,
    onContextMenu: (event: ReactMouseEvent) => {
      const destination = messageDestination(event.currentTarget);
      const api = readLocalApi();
      if (!destination || !api) return;
      event.preventDefault();
      event.stopPropagation();
      void api.contextMenu
        .show(
          [destination.menuItem(label)],
          { x: event.clientX, y: event.clientY },
          contextMenuSourceOf(event),
        )
        .then((id) => {
          if (id === "add-to-message") destination.add(reference);
        });
    },
  };
}
