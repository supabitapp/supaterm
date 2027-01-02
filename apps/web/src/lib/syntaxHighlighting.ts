import "@supaterm/client-runtime/highlighting-extensions";
import {
  getHighlighterIfLoaded,
  getSharedHighlighter,
  type DiffsHighlighter,
  type SupportedLanguages,
} from "@pierre/diffs";

import { PREFERRED_HIGHLIGHTER } from "./readableSyntaxTheme";
import { resolveDiffThemeName } from "./diffRendering";

export { PREFERRED_HIGHLIGHTER };

const highlighterPromiseCache = new Map<string, Promise<DiffsHighlighter>>();

export function getSyntaxHighlighterPromise(language: string): Promise<DiffsHighlighter> {
  const cached = highlighterPromiseCache.get(language);
  if (cached) return cached;

  const themes = { dark: resolveDiffThemeName("dark"), light: resolveDiffThemeName("light") };
  const loaded = getHighlighterIfLoaded({
    theme: themes,
    langs: [language as SupportedLanguages],
  });
  if (loaded) {
    // React's `use` reads a promise marked fulfilled without suspending. An unmarked one shows the
    // Suspense fallback, which React then keeps up for 300 ms.
    const fulfilled = Object.assign(Promise.resolve(loaded), {
      status: "fulfilled" as const,
      value: loaded,
    });
    highlighterPromiseCache.set(language, fulfilled);
    return fulfilled;
  }

  const promise = getSharedHighlighter({
    themes: Object.values(themes),
    langs: [language as SupportedLanguages],
    preferredHighlighter: PREFERRED_HIGHLIGHTER,
  }).catch((error) => {
    if (language === "text") {
      highlighterPromiseCache.delete(language);
      throw error;
    }
    return getSyntaxHighlighterPromise("text");
  });
  highlighterPromiseCache.set(language, promise);
  return promise;
}
