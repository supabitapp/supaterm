import { describe, expect, it } from "vite-plus/test";
import { atomize } from "./atoms.ts";
import { type Asr, parseRuntimeConfig, WIDTHS } from "./config.ts";
import { ACTION_NAMES } from "./crf.ts";
import { decodeLine, type Logits } from "./decode.ts";
import { CompoundVocabulary } from "./post.ts";
import { protectedTerms } from "./safety.ts";
import { cleanTranscript } from "./transcript.ts";

const fixture = (bias: Readonly<Record<number, number>> = {}, decode: object = {}) =>
  JSON.stringify({
    schema_version: 3,
    max_seq_len: 512,
    expected_folded_matmuls: 45,
    prefix_tokens: false,
    action_crf: {
      start: Array(15).fill(0),
      end: Array(15).fill(0),
      trans: Array.from({ length: 15 }, () => Array(15).fill(0)),
    },
    punct_pair: {
      weight: Array.from({ length: 9 }, () => Array(131).fill(0)),
      bias: Array.from({ length: 9 }, (_, edit) => bias[edit] ?? 0),
    },
    decode: { delete_openers: true, min_punct_edit_prob: 0.5, ...decode },
    schema: {
      heads: {
        action: ACTION_NAMES,
        punct_edit: [
          "KEEP_RAW",
          "STRIP_PUNCT",
          "SET_COMMA",
          "SET_PERIOD",
          "SET_QUESTION",
          "SET_EXCLAMATION",
          "SET_COLON",
          "SET_NEWLINE",
          "SET_BULLET",
        ],
        case_edit: ["KEEP_RAW", "CAP_FIRST", "LOWER_FIRST", "ALL_CAPS"],
        span: [
          "O",
          "B_NUMBER",
          "I_NUMBER",
          "B_EMAIL",
          "I_EMAIL",
          "B_URL",
          "I_URL",
          "B_CODE",
          "I_CODE",
          "B_UNIT",
          "I_UNIT",
        ],
      },
    },
  });

const config = (bias?: Readonly<Record<number, number>>) => parseRuntimeConfig(fixture(bias));

type Row = { action?: number; case?: number; span?: number };
const logits = (rows: readonly Row[]): Logits[] =>
  rows.map((row) => {
    const [action, left, right, caseRow, span] = WIDTHS.map((width) => new Float32Array(width));
    action![row.action ?? 0] = 20;
    caseRow![row.case ?? 0] = 20;
    span![row.span ?? 0] = 20;
    return { action: action!, left: left!, right: right!, case: caseRow!, span: span! };
  });
const keep = (count: number) => logits(Array.from({ length: count }, () => ({})));

const none = protectedTerms([]);
const decoded = (
  text: string,
  rows: readonly Logits[],
  bias?: Readonly<Record<number, number>>,
  asr: Asr = "qwen3",
) => decodeLine(atomize(text), rows, config(bias), asr, none).text;

describe("runtime config", () => {
  it("rejects wrong versions, dimensions, labels and thresholds", () => {
    expect(() => config()).not.toThrow();
    for (const [from, to] of [
      ['"schema_version":3', '"schema_version":4'],
      ["B_OPENER", "DELETE_OPENER"],
      ['"max_seq_len":512', '"max_seq_len":2'],
    ] as const) {
      expect(() => parseRuntimeConfig(fixture().replace(from, to))).toThrow();
    }
    const json = JSON.parse(fixture());
    json.punct_pair.weight = [[1]];
    expect(() => parseRuntimeConfig(JSON.stringify(json))).toThrow();
    expect(config().decode("qwen3").minNonseamPunctEditProb).toBe(Math.fround(0.85));
    expect(() => parseRuntimeConfig(fixture({}, { min_nonseam_punct_edit_prob: 1.1 }))).toThrow();
  });
});

