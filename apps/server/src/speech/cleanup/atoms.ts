// Ported from Hex (https://github.com/anomalyco/hex), MIT License, Copyright (c) 2026 Christopher Langton.

export type Atom = { readonly core: string; readonly trailingSep: string };
export type Atoms = { readonly leading: string; readonly items: readonly Atom[] };

const WHITE_SPACE = /\p{White_Space}/u;
const TRAILING_WHITE_SPACE = /\p{White_Space}+$/u;
const EM_DASH = 0x2014;
const EN_DASH = 0x2013;

const isCjkCodePoint = (cp: number) =>
  (cp >= 0x3400 && cp <= 0x4dbf) ||
  (cp >= 0x4e00 && cp <= 0x9fff) ||
  (cp >= 0xf900 && cp <= 0xfaff) ||
  (cp >= 0x20000 && cp <= 0x323af) ||
  (cp >= 0x3000 && cp <= 0x303f) ||
  (cp >= 0xff01 && cp <= 0xff60) ||
  (cp >= 0xffe0 && cp <= 0xffee);

const isWhiteSpace = (cp: number) =>
  cp === 0x20 ||
  (cp >= 0x09 && cp <= 0x0d) ||
  (cp > 0x7f && WHITE_SPACE.test(String.fromCodePoint(cp)));

const isDash = (cp: number) => cp === EM_DASH || cp === EN_DASH;

const codePointAt = (text: string, pos: number) => text.codePointAt(pos) ?? 0;

const width = (cp: number) => (cp > 0xffff ? 2 : 1);

const findFrom = (text: string, pos: number, match: (cp: number) => boolean) => {
  while (pos < text.length) {
    const cp = codePointAt(text, pos);
    if (match(cp)) return pos;
    pos += width(cp);
  }
  return text.length;
};

export function isCjk(ch: string): boolean {
  return isCjkCodePoint(codePointAt(ch, 0));
}

export function atomize(text: string): Atoms {
  const first = findFrom(text, 0, (cp) => !isWhiteSpace(cp));
  const items: Atom[] = [];
  let pos = first;
  while (pos < text.length) {
    const start = pos;
    const end = findFrom(text, pos, isWhiteSpace);
    const token = text.slice(pos, end);
    if (token.includes("://") || token.includes("@") || token.startsWith("--")) {
      pos = end;
    } else {
      const cp = codePointAt(text, pos);
      pos += width(cp);
      if (!isCjkCodePoint(cp)) {
        while (pos < end) {
          const next = codePointAt(text, pos);
          if (isCjkCodePoint(next) || isDash(next) || text.startsWith("--", pos)) break;
          pos += width(next);
        }
      }
    }
    const coreEnd = pos;
    while (pos < text.length) {
      const cp = codePointAt(text, pos);
      if (isWhiteSpace(cp) || isDash(cp)) {
        pos += width(cp);
      } else if (pos === coreEnd && text.startsWith("--", pos)) {
        pos += 2;
      } else {
        break;
      }
    }
    items.push({ core: text.slice(start, coreEnd), trailingSep: text.slice(coreEnd, pos) });
  }
  return { leading: text.slice(0, first), items };
}

export function modelWords(atoms: Atoms): string[] {
  return atoms.items.map((atom) => atom.core + atom.trailingSep.replace(TRAILING_WHITE_SPACE, ""));
}
