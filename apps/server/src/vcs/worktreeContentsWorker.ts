// oxlint-disable effecttsgo/node-builtin-import, supaterm/no-global-process-runtime -- isolated CLI worker; no server runtime is loaded here.
import type * as NodeFS from "node:fs";
import * as NodePath from "node:path";

export function removeWorktreeContents(worktreePath: string) {
  // Electron's `node:fs` never unlinks `.asar` files; `original-fs` is its unpatched fs.
  const fs =
    (process.getBuiltinModule("original-fs") as typeof NodeFS | undefined) ??
    process.getBuiltinModule("node:fs");
  // Links move as links, so nothing outside the tree is followed. `from` goes only once empty.
  const movedLinks: string[] = [];
  const restoreEntry = (entry: NodeFS.Dirent, source: string, target: string) => {
    if (entry.isSymbolicLink()) {
      if (process.platform === "win32") {
        if (fs.lstatSync(target, { throwIfNoEntry: false })) {
          throw new Error(`cannot restore worktree link at '${target}'`);
        }
        return fs.renameSync(source, target);
      }
      fs.symlinkSync(fs.readlinkSync(source), target);
    } else {
      try {
        fs.linkSync(source, target);
      } catch (cause) {
        if (
          !entry.isFile() ||
          !(cause instanceof Error && "code" in cause) ||
          !["ENOTSUP", "EOPNOTSUPP", "EPERM", "EMLINK", "ENOSYS"].includes(String(cause.code))
        )
          throw cause;
        fs.copyFileSync(source, target, fs.constants.COPYFILE_EXCL);
      }
    }
    fs.unlinkSync(source);
  };
  const moveTree = (from: string, to: string, restoring: boolean) => {
    const { mode } = fs.statSync(from);
    // Moving back, a directory that was never removed is already there and keeps its mode.
    const created = fs.mkdirSync(to, { recursive: true }) !== undefined;
    if (!created && !fs.lstatSync(to).isDirectory()) {
      throw new Error(`cannot restore worktree directory at '${to}'`);
    }
    const entries = fs.readdirSync(from, { withFileTypes: true });
    // `.git` moves last, so a worktree whose move was killed is still one.
    entries.sort((a, b) => Number(a.name === ".git") - Number(b.name === ".git"));
    let failure: unknown;
    for (const entry of entries) {
      const source = NodePath.join(from, entry.name);
      const target = NodePath.join(to, entry.name);
      try {
        if (entry.isDirectory()) moveTree(source, target, restoring);
        else if (restoring) restoreEntry(entry, source, target);
        else {
          fs.renameSync(source, target);
          if (entry.isSymbolicLink()) movedLinks.push(target);
        }
      } catch (cause) {
        if (!restoring) throw cause;
        failure ??= cause;
      }
    }
    if (created) fs.chmodSync(to, mode);
    if (failure !== undefined) throw failure;
    fs.rmdirSync(from);
  };
  // Beside the worktree, so the moves stay on its filesystem.
  const aside = fs.mkdtempSync(`${worktreePath}.removing-`);
  try {
    moveTree(worktreePath, aside, false);
  } catch (cause) {
    try {
      moveTree(aside, worktreePath, true);
    } catch (restoreCause) {
      // oxlint-disable-next-line eslint/preserve-caught-error -- the AggregateError below carries both this error and the original
      throw new Error(`could not put back the files moved to '${aside}'`, {
        cause: new AggregateError([cause, restoreCause]),
      });
    }
    throw cause;
  }
  // A link into the worktree, such as a junction Next.js keeps in `.next`, now points nowhere.
  // Electron 44's rmSync on Windows returns without deleting anything from a tree that holds one.
  for (const link of movedLinks) fs.unlinkSync(link);
  fs.rmSync(aside, { recursive: true, force: true, maxRetries: 3 });
  if (fs.existsSync(aside)) throw new Error(`'${aside}' is still there after deleting it`);
}
