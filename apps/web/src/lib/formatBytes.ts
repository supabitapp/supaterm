import { getFormattingLocale } from "../i18n/runtime";

const formats = new Map<string, Intl.NumberFormat>();

export function formatFixed(value: number, digits: number): string {
  const locale = getFormattingLocale();
  const key = `${locale}:${digits}`;
  let format = formats.get(key);
  if (!format) {
    format = new Intl.NumberFormat(locale, {
      minimumFractionDigits: digits,
      maximumFractionDigits: digits,
      useGrouping: false,
    });
    formats.set(key, format);
  }
  return format.format(value);
}

function roundScaled(value: number): { readonly rounded: number; readonly digits: number } {
  const twoDecimals = Number(value.toFixed(2));
  if (twoDecimals < 10) return { rounded: twoDecimals, digits: 2 };
  const oneDecimal = Number(value.toFixed(1));
  if (oneDecimal < 100) return { rounded: oneDecimal, digits: 1 };
  return { rounded: Number(value.toFixed(0)), digits: 0 };
}

const BYTE_UNITS = ["B", "KB", "MB", "GB", "TB"] as const;

function scaleBytes(value: number) {
  if (Math.round(value) < 1_024) return { unitIndex: 0, rounded: Math.round(value), digits: 0 };
  let next = value / 1_024;
  let unitIndex = 1;
  let scaled = roundScaled(next);
  // Pick the unit after rounding, so 1023.6 KB reads "1.00 MB", not "1024 KB".
  while (scaled.rounded >= 1_024 && unitIndex < BYTE_UNITS.length - 1) {
    next /= 1_024;
    unitIndex += 1;
    scaled = roundScaled(next);
  }
  return { unitIndex, ...scaled };
}

export function formatBytes(value: number): string {
  const { unitIndex, rounded, digits } = scaleBytes(value);
  return `${formatFixed(rounded, digits)} ${BYTE_UNITS[unitIndex]}`;
}

export function formatBytesRatio(used: number, total: number): string {
  const { unitIndex, rounded, digits } = scaleBytes(total);
  return `${formatFixed(used / 1_024 ** unitIndex, digits)} / ${formatFixed(rounded, digits)} ${BYTE_UNITS[unitIndex]}`;
}
