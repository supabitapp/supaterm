import { graphemePrefix } from "@supaterm/shared/graphemes";
import { ArrowUpIcon, BookmarkIcon, FileIcon, FileTextIcon, XIcon } from "@supaterm/icons";
import { memo, useEffect, useEffectEvent, useRef, useState, type RefObject } from "react";
import { assistantCitationsToPlainText } from "@supaterm/shared/assistantCitations";
import { replaceComposerContextReferences } from "@supaterm/shared/composerContextReferences";
import { composerFileLinksToPlainText } from "@supaterm/shared/composerMentionTokens";

import { useInlineConfirm } from "~/hooks/useInlineConfirm";
import { RelativeTime } from "../RelativeTime";
import { isElementOfAnyWindow, useOwnerWindow } from "~/lib/ownerWindow";
import { cn } from "~/lib/utils";
import { markdownProseDirection, type TextDirection } from "~/textDirection";
import { type PromptStashEntry } from "../../promptStashStore";
import { InlineConfirmIcon, InlineConfirmTooltip } from "../InlineConfirm";
import { Button } from "../ui/button";
import { Tooltip, TooltipPopup, TooltipTrigger } from "../ui/tooltip";
import { ComposerBanner } from "./ComposerBanner";
import { useIsPaneInputOwner } from "../../chatPanes/paneScope";
import { msg, T, useGT, useMessages, Var, plural, part, mSource } from "gt-react";
import { type MessageResolver } from "~/i18n/messages";

const SNIPPET_MAX_CHARS = 90;
const COMPOSER_TEXTBOX_SELECTOR = 'textarea, [role="textbox"]';

// The drawer portals out of its composer, so DOM ancestry cannot name the form it serves.
const drawerForms = new WeakMap<Element, RefObject<HTMLFormElement | null>>();

/** Whether an open stash drawer closes on Escape pressed at this target. */
export function stashDrawerTakesEscape(drawer: Element, target: Element) {
  return (
    target === target.ownerDocument.body ||
    !!target.closest('[data-prompt-stash-badge="true"]') ||
    drawer.contains(target) ||
    !!drawerForms.get(drawer)?.current?.contains(target)
  );
}

// A stash action can close the menu before the held key stops repeating.
function suppressHeldKey(
  view: Window,
  key: "Backspace" | "Enter",
  composerForm: HTMLFormElement | null,
) {
  const heldKey = new AbortController();
  const capture = { capture: true, signal: heldKey.signal };
  const onKey = (event: KeyboardEvent) => {
    if (event.key !== key) return;
    // A fresh press also clears the listener if the browser missed the keyup.
    if (event.type === "keyup" || !event.repeat) {
      heldKey.abort();
      return;
    }
    if (!isElementOfAnyWindow(event.target) || !composerForm?.contains(event.target)) return;
    event.preventDefault();
    event.stopPropagation();
  };
  view.addEventListener("keydown", onKey, capture);
  view.addEventListener("keyup", onKey, capture);
  view.addEventListener("blur", () => heldKey.abort(), { signal: heldKey.signal });
}

function missingImageCount(entry: PromptStashEntry): number {
  return entry.droppedImageNames.length + (entry.unreadableImageNames?.length ?? 0);
}

/**
 * The row shows a prompt on one line, but its direction is read before the line breaks go:
 * a tilde fence is only a fence at the start of a line.
 */
export function stashEntrySnippet(
  entry: PromptStashEntry,
  resolve: MessageResolver = mSource,
): { readonly text: string; readonly direction: TextDirection | undefined } {
  const lines = assistantCitationsToPlainText(
    composerFileLinksToPlainText(
      replaceComposerContextReferences(entry.prompt, (reference) => reference.label),
    ),
  )
    .trim()
    .replace(/\s+/g, (space) => (/[\r\n]/.test(space) ? "\n" : " "));
  if (lines.length > 0) {
    const trimmed = lines.replaceAll("\n", " ");
    if (trimmed.length <= SNIPPET_MAX_CHARS) {
      return { text: trimmed, direction: markdownProseDirection(lines, { flatten: true }) };
    }
    const end = graphemePrefix(trimmed, SNIPPET_MAX_CHARS).length;
    return {
      text: `${trimmed.slice(0, end).trimEnd()}…`,
      direction: markdownProseDirection(lines.slice(0, end), { flatten: true }),
    };
  }
  const text = stashAttachmentSummary(entry, resolve);
  return { text, direction: markdownProseDirection(text) };
}

