import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";

import * as ServerConfig from "./config.ts";
import * as ProjectFileIo from "./projectFileIo.ts";

const limitFile = (file: FileSystem.File): FileSystem.File => ({
  [FileSystem.FileTypeId]: FileSystem.FileTypeId,
  stat: ProjectFileIo.withSlot(file.stat),
  sync: ProjectFileIo.withSlot(file.sync),
  seek: (...args) => file.seek(...args),
  read: (...args) => ProjectFileIo.withSlot(file.read(...args)),
  readAlloc: (...args) => ProjectFileIo.withSlot(file.readAlloc(...args)),
  truncate: (...args) => ProjectFileIo.withSlot(file.truncate(...args)),
  write: (...args) => ProjectFileIo.withSlot(file.write(...args)),
  writeAll: (...args) => ProjectFileIo.withSlot(file.writeAll(...args)),
});

export const layer = Layer.effect(
  FileSystem.FileSystem,
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const { stateDir, staticDir } = yield* ServerConfig.ServerConfig;
    const roots = staticDir === undefined ? [stateDir] : [stateDir, staticDir];
    const isInternal = (target: string) => {
      const absolute = path.resolve(target);
      return roots.some((root) => absolute === root || absolute.startsWith(root + path.sep));
    };

    const read = <A, E>(target: string, operation: Effect.Effect<A, E>) =>
      isInternal(target) ? operation : ProjectFileIo.read(operation);
    const change = <A, E, R>(
      target: string | undefined,
      operation: Effect.Effect<A, E, R>,
      other?: string,
    ) =>
      (target === undefined || isInternal(target)) && (other === undefined || isInternal(other))
        ? operation
        : ProjectFileIo.withSlot(operation);

    return FileSystem.make({
      ...fs,
      access: (file, options) => read(file, fs.access(file, options)),
      lstat: (file) => read(file, fs.lstat(file)),
      stat: (file) => read(file, fs.stat(file)),
      readDirectory: (file, options) => read(file, fs.readDirectory(file, options)),
      readDirectoryEntries: (file) => read(file, fs.readDirectoryEntries(file)),
      readFile: (file) => read(file, fs.readFile(file)),
      readLink: (file) => read(file, fs.readLink(file)),
      realPath: (file) => read(file, fs.realPath(file)),
      open: (file, options) => {
        const open = fs.open(file, options);
        return isInternal(file) ? open : ProjectFileIo.withSlot(open).pipe(Effect.map(limitFile));
      },
      writeFile: (file, data, options) => change(file, fs.writeFile(file, data, options)),
      makeDirectory: (file, options) => change(file, fs.makeDirectory(file, options)),
      makeTempDirectory: (options) => change(options?.directory, fs.makeTempDirectory(options)),
      makeTempDirectoryScoped: (options) =>
        change(options?.directory, fs.makeTempDirectoryScoped(options)),
      makeTempFile: (options) => change(options?.directory, fs.makeTempFile(options)),
      makeTempFileScoped: (options) => change(options?.directory, fs.makeTempFileScoped(options)),
      remove: (file, options) => change(file, fs.remove(file, options)),
      copy: (from, to, options) => change(from, fs.copy(from, to, options), to),
      copyFile: (from, to) => change(from, fs.copyFile(from, to), to),
      link: (from, to) => change(from, fs.link(from, to), to),
      rename: (from, to) => change(from, fs.rename(from, to), to),
      symlink: (from, to) => change(from, fs.symlink(from, to), to),
      chmod: (file, mode) => change(file, fs.chmod(file, mode)),
      chown: (file, uid, gid) => change(file, fs.chown(file, uid, gid)),
      truncate: (file, length) => change(file, fs.truncate(file, length)),
      utimes: (file, atime, mtime) => change(file, fs.utimes(file, atime, mtime)),
    });
  }),
);
