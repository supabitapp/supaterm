import type { ContextMenuItem, ContextMenuSource } from "@supaterm/contracts/ipc";
import {
  Archive,
  Check,
  ChevronRight,
  CircleCheck,
  Clock,
  Columns,
  Copy,
  ExternalLink,
  Folder,
  FolderPlus,
  FolderTree,
  GitBranch,
  Globe,
  Hash,
  iconSvgElements,
  type IconNode,
  ListTree,
  MailUnread,
  MessageSquare,
  MessageSquarePlus,
  Monitor,
  MessageSquareText,
  Pencil,
  PictureInPicture,
  Pin,
  PinOff,
  RefreshCw,
  Settings,
  ShipWheel,
  Smartphone,
  TextSearch,
  Timer,
  Trash,
  Unlink,
} from "@supaterm/icons/nodes";
import { msg, type M, mSource } from "gt-react";
import { watchBack } from "./components/ui/open-popups";
import { trackSafePolygon, type SafePolygonSide } from "./lib/safePolygon";
import { windowControlsOverlayHeight } from "./lib/windowControlsOverlay";
import { lastInputThreadPopout, onInputWindowChange } from "./threadPopoutStore";

const SVG_NS = "http://www.w3.org/2000/svg";

// Keys are the `icon` names callers put on context menu items; desktop maps the same
// names to native symbols.
const ICONS: Readonly<Record<string, IconNode>> = {
  archive: Archive,
  check: Check,
  timer: Timer,
  "chevron-right": ChevronRight,
  "columns-2": Columns,
  "circle-check": CircleCheck,
  clock: Clock,
  pencil: Pencil,
  copy: Copy,
  folder: Folder,
  "folder-plus": FolderPlus,
  "git-branch": GitBranch,
  hash: Hash,
  "list-tree": ListTree,
  "mail-open": MailUnread,
  globe: Globe,
  "message-square": MessageSquare,
  "monitor-up": Monitor,
  "message-square-plus": MessageSquarePlus,
  "message-square-text": MessageSquareText,
  pin: Pin,
  "pin-off": PinOff,
  "refresh-cw": RefreshCw,
  settings: Settings,
  "ship-wheel": ShipWheel,
  smartphone: Smartphone,
  "square-arrow-down-left": PictureInPicture,
  "square-arrow-out-up-right": ExternalLink,
  "folder-tree": FolderTree,
  "text-search": TextSearch,
  trash: Trash,
  ungroup: Unlink,
};

function createIconElement(name: string, tone: "neutral" | "destructive"): SVGSVGElement | null {
  const node = ICONS[name];
  if (!node || typeof document.createElementNS !== "function") {
    return null;
  }
  const svg = document.createElementNS(SVG_NS, "svg");
  svg.setAttribute("aria-hidden", "true");
  svg.setAttribute("xmlns", SVG_NS);
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("fill", "currentColor");
  svg.setAttribute("stroke", "none");
  svg.setAttribute(
    "class",
    tone === "destructive"
      ? "size-4.5 shrink-0 sm:size-4"
      : "size-4.5 shrink-0 text-muted-foreground sm:size-4",
  );
  svg.innerHTML = iconSvgElements(node);
  return svg;
}

function clampMenuPosition(
  menu: HTMLDivElement,
  preferredLeft: number,
  preferredTop: number,
  view: Window,
  openUpwardWhenCramped = false,
) {
  const rect = menu.getBoundingClientRect();
  if (openUpwardWhenCramped && preferredTop + rect.height > view.innerHeight - 4) {
    preferredTop -= rect.height;
  }
  const left = Math.min(Math.max(4, preferredLeft), Math.max(4, view.innerWidth - rect.width - 4));
  // Windows and Linux draw the window buttons over the page, whatever the menu's z-index.
  const minTop = windowControlsOverlayHeight(view) + 4;
  const top = Math.min(
    Math.max(minTop, preferredTop),
    Math.max(minTop, view.innerHeight - rect.height - 4),
  );
  menu.style.left = `${left}px`;
  menu.style.top = `${top}px`;
}

