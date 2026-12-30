import { INLINE_CODE_POSITION_PATTERN } from "@supaterm/shared/markdownLinks";
import { useEffect } from "react";
import { PlayIcon, WrapTextIcon, CheckIcon, CopyIcon } from "@supaterm/icons";

import { toHtml } from "hast-util-to-html";
import React, { use, useState, type ReactNode } from "react";

import { useIncrementalHighlightedDocument } from "../../hooks/useIncrementalHighlightedDocument";
import { useCopyToClipboard } from "../../hooks/useCopyToClipboard";
import { useClientSettings } from "../../hooks/useSettings";
import type { DiffThemeName } from "../../lib/diffRendering";
import { highlightCodeDocument } from "../../lib/incrementalHighlighting";
import { LRUCache } from "../../lib/lruCache";
import { getSyntaxHighlighterPromise } from "../../lib/syntaxHighlighting";
import { cn } from "../../lib/utils";
import {
  hasSpecificPierreIconForFileName,
  syntheticFileNameForLanguageId,
} from "../../pierre-icons";
import { Button } from "../ui/button";
import { Tooltip, TooltipPopup, TooltipTrigger } from "../ui/tooltip";
import { HighlightedCodeLines } from "./HighlightedCodeLines";
import {
  createHighlightCacheKey,
  estimateHighlightedSize,
  extractFenceLanguage,
  highlighterLanguageOf,
} from "./MarkdownCodeBlock.logic";
import { reportMarkdownActionFailure } from "./markdownActionFailure";
import { PierreEntryIcon } from "./PierreEntryIcon";
import { StartTruncatedPath } from "../StartTruncatedPath";
import { RunShellCommandDialog } from "./RunShellCommandDialog";
import { msg, useGT } from "gt-react";

const MAX_HIGHLIGHT_CACHE_ENTRIES = 500;
const MAX_HIGHLIGHT_CACHE_MEMORY_BYTES = 50 * 1024 * 1024;

const highlightedCodeCache = new LRUCache<string>(
  MAX_HIGHLIGHT_CACHE_ENTRIES,
  MAX_HIGHLIGHT_CACHE_MEMORY_BYTES,
);

const THREAD_FIND_IGNORE_PROPS = {
  "data-thread-find-ignore": "",
} as React.HTMLAttributes<HTMLDivElement>;

export function MarkdownCodeBlockFrame({
  as: Wrapper = "div",
  language,
  fenceTitle,
  theme,
  wrapped = true,
  title,
  actions,
  headerProps,
  children,
}: {
  as?: React.ElementType;
  language: string;
  fenceTitle: string | null;
  theme: "light" | "dark";
  wrapped?: boolean;
  title?: React.ReactNode;
  actions?: React.ReactNode;
  headerProps?: React.HTMLAttributes<HTMLDivElement>;
  children: React.ReactNode;
}) {
  return (
    <Wrapper
      dir="ltr"
      className="chat-markdown-codeblock my-[0.65rem] text-start overflow-clip [overflow-clip-margin:border-box] rounded-lg border border-border/70 bg-secondary leading-snug dark:border-transparent dark:bg-input/32"
      data-language={language}
      data-wrap={wrapped ? "true" : "false"}
    >
      <div
        {...headerProps}
        className={cn(
          "chat-markdown-codeblock-header flex items-center justify-between gap-2 pt-1.5 pr-1.5 pb-0 pl-3 select-none",
          headerProps?.className,
        )}
      >
        {title ?? (
          <span className="inline-flex min-w-0 items-center gap-1.5 font-mono text-2xs">
            <MarkdownCodeBlockTitleContent
              fenceTitle={fenceTitle}
              language={language}
              theme={theme}
            />
          </span>
        )}
        {actions}
      </div>
      {children}
    </Wrapper>
  );
}

function MarkdownCodeBlockTitleContent({
  fenceTitle,
  language,
  theme,
}: {
  fenceTitle: string | null;
  language: string;
  theme: "light" | "dark";
}) {
  const gt = useGT();
  if (fenceTitle) {
    const filePath = fenceTitle.replace(INLINE_CODE_POSITION_PATTERN, "");
    return (
      <>
        <PierreEntryIcon pathValue={filePath} kind="file" theme={theme} className="size-3.5" />
        <StartTruncatedPath path={fenceTitle} />
      </>
    );
  }

  if (language === "" || language === "text") return null;
  const fileName = syntheticFileNameForLanguageId(language);
  if (!hasSpecificPierreIconForFileName(fileName)) {
    return <span className="truncate">{language}</span>;
  }
  return (
    <Tooltip>
      <TooltipTrigger
        render={
          <span
            className="inline-flex shrink-0 rounded-sm"
            aria-label={gt`Language: ${{ language }}`}
          />
        }
      >
        <PierreEntryIcon pathValue={fileName} kind="file" theme={theme} className="size-3.5" />
      </TooltipTrigger>
      <TooltipPopup side="top">{language}</TooltipPopup>
    </Tooltip>
  );
}

