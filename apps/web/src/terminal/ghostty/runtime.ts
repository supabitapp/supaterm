import { GhosttyRuntime } from "@supaterm/terminal-vt/runtime";
import ghosttyWasmUrl from "@supaterm/terminal-vt/ghostty-vt.wasm?url";
import ghosttyWritePtyWasmUrl from "@supaterm/terminal-vt/ghostty-write-pty.wasm?url&no-inline";

export { GhosttyRuntime };

const fetchModule = async (url: string, name: string) => {
  const response = await fetch(url);
  if (!response.ok) {
    throw new Error(`Unable to load ${name} (${response.status})`);
  }
  return response.arrayBuffer();
};

let runtimePromise: Promise<GhosttyRuntime> | null = null;

export function loadGhosttyRuntime(): Promise<GhosttyRuntime> {
  runtimePromise ??= Promise.all([
    fetchModule(ghosttyWasmUrl, "libghostty-vt"),
    fetchModule(ghosttyWritePtyWasmUrl, "the libghostty-vt PTY trampoline"),
  ])
    .then(([vt, writePty]) =>
      GhosttyRuntime.instantiate(vt, writePty, (message) =>
        console.debug("[libghostty-vt]", message),
      ),
    )
    .catch((error) => {
      runtimePromise = null;
      throw error;
    });
  return runtimePromise;
}
