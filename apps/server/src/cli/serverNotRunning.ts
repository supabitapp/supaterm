import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

import { resolveHostCliHint } from "./invocation.ts";

export class CliServerNotRunningError extends Schema.TaggedError<CliServerNotRunningError>()(
  "CliServerNotRunningError",
  {
    baseDir: Schema.String,
    inLinkedWorktree: Schema.Boolean,
    serveCommand: Schema.String,
    upCommand: Schema.String,
  },
) {
  override get message(): string {
    return [
      `Supaterm isn't running (data folder: ${this.baseDir}).`,
      `Run \`${this.upCommand}\` to keep it running in the background, or \`${this.serveCommand}\` to run it in this terminal.`,
      ...(this.inLinkedWorktree
        ? ["To use a server outside this git worktree, pass --base-dir."]
        : []),
    ].join("\n");
  }
}

export const failServerNotRunning = Effect.fn("cli.failServerNotRunning")(function* (input: {
  readonly baseDir: string;
  readonly explicitBaseDir: Option.Option<string>;
  readonly inLinkedWorktree: boolean;
}) {
  const baseDir = input.inLinkedWorktree
    ? Option.some(input.baseDir)
    : Option.filter(input.explicitBaseDir, (dir) => dir.trim() !== "");
  return yield* new CliServerNotRunningError({
    baseDir: input.baseDir,
    inLinkedWorktree: input.inLinkedWorktree,
    serveCommand: yield* resolveHostCliHint("serve", baseDir),
    upCommand: yield* resolveHostCliHint("up", baseDir),
  });
});