export function MarkdownCodeBlock({
  code,
  language,
  fenceTitle,
  theme,
  onRunShellCommand,
  isStreaming,
  viewToggle,
  canWrap = true,
  diagram = false,
  children,
}: {
  code: string;
  language: string;
  fenceTitle: string | null;
  theme: "light" | "dark";
  onRunShellCommand?: ((command: string) => void) | undefined;
  isStreaming: boolean;
  viewToggle?: ReactNode;
  canWrap?: boolean;
  diagram?: boolean;
  children: ReactNode;
}) {
  const gt = useGT();
  const defaultWrapped = useClientSettings((settings) => settings.wordWrap);
  const [wrapOverride, setWrapOverride] = useState<boolean | null>(null);
  const wrapped = wrapOverride ?? defaultWrapped;
  const [confirmingCommand, setConfirmingCommand] = useState<string | null>(null);
  // The shared clipboard helper falls back to execCommand where navigator.clipboard is missing,
  // such as remote clients served over plain HTTP.
  const { copyToClipboard, isCopied: copied } = useCopyToClipboard({
    timeout: 1200,
    target: {
      target: "code block",
      unavailableMessage: msg("Clipboard API is unavailable while copying code block."),
      failureMessage: msg("Failed to copy code block to the clipboard."),
    },
    onError: (cause) =>
      reportMarkdownActionFailure(
        {
          operation: "copy-code-block",
          language,
          ...(fenceTitle ? { fenceTitle } : {}),
        },
        cause,
      ),
  });
  const wrapLabel = wrapped ? gt`Disable line wrap` : gt`Wrap lines`;
  const copyLabel = copied ? gt`Copied` : gt`Copy code`;
  const command = code.trim();
  if (confirmingCommand !== null && confirmingCommand !== command) setConfirmingCommand(null);
  const lineCount = command.split("\n").length;
  const runLabel = lineCount > 1 ? gt`Run ${{ lineCount }} lines in terminal` : gt`Run in terminal`;
  const canRun =
    onRunShellCommand !== undefined &&
    !isStreaming &&
    /^(?:sh|bash|zsh|fish|shell|powershell|pwsh)$/i.test(language) &&
    code.endsWith("\n") &&
    command.length > 0 &&
    !command.endsWith("\\") &&
    !/^[$>] /m.test(command) &&
    // Control and invisible format characters (bidi overrides, zero-width) can
    // make the rendered command differ from what the terminal would receive.
    // Multi-line scripts are pasted, so their tabs stay literal instead of completing.
    !/[\p{Cc}\p{Cf}]/u.test(code.slice(0, -1).replace(lineCount > 1 ? /[\n\t]/g : /\n/g, ""));

  const Icon = copied ? CheckIcon : CopyIcon;
  const copyButton = (
    <Tooltip>
      <TooltipTrigger
        render={
          <Button
            type="button"
            variant="ghost-muted"
            size="icon-xs"
            onClick={() => copyToClipboard(code.endsWith("\n") ? code.slice(0, -1) : code)}
            aria-label={copyLabel}
          />
        }
      >
        <Icon className="size-3" />
      </TooltipTrigger>
      <TooltipPopup side="top">{copyLabel}</TooltipPopup>
    </Tooltip>
  );

  if (diagram) {
    return (
      <div className="my-[0.65rem] border border-transparent" data-language={language}>
        <div className="flex items-center justify-end gap-0.5 pt-1.5 pr-1.5 select-none">
          {viewToggle}
          {copyButton}
        </div>
        {children}
      </div>
    );
  }

  return (
    <MarkdownCodeBlockFrame
      language={language}
      fenceTitle={fenceTitle}
      theme={theme}
      wrapped={canWrap && wrapped}
      headerProps={{
        ...THREAD_FIND_IGNORE_PROPS,
        // In the timeline the header sticks below the top fade. ::before hides the code scrolling
        // through that gap, in the color a surface sets as --code-block-backdrop. ::after redraws
        // the block's top edge, which ::before covers.
        className: canWrap
          ? cn(
              "sticky top-0 z-10 border-inherit bg-code in-[.messages-timeline-scroll.topbar-scroll-fade]:top-(--workspace-titlebar-scroll-fade-height)",
              "before:absolute before:-inset-x-px before:-top-(--workspace-titlebar-scroll-fade-height) before:bottom-0 before:-z-1 before:hidden before:bg-(--code-block-backdrop,var(--background)) in-[.messages-timeline-scroll.topbar-scroll-fade]:before:block",
              "after:absolute after:-inset-x-px after:-top-px after:bottom-0 after:-z-1 after:hidden after:rounded-t-lg after:border after:border-b-0 after:border-inherit after:bg-code in-[.messages-timeline-scroll.topbar-scroll-fade]:after:block",
            )
          : undefined,
      }}
      actions={
        <span
          className="flex items-center gap-0.5"
          role="toolbar"
          aria-label={gt`Code block actions`}
        >
          {canWrap ? (
            <Tooltip>
              <TooltipTrigger
                render={
                  <Button
                    type="button"
                    variant="ghost-muted"
                    size="icon-xs"
                    aria-pressed={wrapped}
                    onClick={() => setWrapOverride(!wrapped)}
                    aria-label={wrapLabel}
                  />
                }
              >
                <WrapTextIcon className={cn("size-3", wrapped && "text-foreground")} />
              </TooltipTrigger>
              <TooltipPopup side="top">{wrapLabel}</TooltipPopup>
            </Tooltip>
          ) : null}
          {canRun ? (
            <Tooltip>
              <TooltipTrigger
                render={
                  <Button
                    type="button"
                    variant="ghost-muted"
                    size="icon-xs"
                    onClick={() => {
                      if (lineCount > 1) {
                        setConfirmingCommand(command);
                      } else {
                        onRunShellCommand(command);
                      }
                    }}
                    aria-label={runLabel}
                  />
                }
              >
                <PlayIcon className="size-3" />
              </TooltipTrigger>
              <TooltipPopup side="top">{runLabel}</TooltipPopup>
            </Tooltip>
          ) : null}
          {viewToggle}
          {copyButton}
        </span>
      }
    >
      {children}
      {canRun && confirmingCommand === command ? (
        <RunShellCommandDialog
          command={command}
          lineCount={lineCount}
          onClose={() => setConfirmingCommand(null)}
          onRun={onRunShellCommand}
        >
          {children}
        </RunShellCommandDialog>
      ) : null}
    </MarkdownCodeBlockFrame>
  );
}

