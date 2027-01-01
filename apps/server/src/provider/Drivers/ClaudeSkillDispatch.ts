import type { ServerProviderSkill } from "@supaterm/contracts/server";
import { userTextOfExpandedCitations } from "@supaterm/shared/assistantCitations";
import { matchSkillMentions } from "@supaterm/shared/composerInlineTokens";

/**
 * Claude expands one skill per message only when `/name` starts the text block.
 * Everything after the name, including newlines or a second `/x`, becomes `ARGUMENTS`.
 * https://github.com/anthropics/claude-code/issues/87113
 */

export function hasClaudeSkillMention(text: string): boolean {
  return matchSkillMentions(text).length > 0;
}

export type ClaudeSkillTarget = Pick<ServerProviderSkill, "path" | "userInvocationOnly">;

export interface ClaudeSkillDispatch {
  readonly leadingText: string | undefined;
  /** `/name` plus the trailing text, ready to be the message's last text block. */
  readonly commandText: string;
}

export function planClaudeSkillDispatch(
  prompt: string,
  skills: ReadonlyMap<string, ClaudeSkillTarget>,
  /** Mentions before this offset, such as inline handoff history, stay plain text. */
  mentionsFrom = 0,
): ClaudeSkillDispatch | undefined {
  const mentions = matchSkillMentions(prompt.slice(mentionsFrom)).flatMap(
    ({ name, start, end }) => {
      const skill = skills.get(name);
      return skill ? [{ name, skill, start: start + mentionsFrom, end: end + mentionsFrom }] : [];
    },
  );
  const last = mentions.at(-1);
  if (!last) {
    return undefined;
  }

  // Only the final skill gets native expansion. Earlier user-only skills need
  // a fallback to their raw file because Claude's Skill tool refuses them.
  const annotated = new Set([last.name]);
  let promptWithInlineSlashes = "";
  let cursor = 0;
  for (const mention of mentions) {
    promptWithInlineSlashes += `${prompt.slice(cursor, mention.start)}/${mention.name}`;
    if (mention.skill.userInvocationOnly === true && !annotated.has(mention.name)) {
      promptWithInlineSlashes += ` [The user invoked this skill. Follow the instructions at: ${mention.skill.path}]`;
      annotated.add(mention.name);
    }
    cursor = mention.end;
  }
  promptWithInlineSlashes = `${promptWithInlineSlashes}${prompt.slice(cursor)}`.trimEnd();

  const trailing = prompt.slice(last.end);
  // Claude splits slash command names on whitespace, so separate immediate punctuation from `/name`.
  const commandSeparator = trailing.length > 0 && !/^\s/.test(trailing) ? " " : "";
  return {
    leadingText:
      prompt.slice(0, last.start).trim().length > 0 ? promptWithInlineSlashes : undefined,
    commandText: `/${last.name}${commandSeparator}${trailing}`.trimEnd(),
  };
}

/**
 * Text that lets the model load the mentioned skills itself during a running turn, or `undefined`
 * when one is user-only: Claude's Skill tool refuses those, so the message needs its own turn.
 */
export function planClaudeSkillSteer(
  prompt: string,
  skills: ReadonlyMap<string, ClaudeSkillTarget>,
): string | undefined {
  const userText = userTextOfExpandedCitations(prompt);
  if (
    userText
      .matchAll(SKILL_MENTION_PATTERN)
      .some((match) => skills.get(match[2] ?? "")?.userInvocationOnly)
  )
    return undefined;
  const text = prompt.replace(SKILL_MENTION_PATTERN, (mention, prefix: string, name: string) => {
    const skill = skills.get(name);
    if (!skill) return mention;
    return `${prefix}/${name}`;
  });
  return text;
}
