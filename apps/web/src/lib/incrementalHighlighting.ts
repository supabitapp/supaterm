import {
  createHastElement,
  createTextNodeElement,
  renderTokenLines,
  type DiffsHighlighter,
  type DiffsStreamTokenizer,
  type DiffsThemeNames,
  type ThemedToken,
} from "@pierre/diffs";
export function highlightCodeToHast(
  highlighter: DiffsHighlighter,
  code: string,
  language: string,
  theme: DiffsThemeNames,
) {
  return highlightedDocument(highlighter.codeToTokens(code, { lang: language, theme }));
}

export interface HighlightedDocument {
  type: "root";
  children: Array<ReturnType<typeof createHastElement>>;
}

function highlightedDocument(
  highlighter: DiffsHighlighter,
  themeName: DiffsThemeNames,
  children: ReturnType<typeof renderTokenLines>,
): HighlightedDocument {
  const theme = highlighter.getTheme(themeName);
  return {
    type: "root" as const,
    children: [
      createHastElement({
        tagName: "pre",
        properties: {
          class: "diffs",
          style: `color:${theme.fg};background-color:${theme.bg}`,
          tabIndex: 0,
        },
        children: [createHastElement({ tagName: "code", children })],
      }),
    ],
  };
}

export function highlightCodeDocument(
  highlighter: DiffsHighlighter,
  code: string,
  language: string,
  theme: DiffsThemeNames,
) {
  const { tokens } = highlighter.codeToTokens(code, { lang: language, theme });
  const children = renderTokenLines(tokens, { cacheHtmlStyles: true }).flatMap((line, index) =>
    index === 0 ? [line] : [createTextNodeElement("\n"), line],
  );
  return highlightedDocument(highlighter, theme, children);
}

export function createIncrementalHighlightedDocument(
  highlighter: DiffsHighlighter,
  language: string,
  theme: DiffsThemeNames,
) {
  let stream: DiffsStreamTokenizer | undefined;
  let source = "";
  // Each stream tokenizer holds a WebAssembly instance, and browsers run out near a hundred, so a
  // disposed fence repeats its last document without creating another.
  let last: { code: string; document: ReturnType<typeof highlightCodeToHast> } | undefined;
  let completed: ReturnType<typeof renderTokenLines> = [];

  const dispose = () => {
    stream?.dispose();
    stream = undefined;
    source = "";
    completed = [];
  };

  function highlight(code: string) {
    // ANSI and partial CRLF sequences need the full-source normalization path.
    if (language === "ansi" || code.includes("\r")) {
      dispose();
      return highlightCodeToHast(highlighter, code, language, theme);
    }
    // A streaming fence ends its open line with a newline the next chunk moves past, so the
    // tokenizer takes the text before it and a throwaway clone renders the newline.
    const input = code.endsWith("\n") ? code.slice(0, -1) : code;
    if (!input.startsWith(previous)) dispose();
    // Created on first use so an unknown language throws inside the caller's fallback.
    shell ??= highlighter.codeToTokens("", options);
    tokenizer ??= highlighter.createStreamTokenizer(options);
    const update = tokenizer.enqueue(input.slice(previous.length));
    if (update instanceof Promise) {
      dispose();
      void update.catch(() => {});
      return highlightCodeToHast(highlighter, code, language, theme);
    }
    previous = input;
    let line: ThemedToken[] = [];
    for (const token of update.stable) {
      if (token.content === "\n") {
        completedLines.push(...renderTokenLines([line], {}));
        line = [];
      } else line.push(token);
    }
    let tail = [update.unstable];
    if (input !== code) {
      const preview = tokenizer.clone();
      const end = preview.enqueue("\n");
      preview.dispose();
      if (end instanceof Promise) {
        void end.catch(() => {});
        return highlightCodeToHast(highlighter, code, language, theme);
      }
      tail = [end.stable.slice(0, -1), end.unstable];
    }
    // Completed line nodes retain their identity while the final line changes.
    return highlightedDocument(shell, [...completedLines, ...renderTokenLines(tail, {})]);
  }

  return Object.assign(
    (code: string) => {
      if (last?.code === code) return last.document;
      const document = highlight(code);
      last = { code, document };
      return document;
    },
    { dispose },
  );
}
