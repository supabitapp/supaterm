// oxlint-disable-next-line effecttsgo/node-builtin-import -- the server pack build swaps this loader for inlined bytes, so it stays a plain module.
import * as NodeFSP from "node:fs/promises";

/** The server's pack build swaps this module for one with the bytes inlined; see apps/server/vite.config.ts. */
export const loadGhosttyWasm = async () => {
  const [vt, writePty] = await Promise.all([
    NodeFSP.readFile(new URL("../vendor/ghostty-vt.wasm", import.meta.url)),
    NodeFSP.readFile(new URL("../vendor/ghostty-write-pty.wasm", import.meta.url)),
  ]);
  return { vt: Uint8Array.from(vt), writePty: Uint8Array.from(writePty) };
};
