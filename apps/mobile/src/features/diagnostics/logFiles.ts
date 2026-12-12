import { Directory, File, Paths } from "expo-file-system";
import { shareAsync } from "expo-sharing";
import type { LogRecord } from "react-native-nitro-loggerkit";

const LOG_BUDGET = 5 * 1024 * 1024;
const SEGMENT_BYTES = LOG_BUDGET / 10;
const WEEK_MS = 7 * 24 * 60 * 60 * 1000;
const folder = new Directory(Paths.cache, "diagnostic-logs");
const exportsFolder = new Directory(Paths.cache, "diagnostic-exports");
const listeners = new Set<() => void>();
type LogSize = number | "loading" | "failed";
let bytes: LogSize = "loading";
let expiresAt = 0;
let exportExpiresAt = 0;
let pending = Promise.resolve();
let active: File | undefined;

export const logSize = () => bytes;
export function subscribeLogSize(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

function setSize(size: LogSize) {
  if (bytes === size) return;
  bytes = size;
  for (const listener of listeners) listener();
}

function serialized<A>(operation: () => Promise<A>) {
  const result = pending.then(operation);
  pending = result.then(
    () => {},
    () => {
      active = undefined;
      setSize("failed");
    },
  );
  return result;
}

function segments() {
  return folder.exists
    ? folder
        .list()
        .filter((file): file is File => file instanceof File && /^\d+\.log$/.test(file.name))
        .sort((a, b) => a.name.localeCompare(b.name))
    : [];
}

function prune(now: number, reserve = 0) {
  if (now >= exportExpiresAt && exportsFolder.exists) exportsFolder.delete();
  const files = segments();
  let size = files.reduce((sum, file) => sum + file.size, 0);
  while (
    files.length &&
    (Number.parseInt(files[0]!.name, 10) <= now - WEEK_MS || size + reserve > LOG_BUDGET)
  ) {
    const file = files.shift()!;
    size -= file.size;
    file.delete();
  }
  expiresAt = files.length ? Number.parseInt(files[0]!.name, 10) + WEEK_MS : now + WEEK_MS;
  setSize(size);
  return files;
}

export function refreshLogs() {
  return serialized(async () => {
    active = prune(Date.now()).at(-1);
  });
}

function destination(now: number, incoming: number) {
  if (
    active?.exists &&
    now < expiresAt &&
    typeof bytes === "number" &&
    bytes + incoming <= LOG_BUDGET &&
    active.size + incoming <= SEGMENT_BYTES
  )
    return active;
  folder.create({ idempotent: true, intermediates: true });
  const last = prune(now, incoming).at(-1);
  return last && last.size + incoming <= SEGMENT_BYTES ? last : new File(folder, `${now}.log`);
}

export function writeLogs(records: readonly LogRecord[]) {
  return serialized(async () => {
    const text = records
      .map(
        (record) =>
          `${new Date(record.timestampMs).toISOString()} ${record.level.toUpperCase()} ${record.message} ${JSON.stringify(record.attributes)}\n`,
      )
      .join("");
    active = destination(Date.now(), text.length);
    await active.write(text, { append: true });
    setSize((typeof bytes === "number" ? bytes : 0) + text.length);
  });
}

export function clearLogs() {
  return serialized(async () => {
    if (folder.exists) folder.delete();
    if (exportsFolder.exists) exportsFolder.delete();
    active = undefined;
    setSize(0);
  });
}

export async function exportLogs() {
  const report = await serialized(async () => {
    const files = prune(Date.now());
    if (!files.length) return undefined;
    if (exportsFolder.exists) exportsFolder.delete();
    exportsFolder.create({ intermediates: true });
    const report = new File(exportsFolder, `Supaterm-logs-${Date.now()}.txt`);
    for (const file of files) await report.write(await file.text(), { append: true });
    exportExpiresAt = expiresAt;
    return report;
  });
  if (report) await shareAsync(report.uri, { mimeType: "text/plain", UTI: "public.plain-text" });
}
