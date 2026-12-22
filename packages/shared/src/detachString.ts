/** V8 substrings keep their whole source string alive; copy one before retaining it. */
export const detachString = (text: string): string =>
  Buffer.from(text, "utf16le").toString("utf16le");