function stashAttachmentSummary(entry: PromptStashEntry, resolve: MessageResolver): string {
  const imageCount =
    entry.attachments.length + missingImageCount(entry) + (entry.pendingImageCount ?? 0);
  const fileCount = entry.files?.length ?? 0;
  const attachmentCount = imageCount + fileCount;
  if (attachmentCount === 0) {
    return resolve(msg({ context: "a stashed prompt with no text or attachments" })`(empty)`);
  }
  return imageCount > 0 && fileCount > 0
    ? resolve(
        msg`${plural({ count: attachmentCount }, { one: part`(${{ count: attachmentCount }} attachment)`, other: part`(${{ count: attachmentCount }} attachments)` })}`,
      )
    : fileCount > 0
      ? resolve(
          msg`${plural({ count: attachmentCount }, { one: part`(${{ count: attachmentCount }} file)`, other: part`(${{ count: attachmentCount }} files)` })}`,
        )
      : resolve(
          msg`${plural({ count: attachmentCount }, { one: part`(${{ count: attachmentCount }} image)`, other: part`(${{ count: attachmentCount }} images)` })}`,
        );
}

/**
 * The listener runs capture-phase on window so it wins over the composer's handlers while the
 * menu is open.
 */
export const ComposerStashMenu = memo(function ComposerStashMenu(props: {
  entries: ReadonlyArray<PromptStashEntry>;
  stashShortcutLabel: string | null;
  sendAllBlockedReason: string | null;
  composerFormRef: RefObject<HTMLFormElement | null>;
  onRestore: (entry: PromptStashEntry) => void;
  onDelete: (entry: PromptStashEntry) => void;
  onSendAll: () => void;
  onClose: () => void;
}) {
  const messages = useMessages();
  const gt = useGT();
  const {
    entries,
    stashShortcutLabel,
    composerFormRef,
    sendAllBlockedReason,
    onRestore,
    onDelete,
    onSendAll,
    onClose,
  } = props;
  // Its keys are window-wide, so the menu closes once its chat pane is no longer the one in use.
  const ownsInput = useIsPaneInputOwner();
  const view = useOwnerWindow();
  // oxlint-disable-next-line supaterm/no-unreasoned-state-sync -- closes the menu once its chat pane stops owning the window-wide keys it listens to
  useEffect(() => {
    if (!ownsInput) onClose();
  }, [onClose, ownsInput]);
  const drawerRef = useRef<HTMLDivElement>(null);
  const [highlightedId, setHighlightedId] = useState<string | null>(entries[0]?.id ?? null);
  const confirm = useInlineConfirm<string>();
  const sendAllConfirm = useInlineConfirm<"send-all">();
  const sendAllArmed = sendAllConfirm.armed === "send-all";

  const highlightedEntry = entries.find((entry) => entry.id === highlightedId) ?? entries[0];
  const focusBeforeOpenRef = useRef<HTMLElement | null>(null);

  // Both listeners read entries, highlight and callbacks at event time, so they subscribe
  // once for the menu's lifetime instead of on every highlight change.
  const closeOnOutsidePointer = useEffectEvent((event: PointerEvent) => {
    const drawer = drawerRef.current;
    if (
      (drawer && event.composedPath().includes(drawer)) ||
      (isElementOfAnyWindow(event.target) &&
        event.target.closest('[data-prompt-stash-badge="true"]'))
    ) {
      return;
    }
    onClose();
  });

  const handleDelete = (entry: PromptStashEntry) => {
    const index = entries.findIndex(({ id }) => id === entry.id);
    const neighbor = entries[index + 1] ?? entries[index - 1];
    setHighlightedId(neighbor?.id ?? null);
    onDelete(entry);
  };

  const handleKeyDown = useEffectEvent((event: KeyboardEvent) => {
    if (event.isComposing || event.keyCode === 229) return;
    const drawer = drawerRef.current;
    if (!drawer) return;
    const target = event.target;
    if (!isElementOfAnyWindow(target)) return;
    // Escape from any composer control (such as Stop voice input) closes the drawer, because
    // dictation leaves Escape to it; other keys stay with the composer's buttons.
    if (event.key === "Escape") {
      if (!stashDrawerTakesEscape(drawer, target)) return;
      if (confirm.armed !== null || sendAllConfirm.armed !== null) return;
      event.preventDefault();
      event.stopPropagation();
      onClose();
      const focusBeforeOpen = focusBeforeOpenRef.current;
      if (focusBeforeOpen?.isConnected) focusBeforeOpen.focus({ preventScroll: true });
      return;
    }
    if (
      target !== view.document.body &&
      !target.closest('[data-prompt-stash-badge="true"]') &&
      !drawer.contains(target) &&
      !composerFormRef.current?.querySelector(COMPOSER_TEXTBOX_SELECTOR)?.contains(target)
    ) {
      return;
    }
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      if (entries.length === 0) return;
      if (event.shiftKey || event.altKey || event.metaKey || event.ctrlKey) return;
      event.preventDefault();
      event.stopPropagation();
      const currentIndex = entries.findIndex((entry) => entry.id === highlightedEntry?.id);
      const offset = event.key === "ArrowDown" ? 1 : -1;
      const normalizedIndex = currentIndex >= 0 ? currentIndex : offset === 1 ? -1 : 0;
      const nextIndex = (normalizedIndex + offset + entries.length) % entries.length;
      setHighlightedId(entries[nextIndex]?.id ?? null);
      const nextButton =
        drawer.querySelectorAll<HTMLButtonElement>("[data-stash-restore]")[nextIndex];
      nextButton?.scrollIntoView({ block: "nearest" });
      if (drawer.contains(view.document.activeElement)) {
        nextButton?.focus({ preventScroll: true });
      }
      return;
    }
    if (event.key === "Enter") {
      if (event.shiftKey || event.altKey || event.metaKey || event.ctrlKey) {
        // A focused restore button would otherwise fire its native click.
        if (drawer.contains(target) && target.closest("[data-stash-restore]")) {
          event.preventDefault();
        }
        return;
      }
      // Enter on a restore button follows the highlight, which can move without focus.
      if (
        drawer.contains(target) &&
        target.closest("button[aria-label]:not([data-stash-restore])")
      ) {
        return;
      }
      if (!highlightedEntry) return;
      event.preventDefault();
      event.stopPropagation();
      if (event.repeat) return;
      suppressHeldKey(view, "Enter", composerFormRef.current);
      onRestore(highlightedEntry);
      return;
    }
    if (
      event.key === "Backspace" &&
      (event.metaKey || event.ctrlKey) &&
      !event.shiftKey &&
      !event.altKey
    ) {
      if (!highlightedEntry) return;
      event.preventDefault();
      event.stopPropagation();
      if (event.repeat) return;
      suppressHeldKey(view, "Backspace", composerFormRef.current);
      handleDelete(highlightedEntry);
    }
  });

  const focusOnOpen = useEffectEvent(() => {
    const drawer = drawerRef.current;
    const active = view.document.activeElement;
    if (!drawer || !active || active === view.document.body || drawer.contains(active)) return;
    // StrictMode replays this effect after focus has moved, so keep the first opener.
    if (active instanceof HTMLElement && !focusBeforeOpenRef.current) {
      focusBeforeOpenRef.current = active;
    }
    if (active.closest('[data-prompt-stash-badge="true"], [role="dialog"], [role="alertdialog"]')) {
      return;
    }
    const textbox = composerFormRef.current?.querySelector<HTMLElement>(COMPOSER_TEXTBOX_SELECTOR);
    if (textbox?.contains(active)) return;
    const disabledSelector =
      ':disabled, [aria-disabled="true"], [aria-readonly="true"], [contenteditable="false"]';
    if (textbox && !textbox.matches(disabledSelector)) textbox.focus({ preventScroll: true });
    if (!textbox?.contains(view.document.activeElement)) drawer.focus({ preventScroll: true });
  });

  // oxlint-disable-next-line supaterm/no-unreasoned-state-sync -- registers the drawer's form, moves initial focus when opened from outside the composer and subscribes capture-phase listeners
  useEffect(() => {
    const drawer = drawerRef.current;
    if (drawer) drawerForms.set(drawer, composerFormRef);
    focusOnOpen();
    const onPointerDown = (event: PointerEvent) => closeOnOutsidePointer(event);
    const onKeyDown = (event: KeyboardEvent) => handleKeyDown(event);
    view.document.addEventListener("pointerdown", onPointerDown, true);
    view.addEventListener("keydown", onKeyDown, true);
    return () => {
      view.document.removeEventListener("pointerdown", onPointerDown, true);
      view.removeEventListener("keydown", onKeyDown, true);
    };
  }, [view, composerFormRef]);

  return (
    <ComposerBanner.Root
      ref={drawerRef}
      tabIndex={-1}
      className="flex min-h-0 flex-col focus:outline-none after:shrink-0"
      data-composer-stash-drawer="true"
    >
      <ComposerBanner.Row className="relative pb-1">
        <ComposerBanner.Icon>
          <BookmarkIcon />
        </ComposerBanner.Icon>
        <ComposerBanner.Content className="text-muted-foreground">
          <button
            type="button"
            className="flex cursor-pointer items-center gap-1 outline-none before:absolute before:inset-0 before:rounded-md focus-visible:before:outline-2 focus-visible:before:-outline-offset-2 focus-visible:before:outline-ring"
            aria-label={gt`Close stash`}
            aria-expanded="true"
            onPointerDown={(event) => event.preventDefault()}
            onClick={onClose}
          >
            {gt({ context: "noun, saved prompts set aside for later" })`Stash`}
            <ComposerBanner.Count>{entries.length}</ComposerBanner.Count>
          </button>
        </ComposerBanner.Content>
        <ComposerBanner.Actions>
          {entries.length > 0 && (
            <Tooltip>
              <TooltipTrigger
                closeOnClick={sendAllArmed}
                render={
                  <Button
                    size="compact"
                    variant="outline"
                    className="z-10"
                    aria-disabled={sendAllBlockedReason !== null}
                    aria-label={sendAllArmed ? gt`Confirm send all` : gt`Send all`}
                    onPointerDown={(event) => event.preventDefault()}
                    {...(sendAllBlockedReason === null
                      ? sendAllConfirm.bind("send-all", onSendAll)
                      : {})}
                  />
                }
              >
                <InlineConfirmIcon armed={sendAllArmed}>
                  <ArrowUpIcon className="size-3.5" />
                </InlineConfirmIcon>
                <span className="inline-grid" aria-hidden>
                  <span className={cn("col-start-1 row-start-1", sendAllArmed && "invisible")}>
                    <T>Send all</T>
                  </span>
                  <span className={cn("col-start-1 row-start-1", !sendAllArmed && "invisible")}>
                    <T context="button, confirms sending every stashed prompt">Confirm</T>
                  </span>
                </span>
              </TooltipTrigger>
              <TooltipPopup>
                {sendAllBlockedReason ??
                  (sendAllArmed
                    ? gt`${plural({ count: entries.length }, { "=1": "Click again to send this prompt", other: part`Click again to send all ${{ count: entries.length }} prompts` })}`
                    : gt`Send each prompt as its own message, oldest first`)}
              </TooltipPopup>
            </Tooltip>
          )}
          <ComposerBanner.ToggleIcon expanded />
        </ComposerBanner.Actions>
      </ComposerBanner.Row>
      <ComposerBanner.Scroll className="flex flex-col">
        <ComposerBanner.Children render={<ul role="list" />} aria-label={gt`Stashed prompts`}>
          {entries.length === 0 ? (
            <ComposerBanner.Row render={<li />}>
              <ComposerBanner.Icon />
              <ComposerBanner.Content className="text-muted-foreground">
                <T>Nothing stashed yet.</T>
                {stashShortcutLabel ? (
                  <>
                    {" "}
                    <T>
                      Press <Var>{stashShortcutLabel}</Var> with a prompt in the composer to stash
                      it.
                    </T>
                  </>
                ) : null}
              </ComposerBanner.Content>
            </ComposerBanner.Row>
          ) : (
            entries.map((entry) => {
              const snippet = stashEntrySnippet(entry, messages);
              return (
                <ComposerBanner.Row
                  render={<li />}
                  key={entry.id}
                  data-stash-entry={entry.id}
                  data-highlighted={highlightedEntry?.id === entry.id || undefined}
                  className={cn(
                    "relative rounded-sm",
                    highlightedEntry?.id === entry.id &&
                      "bg-accent text-accent-foreground forced-colors:outline-2 forced-colors:outline-solid forced-colors:-outline-offset-2",
                  )}
                  onMouseMove={() => {
                    if (highlightedId !== entry.id) setHighlightedId(entry.id);
                  }}
                  onFocus={() => setHighlightedId(entry.id)}
                >
                  <ComposerBanner.Icon>
                    <FileTextIcon />
                  </ComposerBanner.Icon>
                  <ComposerBanner.Content>
                    <button
                      type="button"
                      className="min-w-0 flex-1 cursor-pointer truncate text-start text-foreground/80 outline-none before:absolute before:inset-0 before:rounded-sm focus-visible:before:ring-2 focus-visible:before:ring-inset focus-visible:before:ring-ring"
                      dir={snippet.direction}
                      data-stash-restore={entry.id}
                      aria-label={gt`Restore stashed prompt: ${{ snippet: snippet.text }}`}
                      onPointerDown={(event) => event.preventDefault()}
                      onClick={() => onRestore(entry)}
                    >
                      {snippet.text}
                    </button>
                  </ComposerBanner.Content>
                  <ComposerBanner.Actions>
                    {entry.pendingImageCount ? (
                      <span className="shrink-0 text-muted-foreground">
                        {gt`${plural(
                          { count: entry.pendingImageCount },
                          {
                            one: part`saving ${{ count: entry.pendingImageCount }} image…`,
                            other: part`saving ${{ count: entry.pendingImageCount }} images…`,
                          },
                        )}`}
                      </span>
                    ) : missingImageCount(entry) > 0 ? (
                      <span className="shrink-0 text-warning-foreground">
                        {gt`${plural(
                          { count: missingImageCount(entry) },
                          {
                            one: part`${{ count: missingImageCount(entry) }} image dropped`,
                            other: part`${{ count: missingImageCount(entry) }} images dropped`,
                          },
                        )}`}
                      </span>
                    ) : null}
                    {entry.attachments.length > 0 ? (
                      <span className="flex shrink-0 items-center -space-x-1.5">
                        {entry.attachments.slice(0, 3).map((attachment) => (
                          <img
                            key={attachment.id}
                            src={attachment.dataUrl}
                            alt=""
                            aria-hidden="true"
                            className="size-4 rounded border border-border/70 object-cover"
                          />
                        ))}
                      </span>
                    ) : null}
                    {(entry.files?.length ?? 0) > 0 ? (
                      <span className="flex shrink-0 items-center gap-1 text-muted-foreground">
                        <FileIcon className="size-3" aria-hidden />
                        {entry.files!.length}
                      </span>
                    ) : null}
                    <time
                      dateTime={entry.createdAt}
                      className="shrink-0 text-muted-foreground tabular-nums max-sm:hidden"
                    >
                      <RelativeTime timestamp={entry.createdAt} />
                    </time>
                    <InlineConfirmTooltip
                      armed={confirm.armed === entry.id}
                      tip={gt`Delete stashed prompt`}
                      armedTip={gt`Click again to delete this stashed prompt`}
                      render={
                        <ComposerBanner.Dismiss
                          className="z-10"
                          aria-label={
                            confirm.armed === entry.id
                              ? gt`Confirm delete`
                              : gt`Delete stashed prompt`
                          }
                          onPointerDown={(event) => event.preventDefault()}
                          {...confirm.bind(entry.id, () => handleDelete(entry))}
                        />
                      }
                    >
                      <InlineConfirmIcon armed={confirm.armed === entry.id}>
                        <XIcon className="size-3.5" />
                      </InlineConfirmIcon>
                    </InlineConfirmTooltip>
                  </ComposerBanner.Actions>
                </ComposerBanner.Row>
              );
            })
          )}
        </ComposerBanner.Children>
      </ComposerBanner.Scroll>
    </ComposerBanner.Root>
  );
});
