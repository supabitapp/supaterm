import { resolveEventKeys } from "@supaterm/shared/keybindingMatching";

/**
 * What a new version of the file on disk means for an editor holding `baseline`. A change that
 * lands while a save is out is never the save's own unless it is the saved text itself.
 */
export function diskChange(input: {
  readonly source: string;
  readonly baseline: string;
  readonly dirty: boolean;
  readonly saving: string | null;
}): "follow" | "stale" | "settle" | "ignore" {
  if (input.saving !== null) return input.source === input.saving ? "ignore" : "stale";
  if (input.source === input.baseline) return input.dirty ? "settle" : "ignore";
  return input.dirty ? "stale" : "follow";
}

/** One change on disk the person has not settled. Each change is its own, even with the same text. */
export interface DiskChange {
  readonly source: string;
}

/** The warning after a save: the change the person saved over is settled, any later one stays. */
export const staleAfterSave = (now: DiskChange | null, overwrote: DiskChange | null) =>
  now === overwrote ? null : now;

/** Plain Cmd+S on macOS or Ctrl+S elsewhere; another modifier makes it a different shortcut. */
export const isSaveChord = (
  event: Pick<KeyboardEvent, "key" | "code" | "metaKey" | "ctrlKey" | "shiftKey" | "altKey">,
  mac: boolean,
) =>
  (mac ? event.metaKey && !event.ctrlKey : event.ctrlKey && !event.metaKey) &&
  !event.shiftKey &&
  !event.altKey &&
  resolveEventKeys(event).has("s");

export function workflowFileName(value: string) {
  const trimmed = value.trim();
  const file = /\.(ts|mts|js|mjs)$/.test(trimmed) ? trimmed : `${trimmed}.ts`;
  return /^[A-Za-z0-9_][\w.-]*\.(ts|mts|js|mjs)$/.test(file) ? file : null;
}

export function workflowStarter(
  file: string,
  approval?: { readonly question: string; readonly approve: string; readonly decline: string },
) {
  const name = file.replace(/\.[^.]+$/, "");
  const body = approval
    ? `const answer = yield* ask("review", {
      title: ${JSON.stringify(approval.question)},
      choices: ${JSON.stringify([approval.approve, approval.decline])},
    });
    if (Option.isNone(answer) || answer.value.choice !== ${JSON.stringify(approval.approve)}) {
      return yield* stop(${JSON.stringify(approval.decline)});
    }
    return answer.value;`
    : 'return yield* step("first", { returns: Schema.String }, Effect.succeed("Done"));';
  const source = `const { workflow, ${approval ? "ask, stop" : "step"} } = Supaterm;

workflow(
  ${JSON.stringify(name)},
  { version: 1, payload: Schema.Struct({}) },
  Effect.fn(function* () {
    ${body}
  }),
);
`;
  return source;
}
