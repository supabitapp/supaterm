import { isProviderSkillUserInvocable } from "@supaterm/client-runtime/providerSkills";
import type { EnvironmentId } from "@supaterm/contracts/baseSchemas";
import type { ServerProviderSkill } from "@supaterm/contracts/server";
import { assistantCitationExcerpt } from "@supaterm/shared/assistantCitations";
import { formatProviderSkillDisplayName } from "@supaterm/shared/inlineSkills";
import { fileDisplayName } from "@supaterm/shared/path";
import {
  CircleDashedIcon,
  ImageIcon,
  MessageCircleIcon,
  MessagesSquareIcon,
  MonitorIcon,
  MousePointerClickIcon,
  QuoteIcon,
  TerminalIcon,
} from "@supaterm/icons";
import type { ReactElement } from "react";

import { splitPromptIntoComposerSegments } from "@supaterm/client-runtime/composer-editor/mentions";
import { composerFileNeedsReattach } from "~/composerDraftStore";
import type {
  ComposerDraftContextRecord,
  ComposerDraftContextRecords,
} from "../composerContextPresentation";
import { ContextChip, ContextChipLabel } from "../ContextChip";
import { ContextChipShell } from "../contextChipParts";
import { ModelProviderIcon } from "../ModelContextChip";
import { ProjectPathIcon } from "./MentionedProjectIcon";
import { PierreEntryIcon } from "./PierreEntryIcon";
import { SavedSecretChip } from "./SavedSecretChip";
import { SkillChipIcon } from "./SkillInlineText";

type Theme = "light" | "dark";

// Upload progress and PR state stay with the editor, so the row shows each reference by kind.
const CONTEXT_REFERENCE_ICONS: Record<
  Exclude<ComposerDraftContextRecord["kind"], "model">,
  (label: string, theme: Theme) => ReactElement
> = {
  image: () => <ImageIcon />,
  file: (label, theme) => <PierreEntryIcon pathValue={label} kind="file" theme={theme} />,
  terminal: () => <TerminalIcon />,
  "preview-annotation": () => <MousePointerClickIcon />,
  "review-comment": () => <MessageCircleIcon />,
  thread: () => <MessagesSquareIcon />,
  environment: () => <MonitorIcon />,
};

// Mirrors the editor's chip: only a draft record of the same kind resolves a reference.
function resolvedContextRecord(
  records: ComposerDraftContextRecords,
  kind: string,
  contextId: string,
): ComposerDraftContextRecord | null {
  const entry = records.get(contextId);
  if (entry === undefined || entry.kind !== kind) return null;
  if (entry.kind === "file" && composerFileNeedsReattach(entry.record)) return null;
  return entry;
}

/**
 * The draft as the editor's chips, drawn inert: the collapsed row is a single button that
 * expands the composer, so these chips carry no popovers, links or focus stops.
 */
export function CollapsedComposerPromptPreview(props: {
  prompt: string;
  environmentId: EnvironmentId;
  cwd?: string | undefined;
  skills: ReadonlyArray<ServerProviderSkill>;
  contextRecords: ComposerDraftContextRecords;
  theme: Theme;
}) {
  let offset = 0;
  return splitPromptIntoComposerSegments(props.prompt).map((segment) => {
    const key = offset;
    offset += segment.type === "text" ? segment.text.length : segment.source.length;
    switch (segment.type) {
      case "text":
        return segment.text;
      case "secret":
        return <SavedSecretChip key={key} name={segment.name} />;
      case "citation":
        return (
          <span key={key}>
            <ContextChip kind="citation">
              <QuoteIcon aria-hidden="true" />
              <ContextChipLabel className="max-w-[16em]">
                {assistantCitationExcerpt(segment.citation)}
              </ContextChipLabel>
            </ContextChip>
            {segment.citation.comment ? ` ${segment.citation.comment}` : null}
          </span>
        );
      case "mention":
        return (
          <ContextChipShell
            key={key}
            kind="mention"
            icon={
              <ProjectPathIcon
                path={segment.path}
                environmentId={props.environmentId}
                cwd={props.cwd}
                fallback={
                  <PierreEntryIcon pathValue={segment.path} kind="file" theme={props.theme} />
                }
              />
            }
            label={fileDisplayName(segment.path)}
          />
        );
      case "context-reference": {
        const entry = resolvedContextRecord(props.contextRecords, segment.kind, segment.contextId);
        return entry ? (
          <ContextChipShell
            key={key}
            kind={entry.kind}
            icon={
              entry.kind === "model" ? (
                <ModelProviderIcon record={entry.record} />
              ) : (
                CONTEXT_REFERENCE_ICONS[entry.kind](segment.label, props.theme)
              )
            }
            label={segment.label}
          />
        ) : (
          <ContextChipShell
            key={key}
            state="unresolved"
            icon={<CircleDashedIcon />}
            label={segment.label}
          />
        );
      }
      case "skill": {
        const skill = props.skills.find(
          (candidate) => candidate.name === segment.name && isProviderSkillUserInvocable(candidate),
        );
        return skill ? (
          <ContextChip key={key} kind="skill">
            <SkillChipIcon />
            <ContextChipLabel>{formatProviderSkillDisplayName(skill)}</ContextChipLabel>
          </ContextChip>
        ) : (
          segment.source
        );
      }
    }
  });
}
