import { File, Paths } from "expo-file-system";

// Caches stay on this device and out of backups, so a restore never brings another device's answer.
const hintFile = () => new File(Paths.cache, "layout-has-hinge");
let hint: boolean | null | undefined;

function readHint() {
  if (hint !== undefined) return hint;
  try {
    const file = hintFile();
    const text = file.exists ? file.textSync() : null;
    hint = text === "true" ? true : text === "false" ? false : null;
  } catch {
    hint = null;
  }
  return hint;
}

/** Whether an earlier launch on this device reported no hinge. */
export function knownWithoutHinge(): boolean {
  return readHint() === false;
}

export function rememberLayoutHinge(hasHinge: boolean): void {
  if (readHint() === hasHinge) return;
  hint = hasHinge;
  try {
    hintFile().writeSync(String(hasHinge));
  } catch {
    hint = null;
  }
}
