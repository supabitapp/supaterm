import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";

/**
 * Removes what removed features left under the state directory. `tailscale` held the built-in
 * Tailscale node's key, a credential nothing reads anymore.
 */
export const removeRetiredState = Effect.fn("retiredState.remove")(function* (stateDir: string) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  yield* fs.remove(path.join(stateDir, "tailscale"), { recursive: true, force: true }).pipe(
    Effect.catch((cause) =>
      Effect.logWarning("Could not remove the built-in Tailscale state left by an older release", {
        cause,
      }),
    ),
  );
});
