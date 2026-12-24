import { shortcutLabelForCommand } from "./keybindings";
import { describe, expect, it } from "vite-plus/test";

import type { ProjectScript } from "@supaterm/contracts/project";
import { nextProjectScriptId, type ProjectFileAction } from "@supaterm/shared/projectScripts";

import {
  commandForProjectScript,
  type ProjectScriptInput,
  releaseClaimedRoles,
  withFileAction,
  withoutAction,
  withSavedAction,
} from "./projectScripts";

describe("projectScripts helpers", () => {
  it.each(["install-javascript-dependencies"])(
    "omits the shortcut for legacy script ID %j without crashing script menus",
    (id) => {
      const commands = ["lint", id, "test"].map(commandForProjectScript);
      expect(commands).toEqual(["script.lint.run", null, "script.test.run"]);
      expect(commands.map((command) => shortcutLabelForCommand([], command))).toEqual([
        null,
        null,
        null,
      ]);
    },
  );

  it("slugifies and dedupes project script ids", () => {
    expect(nextProjectScriptId("Run Tests", [])).toBe("run-tests");
    expect(nextProjectScriptId("Run Tests", ["run-tests"])).toBe("run-tests-2");
    expect(nextProjectScriptId("!!!", [])).toBe("script");
  });

  it("moves the setup and mark done roles to the script that claims them", () => {
    const input = {
      name: "Next",
      command: "true",
      icon: "play",
      waitForSetup: false,
      previewUrl: null,
      autoOpenPreview: false,
    } as const;
    const holder = {
      id: "holder",
      name: "Holder",
      command: "true",
      icon: "play" as const,
      runOnWorktreeCreate: true,
      runOnDone: true,
    };

    expect(
      releaseClaimedRoles(holder, { ...input, runOnWorktreeCreate: false, runOnDone: true }),
    ).toMatchObject({ runOnWorktreeCreate: true, runOnDone: false });
    expect(
      releaseClaimedRoles(holder, { ...input, runOnWorktreeCreate: true, runOnDone: false }),
    ).toMatchObject({ runOnWorktreeCreate: false, runOnDone: true });
    expect(
      releaseClaimedRoles(holder, { ...input, runOnWorktreeCreate: false, runOnDone: false }),
    ).toBe(holder);
  });

  describe("edits to actions supaterm.json declares", () => {
    const clean: ProjectScript = {
      id: "clean",
      name: "Clean",
      command: "cargo clean",
      icon: "build",
      runOnWorktreeCreate: false,
      runOnDone: true,
    };
    const declared: ProjectFileAction = { script: clean, status: "on" };
    const replaced: ProjectFileAction = { script: clean, status: "replaced", savedId: "clean" };
    const nothing = { scripts: [], disabledFileScripts: [] };
    const input: ProjectScriptInput = {
      name: clean.name,
      command: clean.command,
      icon: clean.icon,
      runOnWorktreeCreate: false,
      waitForSetup: false,
      runOnDone: true,
      previewUrl: null,
      autoOpenPreview: false,
    };

    it.each([
      { file: "a file", fileActions: [replaced] },
      { file: "a file this connection may not read", fileActions: null },
    ])("deleting an imported copy does not bring back the action from $file", ({ fileActions }) => {
      expect(
        withoutAction({ scripts: [clean], disabledFileScripts: [] }, fileActions, clean.id),
      ).toEqual({ scripts: [], disabledFileScripts: ["Clean"] });
    });

    it("turning an action off and on again leaves nothing saved", () => {
      const off = withoutAction(nothing, [declared], clean.id);
      expect(off).toEqual({ scripts: [], disabledFileScripts: ["Clean"] });
      expect(withFileAction(off, [{ script: clean, status: "off" }], "Clean")).toEqual(nothing);
    });

    it("going back to the file's action keeps a saved one that only shares its command", () => {
      const purge = { ...clean, id: "purge", name: "Purge build files" };
      expect(
        withFileAction({ scripts: [clean, purge], disabledFileScripts: [] }, [replaced], "Clean"),
      ).toEqual({ scripts: [purge], disabledFileScripts: [] });
    });

    it("a copy edited beyond recognition turns its original off", () => {
      const recolored = { ...clean, icon: "play" as const };
      expect(withSavedAction(nothing, [declared], recolored, input)).toEqual({
        scripts: [recolored],
        disabledFileScripts: [],
      });
      const original: ProjectFileAction = {
        script: { ...clean, id: "script", name: "清理" },
        status: "on",
      };
      const rewritten = { ...clean, id: "script", name: "Tidy", command: "rm -rf target" };
      expect(withSavedAction(nothing, [original], rewritten, input)).toEqual({
        scripts: [rewritten],
        disabledFileScripts: ["清理"],
      });
    });
  });
});
