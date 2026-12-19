import { describe, expect, it } from "vite-plus/test";

import { HeadlessTerminal } from "./headless.ts";
import { loadGhosttyWasm } from "./nodeWasm.ts";
import { GhosttyRuntime } from "./runtime.ts";

const createTerminal = async () => {
  const { vt, writePty } = await loadGhosttyWasm();
  const runtime = await GhosttyRuntime.instantiate(vt, writePty);
  return HeadlessTerminal.create(runtime, { cols: 40, rows: 4, scrollbackBytes: 1 << 20 });
};

describe("HeadlessTerminal", () => {
  it("reads the screen an agent's user sees", async () => {
    const terminal = await createTerminal();
    const replies: Array<string> = [];
    terminal.setReplyWriter((reply) => replies.push(reply));

    for (let line = 1; line <= 6; line++) terminal.write(`line ${line}\r\n`);
    terminal.write("\u001b[32mbuilding 10%\rbuilding 100%\u001b[0m\r\n\u001b[?2004h$ ");
    expect(terminal.text()).toBe(
      "line 1\nline 2\nline 3\nline 4\nline 5\nline 6\nbuilding 100%\n$",
    );
    expect(terminal.isBracketedPaste()).toBe(true);

    terminal.write("\u001b[6n");
    expect(replies).toEqual(["\u001b[4;3R"]);

    terminal.write("\u001b[?1049h\u001b[H\u001b[2J  PID CPU\r\n  1 12.0\u001b[2;5H99.9\u001b[?1h");
    expect(terminal.text()).toBe("  PID CPU\n  1 99.9");
    expect(terminal.isAlternateScreen()).toBe(true);
    expect(terminal.isApplicationCursorKeys()).toBe(true);
    terminal.dispose();
  });
});