function isNodeWithinMenuStack(target: EventTarget | null, menuStack: readonly HTMLDivElement[]) {
  // Not `instanceof Node`: a thread pop-out's own nodes belong to its window.
  if (typeof Node !== "undefined" && target !== null && "nodeType" in target) {
    return menuStack.some((menu) => menu.contains(target as Node));
  }
  if (!target || typeof target !== "object") {
    return false;
  }

  let current: unknown = target;
  while (current && typeof current === "object") {
    if (menuStack.includes(current as HTMLDivElement)) {
      return true;
    }
    current = (current as { parent?: unknown }).parent;
  }
  return false;
}

function resolveSubmenuSide(trigger: HTMLElement, submenu: HTMLElement): SafePolygonSide {
  const triggerRect = trigger.getBoundingClientRect();
  const submenuRect = submenu.getBoundingClientRect();
  return submenuRect.left + submenuRect.width / 2 < triggerRect.left + triggerRect.width / 2
    ? "left"
    : "right";
}

interface SubmenuSafePolygon {
  readonly trigger: HTMLButtonElement;
  pendingAction: (() => void) | null;
  stop: () => void;
}

let activeContextMenuDismiss: ((restoreFocus?: boolean) => void) | null = null;

export function isContextMenuOpen(): boolean {
  return activeContextMenuDismiss !== null;
}

export function dismissContextMenu(restoreFocus = true): void {
  activeContextMenuDismiss?.(restoreFocus);
  activeContextMenuDismiss = null;
}

