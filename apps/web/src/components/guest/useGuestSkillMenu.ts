import { GUEST_SKILLS_ROUTE, GuestSkills, ProviderDriverKind } from "@supaterm/contracts";
import { formatProviderSkillDisplayName } from "@supaterm/shared/inlineSkills";
import { detectComposerTrigger } from "@supaterm/shared/composerTrigger";
import * as Schema from "effect/Schema";
import { useId, useRef, useState, type KeyboardEvent, type RefObject } from "react";

import { searchProviderSkills } from "../../providerSkillSearch";
import type { ComposerCommandItem } from "../chat/ComposerCommandMenu";
import type { GuestConnection } from "./guestConnection";

const decodeSkills = Schema.decodeUnknownSync(GuestSkills);
const UNKNOWN_DRIVER = ProviderDriverKind.make("unknown");
type SkillItem = Extract<ComposerCommandItem, { type: "skill" }>;

async function fetchSkills(
  connection: GuestConnection,
): Promise<ReadonlyArray<SkillItem["skill"]>> {
  const response = await connection.request(GUEST_SKILLS_ROUTE);
  if (!response.ok) return [];
  return decodeSkills(await response.json()).skills.map((skill) => ({
    ...skill,
    enabled: true,
    // The host keeps its paths. The list reads this one only to tell a skill's source.
    path: skill.name,
  }));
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
  const [highlighted, setHighlighted] = useState<string | null>(null);
  const [dismissed, setDismissed] = useState<number | null>(null);
  const found = detectComposerTrigger(text, caret);
  const trigger =
    found?.kind === "skill" && found.rangeStart !== dismissed && (skills?.length ?? 1) > 0
      ? found
      : null;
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
  const active = items.find(({ id }) => id === highlighted) ?? items[0] ?? null;

  const track = (value: string, next: number) => {
    setCaret(next);
    const at = detectComposerTrigger(value, next);
    if (at?.kind !== "skill") {
      setDismissed(null);
      return;
    }
    if (requested.current) return;
    requested.current = true;
    fetchSkills(connection).then(setSkills, () => {
      requested.current = false;
    });
  };
  const pick = (item: ComposerCommandItem) => {
    if (trigger === null || item.type !== "skill") return;
    const inserted = `$${item.skill.name} `;
    const rest = text.slice(trigger.rangeEnd).replace(/^ /, "");
    const next = trigger.rangeStart + inserted.length;
    onPick(text.slice(0, trigger.rangeStart) + inserted + rest, next);
    setCaret(next);
    inputRef.current?.focus();
  };
  /** True once the key belonged to the menu. */
  const onKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>): boolean => {
    if (trigger === null || event.nativeEvent.isComposing) return false;
    if (event.key === "Escape") {
      setDismissed(trigger.rangeStart);
    } else if (active === null) {
      return false;
    } else if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      const step = event.key === "ArrowDown" ? 1 : items.length - 1;
      setHighlighted(items[(items.indexOf(active) + step) % items.length]!.id);
    } else if ((event.key === "Enter" && !event.shiftKey && !event.altKey) || event.key === "Tab") {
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
    activeId: active?.id ?? null,
    highlight: setHighlighted,
    dismiss: () => setDismissed(trigger?.rangeStart ?? null),
    track,
    pick,
    onKeyDown,
  };
}
