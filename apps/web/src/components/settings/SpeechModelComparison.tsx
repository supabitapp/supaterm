import { speechLanguageLabel } from "@supaterm/client-runtime/speech-model-search";
import type { EnvironmentSpeechModel, SpeechBenchmarkTier } from "@supaterm/contracts/speech";
import { T, useLocale, Var } from "gt-react";

import { useFormattingLocale } from "../../i18n/I18nProvider";
import { cn } from "../../lib/utils";
import { compareLanguageLabels } from "./SpeechLanguageSelect";

export function useSpeechModelSizeFormatter() {
  const locale = useFormattingLocale();
  return (bytes: number) =>
    `${Math.round(bytes / 1024 / 1024).toLocaleString(locale, { useGrouping: false })} MB`;
}

const commonLanguages = [
  "en",
  "zh",
  "hi",
  "es",
  "fr",
  "bn",
  "pt",
  "id",
  "ur",
  "ru",
  "de",
  "ja",
  "mr",
  "vi",
  "te",
  "sw",
  "ha",
  "tr",
  "tl",
  "ta",
  "jw",
  "ko",
  "am",
  "th",
  "it",
  "gu",
  "kn",
  "yo",
];

export function orderSpeechLanguages(
  languages: readonly string[],
  preferred: readonly string[],
  locale = "en",
) {
  const order = [...new Set([...preferred, ...commonLanguages])];
  const rank = new Map(order.map((code, index) => [code, index]));
  return languages.toSorted(
    (left, right) =>
      (rank.get(left) ?? order.length) - (rank.get(right) ?? order.length) ||
      compareLanguageLabels(left, right, locale),
  );
}

const FACT_CELLS = [
  "col-start-2 row-start-1 @min-[28rem]/model:col-start-3",
  "col-start-2 row-start-2 @min-[28rem]/model:col-start-4 @min-[28rem]/model:row-start-1",
];

export function ModelBenchmarks({
  model,
  languages,
  tier,
  facts,
}: {
  model: EnvironmentSpeechModel;
  languages: readonly string[];
  tier: SpeechBenchmarkTier | undefined;
  /** Plain facts, such as language count and size, in the trailing columns after the scores. */
  facts: readonly string[];
}) {
  const locale = useLocale();
  const decimal = new Intl.NumberFormat(useFormattingLocale(), { maximumFractionDigits: 2 });
  const data = model.benchmark;
  const seconds = tier === undefined ? undefined : data?.secondsPer30s[tier];
  const visible = !data
    ? []
    : languages.length
      ? languages
      : [model.languages.find((code) => data.accuracy[code]) ?? model.languages[0]].filter(
          (code): code is string => code !== undefined,
        );
  return (
    <div className="mt-1 grid grid-cols-[minmax(0,1fr)_6rem] gap-x-3 gap-y-0.5 text-xs text-muted-foreground tabular-nums @min-[28rem]/model:grid-cols-[10.5rem_8.5rem_6.5rem_auto]">
      {visible.length > 0 ? (
        <div className="col-start-1 row-start-1 flex min-w-0 flex-col gap-y-0.5">
          {visible.map((code) => {
            const score = data?.accuracy[code];
            return (
              <span key={code}>
                {score ? (
                  <T>
                    <Var>{speechLanguageLabel(code, locale)}</Var>:{" "}
                    <strong className="font-medium text-foreground">
                      <Var>{score.grade}</Var>
                    </strong>{" "}
                    (<Var>{decimal.format(score.errorPercent)}</Var>% error)
                  </T>
                ) : (
                  <T>
                    <Var>{speechLanguageLabel(code, locale)}</Var>: not benchmarked
                  </T>
                )}
              </span>
            );
          })}
        </div>
      ) : null}
      {data ? (
        <span className="col-start-1 row-start-2 min-w-0 @min-[28rem]/model:col-start-2 @min-[28rem]/model:row-start-1">
          {seconds === undefined ? (
            <T>Speed: update server for this benchmark</T>
          ) : seconds === null ? (
            <T>Speed: not benchmarked</T>
          ) : (
            <T>
              Speed:{" "}
              <strong className="font-medium text-foreground">
                <Var>{decimal.format(seconds)}</Var> s
              </strong>{" "}
              / 30 s
            </T>
          )}
        </span>
      ) : null}
      {facts.map((fact, index) => (
        <span
          key={fact}
          className={cn("min-w-0", FACT_CELLS[FACT_CELLS.length - facts.length + index])}
        >
          {fact}
        </span>
      ))}
    </div>
  );
}
