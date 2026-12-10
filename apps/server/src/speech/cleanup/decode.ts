// Ported from Hex (https://github.com/anomalyco/hex), MIT License, Copyright (c) 2026 Christopher Langton.
import { type Atoms, isCjk } from "./atoms.ts";
import { formatClockText } from "./clock.ts";
import type { Asr, DecodeSettings, RuntimeConfig } from "./config.ts";
import { actionCrf, gatedViterbi, spanCrf, viterbi } from "./crf.ts";
import { formatWithPunctuation, type ItnKind } from "./itn.ts";
import {
  type Action,
  caseLocked,
  enforceSafety,
  isDelete,
  type ProtectedTerms,
  surfaceLocked,
} from "./safety.ts";

export type Logits = {
  readonly action: Float32Array;
  readonly left: Float32Array;
  readonly right: Float32Array;
  readonly case: Float32Array;
  readonly span: Float32Array;
};

const f32 = Math.fround;
const ZERO_PROJECTION = new Float32Array(64);
const ITN_KINDS: readonly ItnKind[] = ["number", "email", "url", "code", "unit"];
const CLOSERS = /["'”’)\]}]+$/u;
const cjkAt = (ch: string | undefined) => ch !== undefined && isCjk(ch);

const actionOf = (state: number): Action =>
  state === 0
    ? "keep"
    : state <= 2
      ? "opener"
      : state <= 6
        ? "filler"
        : state <= 10
          ? "restart"
          : "correction";

const winner = (logits: ArrayLike<number>, floor: number) => {
  let peak = Number.NEGATIVE_INFINITY;
  for (let i = 0; i < logits.length; i += 1) peak = Math.max(peak, logits[i]!);
  let best = 0;
  while (best < logits.length && logits[best] !== peak) best += 1;
  let total = 0;
  for (let i = 0; i < logits.length; i += 1) total += Math.exp(f32(logits[i]! - peak));
  return 1 / total >= floor ? best : 0;
};

const casing = (raw: string, edit: number) => {
  const [first, ...rest] = Array.from(raw);
  if (first === undefined) return "";
  switch (edit) {
    case 1:
      return first.toUpperCase() + rest.join("");
    case 2:
      return first.toLowerCase() + rest.join("");
    case 3:
      return raw.toUpperCase();
    default:
      return raw;
  }
};

const MARKS = ["", "", ",", ".", "?", "!", ":"];

const punctuation = (
  core: string,
  sep: string,
  edit: number,
  next: string | undefined,
): [string, string] => {
  if (edit === 0 || (next === undefined && (edit === 7 || edit === 8))) return [core, sep];
  const end = core.length - (CLOSERS.exec(core)?.[0].length ?? 0);
  const bare = core.slice(0, end).replace(/[,.?!;:—–]+$/u, "");
  const out = `${bare}${MARKS[edit] ?? ""}${core.slice(end)}`;
  let gap = Array.from(sep)
    .filter((ch) => !/^[\u2013\u2014-]$/u.test(ch))
    .join("");
  if (edit === 7) gap = "\n";
  else if (edit === 8) gap = "\n- ";
  else if (
    gap === "" &&
    sep !== "" &&
    next !== undefined &&
    !cjkAt(Array.from(next)[0]) &&
    !cjkAt(Array.from(bare).at(-1))
  )
    gap = " ";
  return [out, gap];
};

const endsWithClauseMark = (core: string) => /[,.?!;:]$/u.test(core.replace(CLOSERS, ""));
const hasDashSeparator = (sep: string) => /[—–]|--/u.test(sep);

function render(
  atoms: Atoms,
  logits: readonly Logits[],
  actions: readonly Action[],
  spans: readonly number[],
  config: RuntimeConfig,
  decode: DecodeSettings,
  asr: Asr,
) {
  const punctuated = asr !== "parakeet";
  const kept = actions.flatMap((action, i) => (isDelete(action) ? [] : [i]));
  let out = atoms.leading;
  let m = 0;
  while (m < kept.length) {
    const start = kept[m]!;
    let i = start;
    let core = atoms.items[i]!.core;
    let consumed = 1;
    if (decode.useItn && spans[i]! % 2 === 1) {
      let end = i + 1;
      while (end < actions.length && spans[end] === spans[i]! + 1) end += 1;
      const formatted = actions.slice(i, end).every((action) => !isDelete(action))
        ? formatWithPunctuation(
            ITN_KINDS[(spans[i]! - 1) / 2]!,
            atoms.items.slice(i, end).map((atom) => atom.core),
          )
        : undefined;
      if (formatted !== undefined) {
        core = formatted;
        consumed = end - i;
        i = end - 1;
      }
    }
    const atom = atoms.items[i]!;
    const next = kept[m + consumed];
    const right = next ?? actions.length;
    const seam = right > i + 1;
    const features = [
      ...logits[i]!.left,
      ...(next === undefined ? ZERO_PROJECTION : logits[next]!.right),
      seam ? 1 : 0,
      atom.core.endsWith(",") || hasDashSeparator(atom.trailingSep) ? 1 : 0,
      atoms.items
        .slice(i + 1, right)
        .some((between) => /[.?!]$/u.test(between.core.replace(CLOSERS, "")))
        ? 1
        : 0,
    ];
    const rawPunct = endsWithClauseMark(atom.core) || hasDashSeparator(atom.trailingSep);
    const scores = config.punctPair.weight.map((weights, edit) => {
      let sum = 0;
      for (let k = 0; k < weights.length; k += 1) sum = f32(sum + f32(weights[k]! * features[k]!));
      const allowed =
        edit === 0 ||
        ((punctuated
          ? (seam || rawPunct) && edit >= 1 && edit <= 4
          : seam || (!rawPunct && edit >= 2 && edit <= 4)) &&
          !(next === undefined && (edit === 7 || edit === 8)));
      return allowed ? f32(config.punctPair.bias[edit]! + sum) : Number.NEGATIVE_INFINITY;
    });
    const span = atoms.items.slice(start, i + 1);
    const punct =
      surfaceLocked(core) || span.some((item) => surfaceLocked(item.core))
        ? 0
        : winner(
            scores,
            punctuated && !seam ? decode.minNonseamPunctEditProb : decode.minPunctEditProb,
          );
    const caseEdit =
      caseLocked(core) || span.some((item) => caseLocked(item.core))
        ? 0
        : winner(logits[start]!.case, decode.minCaseEditProb);
    const trailing =
      next === undefined && seam ? atoms.items.at(-1)!.trailingSep : atom.trailingSep;
    const [text, sep] = punctuation(
      casing(core, caseEdit),
      trailing,
      punct,
      next === undefined ? undefined : atoms.items[next]!.core,
    );
    out += text + sep;
    m += consumed;
  }
  return decode.useItn ? formatClockText(out) : out;
}

export function decodeLine(
  atoms: Atoms,
  logits: readonly Logits[],
  config: RuntimeConfig,
  asr: Asr,
  terms: ProtectedTerms,
): { readonly text: string; readonly actions: readonly Action[]; readonly restored: number } {
  if (atoms.items.length !== logits.length)
    throw new Error("The cleanup model scored a different number of words.");
  const decode = config.decode(asr);
  const emissions = logits.map(({ action }) =>
    decode.deleteOpeners
      ? action
      : action.map((value, state) =>
          state === 1 || state === 2 ? Number.NEGATIVE_INFINITY : value,
        ),
  );
  const states = gatedViterbi(
    actionCrf(config.actionCrf, decode.keepBias),
    emissions,
    decode.minSpanProb,
  );
  const spans = viterbi(
    spanCrf(),
    logits.map(({ span }) => span),
  );
  const actions = states.map(actionOf);
  const restored = enforceSafety(
    atoms.items.map((atom) => atom.core),
    actions,
    states.map((state) => state >= 11),
    terms,
  );
  return {
    text: render(atoms, logits, actions, spans, config, decode, asr),
    actions,
    restored,
  };
}