interface SuspenseShikiCodeBlockProps {
  className: string | undefined;
  code: string;
  themeName: DiffThemeName;
  isStreaming: boolean;
}

export function SuspenseShikiCodeBlock({
  className,
  code,
  themeName,
  isStreaming,
}: SuspenseShikiCodeBlockProps) {
  const [hasStreamed, setHasStreamed] = useState(isStreaming);
  if (isStreaming && !hasStreamed) setHasStreamed(true);
  const language = highlighterLanguageOf(extractFenceLanguage(className));
  const cacheKey = createHighlightCacheKey(code, language, themeName);
  // Once lines are mounted individually, keep that renderer when streaming
  // finishes so switching to cached HTML cannot clear an existing selection.
  const cachedHighlightedHtml =
    !isStreaming && !hasStreamed ? highlightedCodeCache.get(cacheKey) : null;

  if (cachedHighlightedHtml != null) {
    return (
      <div
        className="chat-markdown-shiki"
        dangerouslySetInnerHTML={{ __html: cachedHighlightedHtml }}
      />
    );
  }

  return (
    <UncachedShikiCodeBlock
      code={code}
      language={language}
      themeName={themeName}
      cacheKey={cacheKey}
      isStreaming={isStreaming}
      preserveLines={isStreaming || hasStreamed}
    />
  );
}

interface UncachedShikiCodeBlockProps {
  code: string;
  language: string;
  themeName: DiffThemeName;
  cacheKey: string;
  isStreaming: boolean;
  preserveLines: boolean;
}

function UncachedShikiCodeBlock({
  code,
  language,
  themeName,
  cacheKey,
  isStreaming,
  preserveLines,
}: UncachedShikiCodeBlockProps) {
  const highlighter = use(getSyntaxHighlighterPromise(language));
  const incrementalHighlight = useIncrementalHighlightedDocument(
    preserveLines,
    highlighter,
    language,
    themeName,
  );
  // oxlint-disable-next-line supaterm/no-unreasoned-state-sync -- releases the tokenizer the last render used once the fence is closed; no dependencies, since a later code change creates another
  useEffect(() => {
    if (!isStreaming) incrementalHighlight?.dispose();
  });
  const highlighted = (() => {
    const result = (() => {
      try {
        if (incrementalHighlight) return incrementalHighlight(code);
        return highlighter.codeToHtml(code, { lang: language, theme: themeName });
      } catch (error) {
        incrementalHighlight?.dispose();
        console.warn(
          `Code highlighting failed for language "${language}", falling back to plain text.`,
          error instanceof Error ? error.message : error,
        );
        return preserveLines
          ? highlightCodeDocument(highlighter, code, "text", themeName)
          : highlighter.codeToHtml(code, { lang: "text", theme: themeName });
      }
    })();
    // A finished block is cached for the next mount; a streaming one is still changing.
    if (!isStreaming) {
      const highlightedHtml = typeof result === "string" ? result : toHtml(result);
      highlightedCodeCache.set(
        cacheKey,
        highlightedHtml,
        estimateHighlightedSize(highlightedHtml, cacheKey),
      );
    }
    return result;
  })();

  return typeof highlighted === "string" ? (
    <div className="chat-markdown-shiki" dangerouslySetInnerHTML={{ __html: highlighted }} />
  ) : (
    <div className="chat-markdown-shiki">
      <HighlightedCodeLines root={highlighted} />
    </div>
  );
}