export function showContextMenuFallback<T extends string>(
  items: readonly ContextMenuItem<T>[],
  position?: { x: number; y: number },
  source?: ContextMenuSource,
  m: M = mSource,
  minWidth?: number,
): Promise<T | null> {
  dismissContextMenu();
  return new Promise<T | null>((resolve) => {
    // A thread pop-out's chat runs in this page, so the globals name the main window.
    const popout = lastInputThreadPopout();
    const view = popout?.window ?? window;
    const ownerDocument = popout?.window.document ?? document;
    let focusedElement = ownerDocument.activeElement;
    while (focusedElement?.shadowRoot?.activeElement) {
      focusedElement = focusedElement.shadowRoot.activeElement;
    }
    // Not `instanceof HTMLElement`: markup parsed in a pop-out belongs to its window.
    const previouslyFocusedElement =
      focusedElement !== null && "focus" in focusedElement ? (focusedElement as HTMLElement) : null;
    // The button that opened this menu reports it open and names it, like the app's other menus.
    const menuButton =
      previouslyFocusedElement?.getAttribute("aria-haspopup") === "menu"
        ? previouslyFocusedElement
        : null;
    const menuStack: HTMLDivElement[] = [];
    const submenuTriggerStack: Array<HTMLButtonElement | undefined> = [];
    const backWatchStack: Array<() => void> = [];
    const safePolygonByLevel: Array<SubmenuSafePolygon | undefined> = [];
    let isDisposed = false;
    let canDismissFromPointer = false;

    const stopSafePolygonFromLevel = (minLevel: number) => {
      for (let index = minLevel; index < safePolygonByLevel.length; index += 1) {
        const guard = safePolygonByLevel[index];
        if (!guard) continue;
        safePolygonByLevel[index] = undefined;
        guard.stop();
      }
      safePolygonByLevel.length = Math.min(safePolygonByLevel.length, minLevel);
    };

    const dismiss = (restoreFocus = true) => cleanup(null, restoreFocus);

    const cleanup = (result: T | null, restoreFocus = true) => {
      if (isDisposed) {
        return;
      }
      isDisposed = true;
      for (const stopWatchingBack of backWatchStack) stopWatchingBack();
      stopSafePolygonFromLevel(0);
      if (activeContextMenuDismiss === dismiss) {
        activeContextMenuDismiss = null;
      }
      ownerDocument.removeEventListener("keydown", onKeyDown, true);
      ownerDocument.removeEventListener("pointerdown", onPointerDown, true);
      ownerDocument.removeEventListener("contextmenu", onContextMenu, true);
      ownerDocument.removeEventListener("focusin", onFocusIn);
      view.removeEventListener("blur", onWindowBlur);
      stopWatchingInputWindow();
      menuButton?.setAttribute("aria-expanded", "false");
      const shouldRestoreFocus =
        restoreFocus && isNodeWithinMenuStack(ownerDocument.activeElement, menuStack);
      for (const menu of menuStack) {
        menu.remove();
      }
      if (shouldRestoreFocus && previouslyFocusedElement?.isConnected) {
        previouslyFocusedElement.focus({ preventScroll: true });
      }
      resolve(result);
    };

    const onKeyDown = (event: KeyboardEvent) => {
      if (
        event.defaultPrevented ||
        event.isComposing ||
        event.altKey ||
        event.ctrlKey ||
        event.metaKey
      )
        return;
      const level = menuStack.findIndex((menu) =>
        isNodeWithinMenuStack(ownerDocument.activeElement, [menu]),
      );
      if (level < 0) return;
      const menu = menuStack[level]!;
      const buttons = [...menu.querySelectorAll<HTMLButtonElement>("button")].filter(
        (button) => !button.disabled,
      );
      const index = buttons.indexOf(ownerDocument.activeElement as HTMLButtonElement);
      let target: HTMLButtonElement | undefined;
      switch (event.key) {
        case "ArrowDown":
          target = buttons[(index + 1) % buttons.length];
          break;
        case "ArrowUp":
          target =
            buttons[(index < 0 ? buttons.length - 1 : index - 1 + buttons.length) % buttons.length];
          break;
        case "Home":
          target = buttons[0];
          break;
        case "End":
          target = buttons.at(-1);
          break;
        case "ArrowRight":
          if (buttons[index]?.getAttribute("aria-haspopup") !== "menu") return;
          buttons[index]?.click();
          break;
        case " ":
        case "Enter":
          if (event.repeat) break;
          // Keyboard activation must not depend on the opening pointer gesture's frame.
          canDismissFromPointer = true;
          buttons[index]?.click();
          break;
        case "ArrowLeft":
          if (level === 0) return;
        // Fall through to cancel this submenu only.
        case "Escape":
          if (event.key === "Escape" && event.repeat) break;
          closeMenu(level);
          break;
        case "Tab":
          // Tab closes the menu and continues from the element that opened it.
          cleanup(null);
          return;
        default:
          return;
      }
      stopSafePolygonFromLevel(0);
      event.preventDefault();
      event.stopPropagation();
      if (target && target !== submenuTriggerStack[level + 1]) closeMenusFromLevel(level + 1);
      target?.focus({ preventScroll: true });
      target?.scrollIntoView({ block: "nearest" });
    };

    const onFocusIn = (event: FocusEvent) => {
      if (!isNodeWithinMenuStack(event.target, menuStack)) cleanup(null, false);
    };
    const onWindowBlur = () => cleanup(null, false);

    const onPointerDown = (event: PointerEvent) => {
      if (!canDismissFromPointer || isNodeWithinMenuStack(event.target, menuStack)) {
        return;
      }
      cleanup(null);
    };

    const onContextMenu = (event: MouseEvent) => {
      if (isNodeWithinMenuStack(event.target, menuStack)) {
        event.preventDefault();
        return;
      }
      if (!canDismissFromPointer) return;
      event.preventDefault();
      cleanup(null);
    };

    const closeMenusFromLevel = (level: number) => {
      stopSafePolygonFromLevel(Math.max(0, level - 1));
      if (
        level > 0 &&
        menuStack.length > level &&
        isNodeWithinMenuStack(ownerDocument.activeElement, menuStack.slice(level))
      ) {
        menuStack[level - 1]?.focus({ preventScroll: true });
      }
      while (menuStack.length > level) {
        submenuTriggerStack.pop()?.setAttribute("aria-expanded", "false");
        backWatchStack.pop()?.();
        menuStack.pop()?.remove();
      }
    };

    const closeMenu = (level: number) => {
      const parent = submenuTriggerStack[level];
      if (parent) {
        parent.focus({ preventScroll: true });
        closeMenusFromLevel(level);
      } else cleanup(null);
    };

    const openMenu = (
      entries: readonly ContextMenuItem<T>[],
      preferredLeft: number,
      preferredTop: number,
      level: number,
      parentTrigger?: HTMLButtonElement,
    ) => {
      closeMenusFromLevel(level);

      const menu = document.createElement("div");
      menu.className =
        "dropdown-glass fixed z-[10000] min-w-32 max-w-sm overflow-hidden rounded-lg bg-clip-padding text-popover-foreground outline-none [-webkit-app-region:no-drag]";
      menu.style.cssText =
        "position:fixed;z-index:10000;min-width:8rem;max-width:min(24rem, calc(100vw - 0.5rem));overflow:hidden;border-radius:var(--radius-lg);background-clip:padding-box;color:var(--contrast-popover-foreground);outline:none;pointer-events:auto;";
      if (level === 0 && minWidth !== undefined) {
        menu.style.minWidth = `min(${minWidth}px, calc(100vw - 0.5rem))`;
      }
      menu.style.left = `${preferredLeft}px`;
      menu.style.top = `${preferredTop}px`;
      menu.dataset.level = String(level);
      menu.dataset.contextMenu = "true";
      menu.setAttribute("role", "menu");
      menu.setAttribute(
        "aria-label",
        parentTrigger?.textContent ??
          menuButton?.getAttribute("aria-label") ??
          m(msg("Context menu")),
      );
      menu.tabIndex = -1;

      const inner = document.createElement("div");
      inner.className = "min-w-0 max-w-sm overflow-y-auto overflow-x-hidden p-1";
      inner.style.cssText =
        "max-height:calc(100vh - 0.5rem - var(--native-titlebar-height, 0px));min-width:0;max-width:24rem;overflow-x:hidden;overflow-y:auto;padding:0.25rem;";

      for (const item of entries) {
        if (item.separatorBefore === true && inner.children.length > 0) {
          const separator = document.createElement("div");
          separator.className = "mx-2 my-1 h-px bg-border";
          separator.style.cssText =
            "height:1px;margin:0.25rem 0.5rem;background:var(--contrast-border);";
          separator.dataset.contextMenuSeparator = "true";
          separator.setAttribute("role", "separator");
          inner.appendChild(separator);
        }

        if (item.header === true) {
          const header = document.createElement("div");
          header.className = "px-2 py-1.5 font-medium text-muted-foreground text-xs";
          header.textContent = item.label;
          inner.appendChild(header);
          continue;
        }

        const hasChildren = Array.isArray(item.children) && item.children.length > 0;
        const isLeafDestructive =
          !hasChildren && (item.destructive === true || item.id === ("delete" as T));

        const button = document.createElement("button");
        button.type = "button";
        const isDisabled = item.disabled === true;
        button.disabled = isDisabled;
        button.tabIndex = -1;
        button.setAttribute("role", "menuitem");
        button.setAttribute("aria-disabled", String(isDisabled));
        const rowBase =
          "flex w-full cursor-default select-none items-center gap-2 rounded-sm px-2 py-1 text-left outline-none transition-colors sm:min-h-7 sm:text-sm min-h-8 text-base forced-colors:focus:outline-2 forced-colors:focus:outline-solid forced-colors:focus:-outline-offset-2";
        button.className = isDisabled
          ? `${rowBase} pointer-events-none cursor-not-allowed text-muted-foreground opacity-64`
          : isLeafDestructive
            ? `${rowBase} text-destructive-foreground hover:bg-destructive/10 hover:text-destructive-foreground`
            : `${rowBase} text-foreground hover:bg-accent hover:text-accent-foreground`;
        button.style.cssText =
          "display:flex;width:100%;min-height:1.75rem;align-items:center;gap:0.5rem;border:0;border-radius:var(--radius-sm);background:transparent;padding:0.25rem 0.5rem;color:var(--contrast-foreground);font-family:var(--font-sans,system-ui,sans-serif);font-size:0.875rem;line-height:1.25rem;text-align:left;cursor:default;";
        if (isLeafDestructive) {
          button.style.color = "var(--destructive-foreground)";
        }
        if (isDisabled) {
          button.style.color = "var(--contrast-muted-foreground)";
          button.style.opacity = "0.64";
          button.style.pointerEvents = "none";
        }

        if (typeof item.checked === "boolean") {
          button.setAttribute("role", "menuitemradio");
          button.setAttribute("aria-checked", item.checked ? "true" : "false");
          const check = item.checked ? createIconElement("check", "neutral") : null;
          if (check) {
            button.appendChild(check);
          } else {
            const spacer = document.createElement("span");
            spacer.className = "size-4.5 shrink-0 sm:size-4";
            spacer.style.cssText = "display:inline-block;width:1rem;height:1rem;flex-shrink:0;";
            spacer.setAttribute("aria-hidden", "true");
            button.appendChild(spacer);
          }
        } else if (typeof item.iconImage === "string") {
          const image = document.createElement("img");
          image.src = item.iconImage;
          image.alt = "";
          image.className = "size-4.5 shrink-0 sm:size-4";
          button.appendChild(image);
        } else if (typeof item.icon === "string") {
          const icon = createIconElement(item.icon, isLeafDestructive ? "destructive" : "neutral");
          if (icon) {
            button.appendChild(icon);
          }
        }

        const label = document.createElement("span");
        label.className = "min-w-0 flex-1 truncate";
        label.textContent = item.label;
        button.appendChild(label);

        if (item.detail) {
          // The comma gives screen readers a pause between label and detail.
          button.setAttribute("aria-label", `${item.label}, ${item.detail}`);
          const detail = document.createElement("span");
          detail.className = "ms-auto shrink-0 ps-4 text-secondary-label tabular-nums";
          detail.style.cssText =
            "margin-inline-start:auto;flex-shrink:0;padding-inline-start:1rem;color:var(--contrast-secondary-label);font-variant-numeric:tabular-nums;";
          detail.textContent = item.detail;
          button.appendChild(detail);
        }

        if (hasChildren) {
          button.setAttribute("aria-haspopup", "menu");
          button.setAttribute("aria-expanded", "false");
          const chevron = createIconElement("chevron-right", "neutral");
          if (chevron) {
            chevron.setAttribute(
              "class",
              "-me-0.5 ms-auto size-4.5 shrink-0 text-muted-foreground opacity-80 sm:size-4",
            );
            chevron.setAttribute("aria-hidden", "true");
            chevron.dataset.contextMenuChevron = "true";
            button.appendChild(chevron);
          }
        }

        if (!isDisabled) {
          let isHovered = false;
          let isFocused = false;
          const updateHighlight = () => {
            const isHighlighted = isHovered || isFocused;
            button.style.background = isHighlighted
              ? isLeafDestructive
                ? "color-mix(in srgb, var(--destructive) 10%, transparent)"
                : "var(--accent)"
              : "transparent";
            button.style.color = isHighlighted
              ? isLeafDestructive
                ? "var(--destructive-foreground)"
                : "var(--contrast-accent-foreground)"
              : isLeafDestructive
                ? "var(--destructive-foreground)"
                : "var(--contrast-foreground)";
          };
          const openSubmenu = (focusFirstItem = false) => {
            if (submenuTriggerStack[level + 1] !== button || !menuStack[level + 1]) {
              const rect = button.getBoundingClientRect();
              const nextLeft = rect.right + 4;
              const nextTop = rect.top;
              openMenu(item.children!, nextLeft, nextTop, level + 1, button);
              button.setAttribute("aria-expanded", "true");
            }

            const childMenu = menuStack[level + 1];
            if (!childMenu) {
              return;
            }
            if (focusFirstItem) {
              [...childMenu.querySelectorAll<HTMLButtonElement>("button")]
                .find((childButton) => !childButton.disabled)
                ?.focus();
            }
          };
          const activateHover = () => {
            button.focus({ preventScroll: true });
            isHovered = true;
            updateHighlight();
            if (hasChildren) {
              openSubmenu();
            } else {
              closeMenusFromLevel(level + 1);
            }
          };
          // Not mouseenter: Chromium also sends that when a menu opens under a still pointer, and
          // taking focus then would let Enter run an item the user never chose.
          button.addEventListener("mousemove", () => {
            if (isHovered && isFocused) return;
            const guard = safePolygonByLevel[level];
            if (guard) {
              if (guard.trigger === button) {
                stopSafePolygonFromLevel(level);
                button.focus({ preventScroll: true });
                isHovered = true;
                updateHighlight();
              } else {
                guard.pendingAction = activateHover;
              }
              return;
            }
            activateHover();
          });
          button.addEventListener("mouseleave", (event) => {
            isHovered = false;
            updateHighlight();
            const activeGuard = safePolygonByLevel[level];
            if (activeGuard) {
              if (activeGuard.pendingAction === activateHover) {
                activeGuard.pendingAction = isNodeWithinMenuStack(event.relatedTarget, [menu])
                  ? () => closeMenusFromLevel(level + 1)
                  : null;
              }
              return;
            }
            if (hasChildren && submenuTriggerStack[level + 1] === button) {
              const submenu = menuStack[level + 1];
              if (!submenu || isNodeWithinMenuStack(event.relatedTarget, [submenu])) {
                return;
              }
              const guard: SubmenuSafePolygon = {
                trigger: button,
                pendingAction: isNodeWithinMenuStack(event.relatedTarget, [menu])
                  ? () => closeMenusFromLevel(level + 1)
                  : null,
                stop: () => {},
              };
              safePolygonByLevel[level] = guard;
              const tracker = trackSafePolygon({
                reference: button,
                floating: submenu,
                side: resolveSubmenuSide(button, submenu),
                origin: { x: event.clientX, y: event.clientY },
                leaveEvent: {
                  type: event.type,
                  clientX: event.clientX,
                  clientY: event.clientY,
                  target: event.target,
                  relatedTarget: event.relatedTarget,
                },
                hasOpenChild: () => menuStack.length > level + 2,
                onLand() {
                  if (safePolygonByLevel[level] === guard) {
                    safePolygonByLevel[level] = undefined;
                  }
                },
                onClose() {
                  if (safePolygonByLevel[level] !== guard) return;
                  safePolygonByLevel[level] = undefined;
                  const nextAction = guard.pendingAction;
                  if (nextAction) {
                    nextAction();
                  } else {
                    closeMenusFromLevel(level + 1);
                  }
                },
              });
              if (tracker.active) {
                guard.stop = tracker.stop;
              } else if (safePolygonByLevel[level] === guard) {
                safePolygonByLevel[level] = undefined;
              }
            }
          });
          button.addEventListener("focus", () => {
            isFocused = true;
            updateHighlight();
          });
          button.addEventListener("blur", () => {
            isFocused = false;
            updateHighlight();
          });

          if (hasChildren) {
            button.addEventListener("click", (event) => {
              event.preventDefault();
              stopSafePolygonFromLevel(level);
              openSubmenu(true);
            });
          } else {
            button.addEventListener("click", () => {
              stopSafePolygonFromLevel(level);
              if (canDismissFromPointer) cleanup(item.id);
            });
          }
        }

        inner.appendChild(button);
      }

      // Hover moves focus. A wheel scroll can hide that action without moving the pointer,
      // leaving Enter to activate an invisible row or its detached submenu.
      inner.addEventListener("scroll", () => {
        const focused = ownerDocument.activeElement;
        const trigger = submenuTriggerStack[level + 1];
        const row = focused && inner.contains(focused) ? focused : trigger;
        if (!row) return;
        const bounds = inner.getBoundingClientRect();
        const rect = row.getBoundingClientRect();
        if (rect.bottom > bounds.top && rect.top < bounds.bottom) return;
        closeMenusFromLevel(level + 1);
        menu.focus({ preventScroll: true });
      });
      menu.appendChild(inner);

      menu.addEventListener("mouseenter", () => {
        if (level > 0) {
          stopSafePolygonFromLevel(level - 1);
        }
        const guard = safePolygonByLevel[level];
        if (guard) {
          guard.pendingAction = () => closeMenusFromLevel(level + 1);
          return;
        }
        closeMenusFromLevel(level + 1);
      });
      // Like a native menu, take thumb Back/Forward presses instead of letting Chromium
      // run the app router's history underneath.
      const swallowThumbButton = (event: MouseEvent) => {
        if (event.button === 3 || event.button === 4) event.preventDefault();
      };
      menu.addEventListener("mousedown", swallowThumbButton);
      menu.addEventListener("mouseup", swallowThumbButton);

      ownerDocument.body.appendChild(menu);
      menuStack[level] = menu;
      submenuTriggerStack[level] = parentTrigger;
      backWatchStack[level] = watchBack(() => closeMenu(level));

      requestAnimationFrame(() => {
        if (!parentTrigger) {
          clampMenuPosition(menu, preferredLeft, preferredTop, view, level === 0);
          return;
        }
        // A fixed menu near the right edge shrinks to the space left; measure its real width.
        menu.style.width = "max-content";
        const { width } = menu.getBoundingClientRect();
        const roomLeft = parentTrigger.getBoundingClientRect().left - 4;
        const roomRight = view.innerWidth - preferredLeft;
        const flipLeft = width > roomRight && roomLeft > roomRight;
        clampMenuPosition(menu, flipLeft ? roomLeft - width : preferredLeft, preferredTop, view);
      });
    };

    const stopWatchingInputWindow = onInputWindowChange(onWindowBlur);
    ownerDocument.addEventListener("keydown", onKeyDown, true);
    ownerDocument.addEventListener("pointerdown", onPointerDown, true);
    ownerDocument.addEventListener("contextmenu", onContextMenu, true);
    openMenu(items, position?.x ?? 0, position?.y ?? 0, 0);
    menuButton?.setAttribute("aria-expanded", "true");
    activeContextMenuDismiss = dismiss;
    // A keyboard-opened menu starts on its first action, a pointer-opened one on the menu itself.
    // Without a source, guess from :focus-visible, which screen reader browse mode does not set.
    // Text fields always match :focus-visible, so they say nothing about how the menu opened.
    const openedFromKeyboard =
      source === "keyboard" ||
      (previouslyFocusedElement?.matches(":focus-visible") &&
        !previouslyFocusedElement.matches('input, textarea, select, [contenteditable="true"]'));
    const firstAction = openedFromKeyboard
      ? menuStack[0]?.querySelector<HTMLButtonElement>("button:not(:disabled)")
      : null;
    (firstAction ?? menuStack[0])?.focus({ preventScroll: true });
    ownerDocument.addEventListener("focusin", onFocusIn);
    view.addEventListener("blur", onWindowBlur);

    requestAnimationFrame(() => {
      canDismissFromPointer = true;
    });
  });
}
