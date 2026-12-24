import { GUEST_SKILLS_ROUTE } from "@supaterm/contracts/guestShare";
import { GuestSkills } from "@supaterm/contracts/guestStream";
import { ProviderDriverKind } from "@supaterm/contracts/providerInstance";
import { formatProviderSkillDisplayName } from "@supaterm/shared/inlineSkills";
import {
  detectComposerTrigger,
  extendReplacementRangeForTrailingSpace,
  replaceTextRange,
} from "@supaterm/shared/composerTrigger";
import * as Schema from "effect/Schema";
import { useId, useRef, useState, type KeyboardEvent, type RefObject } from "react";

import { searchProviderSkills } from "../../providerSkillSearch";
import type { ComposerCommandItem } from "../chat/ComposerCommandMenu";
import { resolveComposerMenuActiveItemId } from "../chat/composerMenuHighlight";
import type { GuestConnection } from "./guestConnection";

const decodeSkills = Schema.decodeUnknownSync(GuestSkills);
const UNKNOWN_DRIVER = ProviderDriverKind.make("unknown");
type SkillItem = Extract<ComposerCommandItem, { type: "skill" }>;

async function fetchSkills(
  connection: GuestConnection,
): Promise<ReadonlyArray<SkillItem["skill"]>> {
  const response = await connection.request(GUEST_SKILLS_ROUTE);
  // Asked too fast, the list is worth asking for again. Any other refusal comes from an older host.
  if (response.status === 429) throw new Error("Too many requests.");
  if (!response.ok) return [];
  return decodeSkills(await response.json()).skills.map((skill) => ({
    ...skill,
    enabled: true,
    // The host keeps its paths. The list reads this one only to tell a skill's source.
    path: skill.name,
  }));
}

/** The `$name` the caret sits in. The app's `:name` puts a skill's text in the message instead. */
function skillTrigger(text: string, caret: number) {
  const found = detectComposerTrigger(text, caret);
  return found?.kind === "skill" && text[found.rangeStart] !== ":" ? found : null;
}

/** The skills to pick from while the caret sits in a `$name`, read when the first one is typed. */
export function useGuestSkillMenu({
  connection,
  inputRef,
  text,
  onPick,
}: {
  readonly connection: GuestConnection;
  readonly inputRef: RefObject<HTMLTextAreaElement | null>;
  readonly text: string;
  /** The text with the skill in place, and where the caret goes. */
  readonly onPick: (text: string, caret: number) => void;
}) {
  const listId = useId();
  const [skills, setSkills] = useState<ReadonlyArray<SkillItem["skill"]> | null>(null);
  const requested = useRef(false);
  const [caret, setCaret] = useState(0);
  const [highlighted, setHighlighted] = useState<{ id: string; query: string } | null>(null);
  const [dismissed, setDismissed] = useState<number | null>(null);
  const found = skillTrigger(text, caret);
  const trigger =
    found !== null && found.rangeStart !== dismissed && (skills?.length ?? 1) > 0 ? found : null;
  const items: SkillItem[] =
    trigger === null || skills === null
      ? []
      : searchProviderSkills(skills, trigger.query).map((skill) => ({
          id: skill.name,
          type: "skill",
          provider: UNKNOWN_DRIVER,
          skill,
          label: formatProviderSkillDisplayName(skill),
          description: skill.description ?? "",
        }));
  const activeId = resolveComposerMenuActiveItemId({
    items,
    highlightedItemId: highlighted?.id ?? null,
    currentSearchKey: trigger?.query ?? null,
    highlightedSearchKey: highlighted?.query ?? null,
    defaultToFirst: true,
  });
  const active = items.find(({ id }) => id === activeId) ?? null;
  const highlight = (id: string | null) =>
    setHighlighted(id === null || trigger === null ? null : { id, query: trigger.query });

  const track = (value: string, next: number) => {
    setCaret(next);
    if (skillTrigger(value, next) === null) {
      setDismissed(null);
      return;
    }
    if (requested.current) return;
    requested.current = true;
    fetchSkills(connection).then(setSkills, () => {
      requested.current = false;
      setSkills([]);
    });
  };
  const pick = (item: ComposerCommandItem) => {
    if (trigger === null || item.type !== "skill") return;
    const inserted = `$${item.skill.name} `;
    const end = extendReplacementRangeForTrailingSpace(text, trigger.rangeEnd, inserted);
    const next = replaceTextRange(text, trigger.rangeStart, end, inserted);
    onPick(next.text, next.cursor);
    setCaret(next.cursor);
    inputRef.current?.focus();
  };
  /** True once the key belonged to the menu. */
  const onKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>): boolean => {
    if (trigger === null || event.nativeEvent.isComposing) return false;
    const picks =
      (event.key === "Enter" && !event.shiftKey && !event.altKey) || event.key === "Tab";
    if (event.key === "Escape") {
      setDismissed(trigger.rangeStart);
    } else if (active === null) {
      // Until the list arrives, Enter would send half a skill's name.
      if (!picks || skills !== null) return false;
    } else if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      const step = event.key === "ArrowDown" ? 1 : items.length - 1;
      highlight(items[(items.indexOf(active) + step) % items.length]!.id);
    } else if (picks) {
      pick(active);
    } else {
      return false;
    }
    event.preventDefault();
    return true;
  };
  return {
    open: trigger !== null,
    loading: skills === null,
    listId,
    items,
    activeId,
    highlight,
    dismiss: () => setDismissed(trigger?.rangeStart ?? null),
    track,
    pick,
    onKeyDown,
  };
}
