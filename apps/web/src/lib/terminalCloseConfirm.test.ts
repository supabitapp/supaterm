import { DEFAULT_CLIENT_SETTINGS } from "@supaterm/contracts/settings";
import { afterEach, describe, expect, it } from "vite-plus/test";

import { confirmDialogsFor } from "~/confirmDialog";
import {
  __resetClientSettingsPersistenceForTests,
  __setClientSettingsForTests,
} from "~/hooks/useSettings";
import { confirmTerminalClose, isTerminalCloseConfirmPending } from "./terminalCloseConfirm";

const target = (label: string, hasRunningSubprocess = true) => ({
  label,
  hasRunningSubprocess,
});

function setup() {
  __setClientSettingsForTests({ ...DEFAULT_CLIENT_SETTINGS, confirmTerminalClose: true });
  const view = {} as Window;
  const queue = confirmDialogsFor(view);
  const { promise: asked, resolve } = Promise.withResolvers<string>();
  const unsubscribe = queue.subscribe(() => {
    const dialog = queue.read();
    if (dialog.status === "confirming") resolve(dialog.message);
  });
  return { view, queue, asked, [Symbol.dispose]: unsubscribe };
}

describe("terminal close confirmation", () => {
  afterEach(__resetClientSettingsPersistenceForTests);

  it("closes single and multiple terminals immediately when confirmation is disabled", async () => {
    __setClientSettingsForTests({ ...DEFAULT_CLIENT_SETTINGS, confirmTerminalClose: false });
    const view = {} as Window;
    await expect(confirmTerminalClose([target("Terminal 1")], view)).resolves.toBe(true);
    await expect(
      confirmTerminalClose([target("Terminal 1"), target("Terminal 2")], view),
    ).resolves.toBe(true);
    expect(isTerminalCloseConfirmPending(view)).toBe(false);
  });

  it("tracks the pending confirmation only in its own window until it settles", async () => {
    using popup = setup();
    using main = setup();
    const confirmation = confirmTerminalClose([target("Terminal 1")], popup.view);
    expect(isTerminalCloseConfirmPending(popup.view)).toBe(true);
    await popup.asked;
    expect(isTerminalCloseConfirmPending(popup.view)).toBe(true);
    expect(isTerminalCloseConfirmPending(main.view)).toBe(false);
    expect(main.queue.read().status).toBe("idle");
    popup.queue.respond(popup.queue.read(), true);
    await expect(confirmation).resolves.toBe(true);
    expect(isTerminalCloseConfirmPending(popup.view)).toBe(false);
  });

  it("names every running terminal in a multi-terminal close and cancels if the window closes", async () => {
    using popup = setup();
    const confirmation = confirmTerminalClose(
      [target("Terminal 1"), target("Development server")],
      popup.view,
    );
    await expect(popup.asked).resolves.toBe(
      [
        "Close 2 terminals?",
        'This stops their running processes and clears their histories: "Terminal 1", "Development server".',
      ].join("\n"),
    );
    popup.queue.reset();
    await expect(confirmation).resolves.toBe(false);
  });

  it("closes without prompting when all terminals are idle", async () => {
    using popup = setup();
    await expect(confirmTerminalClose([target("Terminal 1", false)], popup.view)).resolves.toBe(
      true,
    );
    expect(popup.queue.read().status).toBe("idle");
  });

  it("only names running terminals in a mixed close", async () => {
    using popup = setup();
    const confirmation = confirmTerminalClose(
      [target("Terminal 1", false), target("Development server")],
      popup.view,
    );
    await expect(popup.asked).resolves.toBe(
      [
        'Close terminal "Development server"?',
        "This stops the running process and clears its history.",
      ].join("\n"),
    );
    popup.queue.respond(popup.queue.read(), false);
    await expect(confirmation).resolves.toBe(false);
  });
});
