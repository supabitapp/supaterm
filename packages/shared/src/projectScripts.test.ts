import { ProjectId } from "@supaterm/contracts/baseSchemas";
import type { ProjectScript } from "@supaterm/contracts/project";
import { DEFAULT_SERVER_SETTINGS } from "@supaterm/contracts/settings";
import type { SupatermProjectFileScript } from "@supaterm/contracts/supatermProjectFile";
import { describe, expect, it } from "vite-plus/test";

import { doneProjectScript, resolveProjectActions, setupProjectScript } from "./projectScripts.ts";

const project = { id: ProjectId.make("project"), scripts: [] };
const setupScript: SupatermProjectFileScript = {
  name: "Setup",
  command: "pnpm install",
  runOnWorktreeCreate: true,
  async: false,
};
const cleanScript: SupatermProjectFileScript = {
  name: "Clean",
  command: "cargo clean",
  runOnDone: true,
};
const saved = (script: Partial<ProjectScript>): ProjectScript => ({
  id: "mine",
  name: "Mine",
  command: "make",
  icon: "play",
  runOnWorktreeCreate: false,
  ...script,
});

const resolve = (
  options: {
    readonly saved?: ReadonlyArray<ProjectScript>;
    readonly disabled?: ReadonlyArray<string>;
    readonly file?: ReadonlyArray<SupatermProjectFileScript>;
    readonly locked?: ReadonlyArray<string>;
  } = {},
) =>
  resolveProjectActions({
    settings: {
      ...DEFAULT_SERVER_SETTINGS,
      projectSettingsFolded: true,
      projectSettingsOverrides: {
        [project.id]: {
          ...(options.saved ? { defaultProjectScripts: options.saved } : {}),
          ...(options.disabled ? { disabledFileScripts: options.disabled } : {}),
        },
      },
    },
    project,
    projectFile: { scripts: options.file ?? [setupScript, cleanScript] },
    policy: options.locked ? { lockedSettings: options.locked } : undefined,
  });

describe("resolveProjectActions", () => {
  it("runs the file's actions with nothing saved", () => {
    const { scripts } = resolve();
    expect(setupProjectScript(scripts)).toMatchObject({ command: "pnpm install", async: false });
    expect(doneProjectScript(scripts)).toMatchObject({ id: "clean", command: "cargo clean" });
  });

  it.each([
    { edited: "its command", copy: { name: "Clean", command: "rm -rf target" } },
    { edited: "its name", copy: { name: "Tidy", command: "cargo clean" } },
    { edited: "both", copy: { name: "Tidy", command: "rm -rf target" } },
    {
      edited: "both, with an id another project's action pushed on",
      copy: { id: "clean-2", name: "Tidy", command: "rm -rf target" },
    },
    {
      edited: "both, with that id shortened",
      name: "Clean every build folder",
      copy: { id: "clean-every-build-fold-2", name: "Tidy", command: "rm -rf target" },
    },
  ])(
    "an imported copy replaces the file's action after a change to $edited",
    ({ name = "Clean", copy }) => {
      const mine = saved({ id: "clean", ...copy });
      const { scripts } = resolve({ saved: [mine], file: [{ ...cleanScript, name }] });
      expect(scripts).toEqual([mine]);
      // The copy no longer runs on done, and neither may the original.
      expect(doneProjectScript(scripts)).toBeNull();
    },
  );

  it("a saved action keeps the done role from the file's, which can still be run by hand", () => {
    const mine = saved({ runOnDone: true });
    const { scripts } = resolve({ saved: [mine] });
    expect(scripts.filter((script) => script.runOnDone)).toEqual([mine]);
    expect(scripts.map((script) => script.name)).toEqual(["Mine", "Setup", "Clean"]);
  });

  it("leaves out an action the project turned off, whatever its case", () => {
    const { scripts, file } = resolve({ disabled: ["CLEAN"] });
    expect(scripts.map((script) => script.name)).toEqual(["Setup"]);
    expect(file.map((action) => action.status)).toEqual(["on", "off"]);
  });

  it("adds nothing to a list a policy locks", () => {
    expect(resolve({ locked: ["defaultProjectScripts"] }).scripts).toEqual([]);
  });

  it("keeps a saved action apart from a different one whose name shortens to the same id", () => {
    const mine = [
      saved({ id: "script", name: "测试" }),
      saved({ id: "build-2", name: "Build 2", command: "b2" }),
    ];
    const file = [
      { name: "清理", command: "a" },
      { name: "Build", command: "b" },
    ];
    const { scripts } = resolve({ saved: mine, file });
    expect(scripts.map((script) => script.name)).toEqual(["测试", "Build 2", "清理", "Build"]);
    const ids = new Map(scripts.map((script) => [script.id, script.name]));
    expect(ids.size).toBe(4);
    const reordered = resolve({ saved: mine, file: file.toReversed() }).scripts;
    for (const { id, name } of reordered) expect(ids.get(id)).toBe(name);
  });
});
