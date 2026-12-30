import { serializeComposerFileLink } from "./composerTrigger.ts";
import { ATTACHMENT_ONLY_BOOTSTRAP_PROMPT } from "./composerContextReferences.ts";
import { TRIAGE_PROMPT_FILE_NAME } from "@supaterm/contracts/server";

const PLAYBOOK_LINK_START = `[${TRIAGE_PROMPT_FILE_NAME}](`;

export const isTriagePrompt = (prompt: string) => prompt.includes(PLAYBOOK_LINK_START);

// `serializeComposerFileLink` encodes `)` and whitespace, so the first `)` closes the link.
const playbookLinkEnd = (text: string, start: number) => {
  const close = text.indexOf(")", start + PLAYBOOK_LINK_START.length);
  return close === -1 ? null : close + 1;
};

const instructionStart = "Read ";
const instructionEnd = " and follow it.";
const separator = "\n\n";

export const buildTriageAppPrompt = (promptFilePath: string) =>
  `${instructionStart}${serializeComposerFileLink(promptFilePath)}${instructionEnd} `;

export function withTriagePrompt(text: string, triagePrompt: string | undefined) {
  return triagePrompt
    ? `${triagePrompt.trimEnd()}${separator}${text || ATTACHMENT_ONLY_BOOTSTRAP_PROMPT}`
    : text;
}

export function splitTriageMessage(text: string) {
  if (!text.startsWith(instructionStart + PLAYBOOK_LINK_START)) return null;
  const end = playbookLinkEnd(text, instructionStart.length);
  if (end === null || !text.startsWith(instructionEnd + separator, end)) return null;
  const boundary = end + instructionEnd.length;
  return { triagePrompt: text.slice(0, boundary), text: text.slice(boundary + separator.length) };
}

/**
 * Moves a triage draft to the session another machine prepared: each playbook
 * link in `prompt` becomes the link in `preparedPrompt`, and the rest of the
 * text stays. A prompt without the link comes back unchanged.
 */
export function replaceTriagePlaybookLink(prompt: string, preparedPrompt: string): string {
  const preparedStart = preparedPrompt.indexOf(PLAYBOOK_LINK_START);
  const preparedEnd = preparedStart === -1 ? null : playbookLinkEnd(preparedPrompt, preparedStart);
  if (preparedEnd === null) return prompt;
  const link = preparedPrompt.slice(preparedStart, preparedEnd);
  let next = "";
  let cursor = 0;
  while (true) {
    const start = prompt.indexOf(PLAYBOOK_LINK_START, cursor);
    const end = start === -1 ? null : playbookLinkEnd(prompt, start);
    if (end === null) return next + prompt.slice(cursor);
    next += prompt.slice(cursor, start) + link;
    cursor = end;
  }
}
