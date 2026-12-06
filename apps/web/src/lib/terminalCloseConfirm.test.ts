import { beforeEach, describe, expect, it, vi } from "vite-plus/test";

const { confirmMock, readLocalApiMock, settingsMock, hydrateMock } = vi.hoisted(() => {
  const confirmMock = vi.fn<(message: string, options?: unknown) => Promise<boolean>>();
  const readLocalApiMock = vi.fn<
    () =>
      | {
          dialogs: { confirm: (message: string, options?: unknown) => Promise<boolean> };
        }
      | undefined
  >();
  return {
    confirmMock,
    readLocalApiMock,
    settingsMock: { confirmTerminalClose: true },
    hydrateMock: vi.fn<() => Promise<void>>(),
  };
});

vi.mock("~/hooks/useSettings", () => ({
  getClientSettings: () => settingsMock,
  ensureClientSettingsHydrated: () => hydrateMock(),
}));

vi.mock("~/localApi", () => ({
  readLocalApi: () => readLocalApiMock(),
}));

import { confirmTerminalClose, isTerminalCloseConfirmPending } from "./terminalCloseConfirm";

const target = (label: string, hasRunningSubprocess = true) => ({
  label,
  hasRunningSubprocess,
});

describe("terminal close confirmation", () => {
  beforeEach(() => {
    settingsMock.confirmTerminalClose = true;
    hydrateMock.mockReset();
    hydrateMock.mockResolvedValue(undefined);
    confirmMock.mockReset();
    readLocalApiMock.mockReset();
    readLocalApiMock.mockReturnValue({ dialogs: { confirm: confirmMock } });
  });

  it("closes single and multiple terminals immediately when confirmation is disabled", async () => {
    settingsMock.confirmTerminalClose = false;

    await expect(confirmTerminalClose([target("Terminal 1")])).resolves.toBe(true);
    await expect(confirmTerminalClose([target("Terminal 1"), target("Terminal 2")])).resolves.toBe(
      true,
    );
    expect(confirmMock).not.toHaveBeenCalled();
    expect(isTerminalCloseConfirmPending()).toBe(false);

    settingsMock.confirmTerminalClose = true;
    confirmMock.mockResolvedValue(false);
    await expect(confirmTerminalClose([target("Terminal 1")])).resolves.toBe(false);
    expect(confirmMock).toHaveBeenCalledOnce();
  });

  it("tracks pending state until the confirmation settles", async () => {
    let settle: (value: boolean) => void = () => undefined;
    const asked = new Promise<void>((resolveAsked) =>
      confirmMock.mockImplementation(() => {
        resolveAsked();
        return new Promise<boolean>((resolve) => (settle = resolve));
      }),
    );

    expect(isTerminalCloseConfirmPending()).toBe(false);

    const confirmation = confirmTerminalClose([target("Terminal 1")]);
    expect(isTerminalCloseConfirmPending()).toBe(true);

    await asked;
    expect(isTerminalCloseConfirmPending()).toBe(true);
    settle(true);
    await expect(confirmation).resolves.toBe(true);
    expect(isTerminalCloseConfirmPending()).toBe(false);
  });

  it("names every terminal in a multi-terminal close", async () => {
    confirmMock.mockResolvedValue(true);

    await expect(
      confirmTerminalClose([target("Terminal 1"), target("Development server")]),
    ).resolves.toBe(true);
    expect(confirmMock).toHaveBeenCalledWith(
      [
        "Close 2 terminals?",
        'This stops their running processes and clears their histories: "Terminal 1", "Development server".',
      ].join("\n"),
      { variant: "destructive" },
    );
  });

  it("closes without prompting when all terminals are idle", async () => {
    await expect(confirmTerminalClose([target("Terminal 1", false)])).resolves.toBe(true);
    expect(confirmMock).not.toHaveBeenCalled();
  });

  it("only names running terminals in a mixed close", async () => {
    confirmMock.mockResolvedValue(true);

    await expect(
      confirmTerminalClose([target("Terminal 1", false), target("Development server")]),
    ).resolves.toBe(true);
    expect(confirmMock).toHaveBeenCalledWith(
      [
        'Close terminal "Development server"?',
        "This stops the running process and clears its history.",
      ].join("\n"),
      { variant: "destructive" },
    );
  });

  it("closes without prompting when no local API is available", async () => {
    readLocalApiMock.mockReturnValue(undefined);

    await expect(confirmTerminalClose([target("Terminal 1")])).resolves.toBe(true);
    expect(confirmMock).not.toHaveBeenCalled();
  });
});
