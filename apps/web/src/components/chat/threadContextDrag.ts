import type { EnvironmentId } from "@supaterm/contracts/baseSchemas";
import { type RefObject, useEffect, useEffectEvent, useSyncExternalStore } from "react";

import {
  commitPaneDrop,
  findPaneDropTarget,
  paneDropVerb,
  setPaneDropHover,
  type PaneDragPayload,
} from "../../chatPanes/paneDrop";
import type { ThreadContextDropRef } from "./threadContextDrop.logic";
import { msg, useMessages } from "gt-react";

export const THREAD_CONTEXT_DROP_EVENT = "supaterm-thread-context-drop";

export function useThreadContextDrop(
  targetRef: RefObject<EventTarget | null>,
  environmentId: EnvironmentId,
  targetKey: string,
  onDrop: (refs: ReadonlyArray<ThreadContextDropRef>, isActive: () => boolean) => void,
) {
  const handleDrop = useEffectEvent(onDrop);
  // oxlint-disable-next-line supaterm/no-unreasoned-state-sync -- subscribes the target element to thread-context drop events and marks old drops inactive
  useEffect(() => {
    const target = targetRef.current;
    if (!target) return;
    let active = true;
    const listener = (event: Event) =>
      handleDrop((event as CustomEvent<ReadonlyArray<ThreadContextDropRef>>).detail, () => active);
    target.addEventListener(THREAD_CONTEXT_DROP_EVENT, listener);
    return () => {
      active = false;
      target.removeEventListener(THREAD_CONTEXT_DROP_EVENT, listener);
    };
    // oxlint-disable-next-line react/exhaustive-effect-dependencies -- a new environment or draft target ends the previous drop's imports through isActive
  }, [environmentId, targetKey, targetRef]);
}

const DROP_TARGET_ATTRIBUTE = "data-thread-context-drop";
const DROP_OVER_ATTRIBUTE = "data-thread-context-over";

export interface ThreadContextDragLabel {
  readonly title: string;
  readonly count: number;
  readonly view?: Document;
  /** What a drop here does, when that is not adding the threads to a message. */
  readonly action?: string;
}
export interface ThreadContextDragGhost extends ThreadContextDragLabel {
  readonly x: number;
  readonly y: number;
  /** What releasing here would do, when the pointer is over a target. */
  readonly verb: string | null;
}

let ghost: ThreadContextDragGhost | null = null;
const listeners = new Set<() => void>();

function setGhost(next: ThreadContextDragGhost | null) {
  if (ghost === next) return;
  ghost = next;
  for (const listener of listeners) listener();
}

export function useThreadContextDragGhost(): ThreadContextDragGhost | null {
  const m = useMessages();
  const current = useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    () => ghost,
    () => null,
  );
  if (current === null) return null;
  const verb = current.action ?? (current.verb === null ? null : m(current.verb));
  return { ...current, verb };
}

let overTarget: HTMLElement | null = null;

export function findThreadContextDropTarget(element: Element | null) {
  const selector = `[${DROP_TARGET_ATTRIBUTE}]`;
  const target =
    element?.closest<HTMLElement>(selector) ??
    element?.closest("[data-chat-workspace-drop-target]")?.querySelector<HTMLElement>(selector) ??
    null;
  return { target };
}

function resolveDrop(point: { x: number; y: number }, payload: PaneDragPayload) {
  const element = document.elementFromPoint(point.x, point.y);
  if (payload.kind === "threads") {
    const direct = element?.closest<HTMLElement>(`[${DROP_TARGET_ATTRIBUTE}]`);
    if (direct) return { target: direct, pane: null };
  }
  const pane = findPaneDropTarget(point, payload, element);
  const target =
    payload.kind === "threads" && (!pane || pane.zone === "center")
      ? findThreadContextDropTarget(element).target
      : null;
  return { target, pane: target ? null : pane };
}

function markTarget(target: HTMLElement | null) {
  if (target === overTarget) return;
  overTarget?.removeAttribute(DROP_OVER_ATTRIBUTE);
  target?.setAttribute(DROP_OVER_ATTRIBUTE, "true");
  overTarget = target;
}

export function overThreadContextTarget(
  { target }: { target: HTMLElement | null },
  label: Omit<ThreadContextDragGhost, "verb"> | null,
) {
  markTarget(target);
  setGhost(label && { ...label, verb: target ? msg("Add as context") : null });
}

export function moveThreadContextDrag(
  point: { x: number; y: number },
  label: ThreadContextDragLabel,
  payload: PaneDragPayload,
) {
  const { target, pane: paneTarget } = resolveDrop(point, payload);
  markTarget(target);
  setPaneDropHover(paneTarget);
  const verb = target
    ? msg("Add as context")
    : paneTarget
      ? paneDropVerb(paneTarget.zone, payload)
      : null;
  setGhost({ x: point.x, y: point.y, ...label, verb });
}

export function endThreadContextDrag() {
  overTarget?.removeAttribute(DROP_OVER_ATTRIBUTE);
  overTarget = null;
  setPaneDropHover(null);
  setGhost(null);
}

export function dropThreadContext(
  point: { x: number; y: number },
  payload: PaneDragPayload,
): boolean {
  const { target, pane: paneTarget } = resolveDrop(point, payload);
  if (target && payload.kind === "threads" && payload.threads.length > 0) {
    target.dispatchEvent(new CustomEvent(THREAD_CONTEXT_DROP_EVENT, { detail: payload.threads }));
    return true;
  }

  return paneTarget !== null && commitPaneDrop(paneTarget, payload);
}

export function threadContextDropTargetProps(key = "true", title?: string) {
  return { [DROP_TARGET_ATTRIBUTE]: key, "data-message-destination": title } as const;
}
