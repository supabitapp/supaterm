export const SYSTEM_LANGUAGE = "system";

// Menus show `native` so a user can find theirs from any UI language.
const LANGUAGE_NAMES: Readonly<
  Record<string, { readonly native: string; readonly english: string }>
> = {
  en: { native: "English", english: "English" },
  de: { native: "Deutsch", english: "German" },
  es: { native: "Español", english: "Spanish" },
  fr: { native: "Français", english: "French" },
  ja: { native: "日本語", english: "Japanese" },
  ko: { native: "한국어", english: "Korean" },
  "pt-BR": { native: "Português (Brasil)", english: "Portuguese (Brazil)" },
  ru: { native: "Русский", english: "Russian" },
  sv: { native: "Svenska", english: "Swedish" },
  zh: { native: "中文（简体）", english: "Chinese (Simplified)" },
};

export function nativeLanguageName(locale: string): string {
  return LANGUAGE_NAMES[locale]?.native ?? locale;
}

/** Names that find the Language setting in settings search: each language's own and its English one. */
export function languageSearchTerms(locales: ReadonlyArray<string>): ReadonlyArray<string> {
  return locales.flatMap((locale) => {
    const names = LANGUAGE_NAMES[locale];
    return names ? [names.native, names.english] : [locale];
  });
}

// Our `zh` is Simplified, so Traditional tags only match an exact locale.
const TRADITIONAL_CHINESE = /^zh-(hant|tw|hk|mo)\b/;

function matchSupportedLocale(tag: string, supported: ReadonlyArray<string>): string | undefined {
  const normalized = tag.trim().toLowerCase().replaceAll("_", "-");
  const language = normalized.split("-")[0];
  // BCP 47 extensions (`-u-nu-latn`, `-x-…`) start at a single-character subtag.
  const base = normalized.split(/-[0-9a-z](?=-|$)/)[0];
  const exact = supported.find((locale) => {
    const candidate = locale.toLowerCase();
    return candidate === normalized || candidate === base;
  });
  if (exact || TRADITIONAL_CHINESE.test(normalized)) return exact;
  return supported.find((locale) => locale.toLowerCase() === language);
}

/** Saved setting to active locale; "system" and unknown values follow the host's languages. */
export function resolveLocale(
  language: string,
  systemLocales: ReadonlyArray<string>,
  supported: ReadonlyArray<string>,
  fallback: string,
): string {
  return resolveLocaleSelection(language, systemLocales, supported, fallback).catalogLocale;
}

/** Keep the matching system tag for regional formats while loading a supported catalog. */
export function resolveLocaleSelection(
  language: string,
  systemLocales: ReadonlyArray<string>,
  supported: ReadonlyArray<string>,
  fallback: string,
): { readonly catalogLocale: string; readonly formattingLocale: string } {
  if (supported.includes(language)) return { catalogLocale: language, formattingLocale: language };
  for (const tag of systemLocales) {
    const match = matchSupportedLocale(tag, supported);
    if (match) return { catalogLocale: match, formattingLocale: tag.trim().replaceAll("_", "-") };
  }
  return { catalogLocale: fallback, formattingLocale: fallback };
}

const WEEKDAY_INDEXES = [0, 1, 2, 3, 4, 5, 6] as const;
type WeekdayIndex = (typeof WEEKDAY_INDEXES)[number];

type LocaleWithWeekInfo = Intl.Locale & {
  readonly weekInfo?: { readonly firstDay: number };
  getWeekInfo?: () => { readonly firstDay: number };
};

/**
 * First weekday of a locale as a `Date#getDay` index (0 is Sunday), or
 * `undefined` when the runtime has no week data, so callers keep their own
 * default.
 */
export function resolveWeekStartsOn(locale: string | undefined): WeekdayIndex | undefined {
  try {
    const resolved: LocaleWithWeekInfo = new Intl.Locale(
      locale ?? Intl.DateTimeFormat().resolvedOptions().locale,
    );
    // Week info counts Monday as 1 and Sunday as 7.
    const firstDay = resolved.getWeekInfo?.().firstDay ?? resolved.weekInfo?.firstDay;
    return firstDay === undefined ? undefined : WEEKDAY_INDEXES[firstDay % 7];
  } catch {
    return undefined;
  }
}
