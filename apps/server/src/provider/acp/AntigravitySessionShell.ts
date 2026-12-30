import { resolveCommandPath } from "@supaterm/shared/shell";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import * as Predicate from "effect/Predicate";

const isRunning = (pid: number) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return Predicate.isObject(error) && error.code === "EPERM";
  }
};

const quote = (value: string) => `'${value.replaceAll("'", `'\\''`)}'`;

const shimScript = (directory: string, shell: string) => `#!/bin/sh
supaterm_shim_dir=${quote(directory)}
supaterm_shim_path=":$PATH:"
case "$supaterm_shim_path" in
  *":$supaterm_shim_dir/bin:"*)
    supaterm_shim_path="\${supaterm_shim_path%%":$supaterm_shim_dir/bin:"*}:\${supaterm_shim_path#*":$supaterm_shim_dir/bin:"}"
    supaterm_shim_path="\${supaterm_shim_path#:}"
    PATH="\${supaterm_shim_path%:}"
    ;;
esac
if [ -n "$ANTIGRAVITY_ROOT_CONVERSATION_ID" ] &&
  [ -r "$supaterm_shim_dir/sessions/$ANTIGRAVITY_ROOT_CONVERSATION_ID" ]; then
  . "$supaterm_shim_dir/sessions/$ANTIGRAVITY_ROOT_CONVERSATION_ID"
fi
unset supaterm_shim_dir supaterm_shim_path
exec ${quote(shell)} "$@"
`;

export const makeAntigravitySessionShell = Effect.fn("makeAntigravitySessionShell")(
  function* (input: { readonly directory: string; readonly environment: NodeJS.ProcessEnv }) {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    yield* fs.makeDirectory(input.directory, { recursive: true, mode: 0o700 });
    for (const entry of yield* fs.readDirectory(input.directory)) {
      const owner = /^(\d+)-/.exec(entry)?.[1];
      if (owner !== undefined && !isRunning(Number(owner))) {
        yield* fs
          .remove(path.join(input.directory, entry), { recursive: true, force: true })
          .pipe(Effect.ignore);
      }
    }
    const directory = yield* fs.makeTempDirectoryScoped({
      directory: input.directory,
      prefix: `${process.pid}-`,
    });
    const bin = path.join(directory, "bin");
    const sessions = path.join(directory, "sessions");
    yield* fs.makeDirectory(bin);
    yield* fs.makeDirectory(sessions, { mode: 0o700 });
    const { PATH } = input.environment;
    for (const name of ["sh", "bash", "zsh"]) {
      const shell = yield* resolveCommandPath(name, { env: input.environment });
      if (shell === null) continue;
      const shim = path.join(bin, name);
      yield* fs.writeFileString(shim, shimScript(directory, path.resolve(shell)));
      yield* fs.chmod(shim, 0o755);
    }
    return {
      environment: PATH ? { PATH: `${bin}:${PATH}` } : {},
      setSessionEnvironment: Effect.fn("AntigravitySessionShell.setSessionEnvironment")(function* (
        sessionId: string,
        environment: Readonly<Record<string, string>>,
      ) {
        if (!/^[\w-]+$/.test(sessionId)) return;
        const file = path.join(sessions, sessionId);
        yield* Effect.addFinalizer(() => fs.remove(file, { force: true }).pipe(Effect.ignore));
        yield* fs.writeFileString(
          file,
          Object.entries(environment)
            .map(([name, value]) => `export ${name}=${quote(value)}\n`)
            .join(""),
          { mode: 0o600 },
        );
      }),
    };
  },
);
