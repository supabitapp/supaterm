// Ported from Hex (https://github.com/anomalyco/hex), MIT License, Copyright (c) 2026 Christopher Langton.
import * as Schema from "effect/Schema";
import { ACTION_NAMES, isValidCrf } from "./crf.ts";

export type Asr = "qwen3" | "parakeet" | "apple";

export const OUTPUTS = [
  "action_logits",
  "left_punct_proj",
  "right_punct_proj",
  "case_logits",
  "span_logits",
] as const;
export const WIDTHS = [15, 64, 64, 4, 11] as const;

const HEADS = {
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
} as const;

const Probability = Schema.Finite.check(Schema.isBetween({ minimum: 0, maximum: 1 }));
const DecodeJson = Schema.Struct({
  keep_bias: Schema.optionalKey(Schema.Finite),
  min_span_prob: Schema.optionalKey(Probability),
  min_punct_edit_prob: Schema.optionalKey(Probability),
  min_nonseam_punct_edit_prob: Schema.optionalKey(Probability),
  min_case_edit_prob: Schema.optionalKey(Probability),
  delete_openers: Schema.optionalKey(Schema.Boolean),
  use_itn: Schema.optionalKey(Schema.Boolean),
});
const Matrix = Schema.Array(Schema.Array(Schema.Finite));
const RuntimeJson = Schema.Struct({
  schema_version: Schema.Literal(3),
  max_seq_len: Schema.Int.check(Schema.isBetween({ minimum: 5, maximum: 512 })),
  action_crf: Schema.Struct({
    start: Schema.Array(Schema.Finite),
    end: Schema.Array(Schema.Finite),
    trans: Matrix,
  }),
  punct_pair: Schema.Struct({ weight: Matrix, bias: Schema.Array(Schema.Finite) }),
  prefix_tokens: Schema.optionalKey(Schema.Boolean),
  decode: Schema.optionalKey(DecodeJson),
  decode_by_asr: Schema.optionalKey(Schema.Record(Schema.String, DecodeJson)),
  schema: Schema.Struct({ heads: Schema.Record(Schema.String, Schema.Array(Schema.String)) }),
});

const DEFAULT_DECODE = {
  keepBias: 0.2,
  minSpanProb: 0.5,
  minPunctEditProb: 0.95,
  minNonseamPunctEditProb: Math.fround(0.85),
  minCaseEditProb: 0.95,
  deleteOpeners: false,
  useItn: true,
};
export type DecodeSettings = typeof DEFAULT_DECODE;

const decodeSettings = (json: typeof DecodeJson.Type | undefined): DecodeSettings => ({
  keepBias: json?.keep_bias ?? DEFAULT_DECODE.keepBias,
  minSpanProb: json?.min_span_prob ?? DEFAULT_DECODE.minSpanProb,
  minPunctEditProb: json?.min_punct_edit_prob ?? DEFAULT_DECODE.minPunctEditProb,
  // The source decoder reads this threshold and the punctuation readout as f32.
  minNonseamPunctEditProb: Math.fround(
    json?.min_nonseam_punct_edit_prob ?? DEFAULT_DECODE.minNonseamPunctEditProb,
  ),
  minCaseEditProb: json?.min_case_edit_prob ?? DEFAULT_DECODE.minCaseEditProb,
  deleteOpeners: json?.delete_openers ?? DEFAULT_DECODE.deleteOpeners,
  useItn: json?.use_itn ?? DEFAULT_DECODE.useItn,
});

const decodeRuntimeJson = Schema.decodeUnknownSync(Schema.fromJsonString(RuntimeJson));

export function parseRuntimeConfig(json: string) {
  const runtime = decodeRuntimeJson(json);
  if (!isValidCrf(runtime.action_crf, 15))
    throw new Error("The cleanup model's action CRF has the wrong shape.");
  const { weight, bias } = runtime.punct_pair;
  if (weight.length !== 9 || bias.length !== 9 || weight.some((row) => row.length !== 131))
    throw new Error("The cleanup model's punctuation readout has the wrong shape.");
  for (const [name, labels] of Object.entries(HEADS)) {
    const found = runtime.schema.heads[name];
    if (!found || found.length !== labels.length || found.some((label, i) => label !== labels[i]))
      throw new Error(`The cleanup model's ${name} labels do not match the decoder.`);
  }
  const byAsr = runtime.decode_by_asr ?? {};
  const base = decodeSettings(runtime.decode);
  return {
    maxSeqLen: runtime.max_seq_len,
    prefixTokens: runtime.prefix_tokens ?? false,
    actionCrf: runtime.action_crf,
    punctPair: { weight: weight.map((row) => row.map(Math.fround)), bias: bias.map(Math.fround) },
    decode: (asr: Asr) => (byAsr[asr] ? decodeSettings(byAsr[asr]) : base),
  };
}
export type RuntimeConfig = ReturnType<typeof parseRuntimeConfig>;
