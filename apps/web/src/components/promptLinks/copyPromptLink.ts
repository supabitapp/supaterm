import { promptLinkSourceControl } from "@supaterm/client-runtime/prompt-links";
import { sourceControlClients } from "@supaterm/client-runtime/source-control-clients";
import type { EnvironmentProject } from "@supaterm/client-runtime/state/shell";
import { repositoryGroupingKeyOf } from "@supaterm/contracts/environment";
import type { ModelSelection } from "@supaterm/contracts/modelSelection";
import type { ServerProvider } from "@supaterm/contracts/server";
import { trimMessageText } from "@supaterm/shared/messageText";
import {
  buildNewThreadLink,
  PROMPT_LINK_MAX_PROMPT_LENGTH,
  type PromptLinkRepository,
  sanitizeLinkedPrompt,
} from "@supaterm/shared/promptLinks";

import { type ComposerThreadTarget, useComposerDraftStore } from "~/composerDraftStore";
import { writeTextToClipboard } from "~/hooks/useCopyToClipboard";
import {
  isAttachmentOnlyBootstrapPrompt,
  replaceComposerContextReferences,
} from "@supaterm/shared/composerContextReferences";
import { draftModelSelectionApplies } from "~/lib/chatThreadActions";

import { stackedThreadToast, toastManager } from "../ui/toast";
import { msg, getMessages } from "gt-react";

/** A shareable link to a prompt, or null when the prompt cannot fit in one. */
export function promptLinkFor(
  prompt: string,
  context?: {
    readonly repository: PromptLinkRepository | null;
    readonly provider: string | null;
    readonly model: string | null;
  },
): string | null {
  const trimmed = isAttachmentOnlyBootstrapPrompt(prompt)
    ? ""
    : trimMessageText(replaceComposerContextReferences(prompt, (reference) => reference.label));
  if (trimmed.length > PROMPT_LINK_MAX_PROMPT_LENGTH) return null;
  if (sanitizeLinkedPrompt(trimmed).text.length === 0) return null;
  return buildNewThreadLink({ prompt: trimmed, ...context });
}

export function promptLinkRepositoryOf(
  project: Pick<EnvironmentProject, "repositoryIdentity"> | undefined,
): PromptLinkRepository | null {
  const identity = project?.repositoryIdentity;
  if (identity == null) return null;
  const key = sourceControlClients.canonicalRepositoryKey(repositoryGroupingKeyOf(identity));
  return promptLinkSourceControl.repository(`https://${key}`);
}

export function composerPromptLink(input: {
  readonly target: ComposerThreadTarget;
  readonly project: EnvironmentProject | undefined;
  readonly providers: ReadonlyArray<ServerProvider>;
  readonly threadModelSelection: ModelSelection | null;
  readonly threadStarted: boolean;
  readonly withContext: boolean;
}): string | null {
  const draft = useComposerDraftStore.getState().getComposerDraft(input.target);
  if (!draft) return null;
  if (!input.withContext) return promptLinkFor(draft.prompt);
  const selection =
    (draft.activeProvider && draftModelSelectionApplies(draft, input.threadStarted)
      ? draft.modelSelectionByProvider[draft.activeProvider]
      : undefined) ?? input.threadModelSelection;
  const provider = selection
    ? (input.providers.find((candidate) => candidate.instanceId === selection.instanceId)?.driver ??
      null)
    : null;
  return promptLinkFor(draft.prompt, {
    repository: promptLinkRepositoryOf(input.project),
    provider,
    model: provider === null ? null : (selection?.model ?? null),
  });
}

export async function copyPromptLink(link: string): Promise<void> {
  const m = await getMessages();
  try {
    await writeTextToClipboard(link);
  } catch (error) {
    toastManager.add(
      stackedThreadToast({
        type: "error",
        title: m(msg("Could not copy the prompt link")),
        description: error instanceof Error ? error.message : m(msg("An error occurred.")),
      }),
    );
  }
}
