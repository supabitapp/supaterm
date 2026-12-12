import { isWhitespace, trimEndWhitespace } from "./text.ts";

type Atom = { readonly core: string; readonly trailingSep: string };
export type Atoms = { readonly leading: string; readonly items: ReadonlyArray<Atom> };

export function isCjk(ch: string): boolean {
  const code = ch.codePointAt(0) ?? 0;
  return (
    (code >= 0x3400 && code <= 0x4dbf) ||
    (code >= 0x4e00 && code <= 0x9fff) ||
    (code >= 0xf900 && code <= 0xfaff) ||
    (code >= 0x20000 && code <= 0x323af) ||
    (code >= 0x3000 && code <= 0x303f) ||
    (code >= 0xff01 && code <= 0xff60) ||
    (code >= 0xffe0 && code <= 0xffee)
  );
}

const charAt = (text: string, at: number) => String.fromCodePoint(text.codePointAt(at)!);

export const DASHES = String.fromCodePoint(0x2014, 0x2013);
const isDash = (ch: string) => DASHES.includes(ch);

export function atomize(text: string): Atoms {
  let first = 0;
  while (first < text.length && isWhitespace(charAt(text, first)))
    first += charAt(text, first).length;
  const items: Atom[] = [];
  let pos = first;
  let end = first;
  let marked = false;
  while (pos < text.length) {
    const start = pos;
    if (pos >= end) {
      end = pos;
      while (end < text.length && !isWhitespace(charAt(text, end))) end += charAt(text, end).length;
      const token = text.slice(pos, end);
      marked = token.includes("://") || token.includes("@");
    }
    if (marked || text.startsWith("--", pos)) {
      pos = end;
    } else {
      const ch = charAt(text, pos);
      pos += ch.length;
      if (!isCjk(ch)) {
        while (pos < end) {
          const next = charAt(text, pos);
          if (isCjk(next) || isDash(next) || text.startsWith("--", pos)) break;
          pos += next.length;
        }
      }
    }
    const coreEnd = pos;
    while (pos < text.length) {
      const ch = charAt(text, pos);
      if (isWhitespace(ch) || isDash(ch)) pos += ch.length;
      else if (text.startsWith("--", pos) && pos === coreEnd) pos += 2;
      else break;
    }
    items.push({ core: text.slice(start, coreEnd), trailingSep: text.slice(coreEnd, pos) });
  }
  return { leading: text.slice(0, first), items };
}

export const modelWords = (atoms: Atoms) =>
  atoms.items.map((atom) => atom.core + trimEndWhitespace(atom.trailingSep));