describe("decodeLine", () => {
  it("keeps every byte when nothing changes, and unpunctuated non-seams cannot change", () => {
    for (const text of [
      "  So—um—the “useState”\t",
      "中文 and English。",
      "--no-verify  https://x.test/a--b",
      "“hi,” she said.",
    ]) {
      for (const asr of ["qwen3", "apple"] as const) {
        expect(decoded(text, keep(atomize(text).items.length), { 0: 20 }, asr)).toBe(text);
      }
    }
  });

  it("strips punctuation only at the deletion seam and keeps code", () => {
    const result = decodeLine(
      atomize("We can, uh, ship"),
      logits([{}, {}, { action: 3 }, {}]),
      config({ 1: 20 }),
      "qwen3",
      none,
    );
    expect(result.text).toBe("We can ship");
    expect(result.actions).toEqual(["keep", "keep", "filler", "keep"]);
    expect(decoded("useState uh, works", logits([{ case: 3 }, { action: 3 }, {}]), { 3: 20 })).toBe(
      "useState works",
    );
  });

  it("restores the whole structural span when it holds a protected word", () => {
    const result = decodeLine(
      atomize("I useState now"),
      logits([{ action: 8 }, { action: 10 }, {}]),
      config(),
      "qwen3",
      none,
    );
    expect(result.text).toBe("I useState now");
    expect(result.actions).toEqual(["keep", "keep", "keep"]);
    expect(result.restored).toBe(2);
  });

  it("moves a deleted tail's terminal and masks illegal edits", () => {
    const rows = logits([{}, {}, { action: 3 }]);
    expect(decoded("Ship it, uh.  ", rows, { 3: 20 })).toBe("Ship it.  ");
    expect(decoded("Ship it, uh.  ", rows, { 6: 40 })).toBe("Ship it,  ");
    expect(decoded("We can, ship", keep(3), { 3: 20 }, "parakeet")).toBe("We. can, ship.");
  });

  it("formats a number run with the next survivor's punctuation, never half a run", () => {
    expect(
      decoded("two hundred uh.", logits([{ span: 1 }, { span: 2 }, { action: 3 }]), { 3: 20 }),
    ).toBe("200.");
    expect(
      decoded("two hundred uh.", logits([{ span: 1 }, { span: 2, action: 3 }, { action: 3 }]), {
        0: 20,
      }),
    ).toBe("two");
  });

  it("repairs a punctuated recognizer's clause marks only above its threshold", () => {
    for (const asr of ["qwen3", "apple"] as const) {
      for (const [raw, edit, caseAt, caseEdit, expected] of [
        ["It runs. For an hour", 1, 2, 2, "It runs for an hour"],
        ["An hour, maybe later", 3, 2, 1, "An hour. Maybe later"],
        ["It runs. for an hour", 2, 0, 0, "It runs, for an hour"],
      ] as const) {
        const count = atomize(raw).items.length;
        const rows = logits(
          Array.from({ length: count }, (_, i) => (i === caseAt ? { case: caseEdit } : {})),
        );
        expect(decoded(raw, rows, { [edit]: 20 }, asr)).toBe(expected);
        expect(decoded(raw, keep(count), { [edit]: 2 }, asr)).toBe(raw);
      }
      expect(decoded("plain words stay", keep(3), { 3: 20 }, asr)).toBe("plain words stay");
    }
  });

  it("lets integers change seam punctuation but locks structured tokens", () => {
    for (const [word, expected] of [
      ["1800,", "1800?"],
      ["2026.", "2026?"],
      ["3.14,", "3.14,"],
      ["v3.6,", "v3.6,"],
      ["useState,", "useState,"],
      ["main.rs,", "main.rs,"],
      ["a_b,", "a_b,"],
      ["a-b,", "a-b,"],
      ["x@y.test,", "x@y.test,"],
    ] as const) {
      expect(decoded(`${word} uh`, logits([{}, { action: 3 }]), { 4: 20 })).toBe(expected);
    }
  });

  it("formats anchored clocks without changing other whitespace", () => {
    const raw = "  at 1800\tand from 9 to 17, 30 local  ";
    expect(decoded(raw, keep(atomize(raw).items.length), { 0: 20 })).toBe(
      "  at 18:00\tand from 9:00 to 17:30 local  ",
    );
  });

  it("locks the casing and punctuation of formatted spans", () => {
    for (const [raw, span, expected] of [
      ["use state", 7, "useState"],
      ["priya at example dot com", 3, "priya@example.com"],
      ["foo underscore bar", 7, "foo_bar"],
    ] as const) {
      const count = atomize(raw).items.length;
      for (const caseEdit of [1, 3]) {
        const rows = logits(
          Array.from({ length: count }, (_, i) =>
            i === 0 ? { span, case: caseEdit } : { span: span + 1 },
          ),
        );
        expect(decoded(raw, rows)).toBe(expected);
      }
    }
  });

  it("adds no layout at the end and locks CJK punctuation", () => {
    for (const edit of [7, 8]) {
      expect(decoded("hello uh", logits([{}, { action: 3 }]), { [edit]: 30 }, "parakeet")).toBe(
        "hello",
      );
    }
    expect(decoded("中文。", keep(atomize("中文。").items.length), { 3: 30 }, "parakeet")).toBe(
      "中文。",
    );
  });
});

describe("cleanTranscript", () => {
  const cleaned = (text: string, asr: Asr, score: (lines: readonly string[]) => Logits[][]) =>
    cleanTranscript(
      text,
      { asr, config: config({ 3: 20 }), terms: none, compounds: CompoundVocabulary.of([]) },
      async (lines) => score(lines),
    );

  it("cleans each spoken line with the recognizer's policy and keeps blank lines", async () => {
    for (const [asr, expected] of [
      ["qwen3", "  plain\twords\n\nnext "],
      ["apple", "  plain\twords\n\nnext "],
      ["parakeet", "  plain.\twords.\n\nnext. "],
    ] as const) {
      const text = await cleaned("  plain\twords\n\nnext ", asr, (lines) => {
        expect(lines).toEqual(["  plain\twords", "next "]);
        return lines.map((line) => keep(atomize(line).items.length));
      });
      expect(text).toBe(expected);
    }
  });

  it("fails as a whole when any line's scores do not fit", async () => {
    await expect(cleaned("first\nsecond", "parakeet", () => [keep(1), []])).rejects.toThrow();
  });
});
