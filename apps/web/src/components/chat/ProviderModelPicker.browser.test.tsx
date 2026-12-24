import { EnvironmentId } from "@supaterm/contracts/baseSchemas";
import { ProviderDriverKind, ProviderInstanceId } from "@supaterm/contracts/providerInstance";
import type { ServerProvider } from "@supaterm/contracts/server";
import { expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import "~/index.css";

import { render } from "../../../test/render";
import { ComposerHandleContext, type ComposerHandleRef } from "../../composerHandleContext";
import { __setClientSettingsForTests } from "../../hooks/useSettings";
import { deriveProviderInstanceEntries } from "../../providerInstances";
import { ProviderModelPicker } from "./ProviderModelPicker";

const environmentSettings = vi.hoisted(() => new Map<string, unknown>());
vi.mock(import("~/state/server"), async (original) => {
  const actual = await original();
  return {
    ...actual,
    serverEnvironment: {
      ...actual.serverEnvironment,
      settingsValueAtom: ((id: EnvironmentId) =>
        environmentSettings.get(id) ?? actual.serverEnvironment.settingsValueAtom(id)) as never,
    },
  };
});

const instanceId = ProviderInstanceId.make("claudeAgent");
const opus = {
  slug: "claude-opus-5-5",
  name: "Claude Opus 5.5",
  shortName: "Opus 5.5",
  isCustom: false,
  capabilities: {},
};
const provider: ServerProvider = {
  instanceId,
  driver: ProviderDriverKind.make("claudeAgent"),
  enabled: true,
  installed: true,
  version: null,
  status: "ready",
  auth: { status: "authenticated" },
  checkedAt: "2026-01-01T00:00:00.000Z",
  models: [opus],
  slashCommands: [],
  skills: [],
};

it("names the full model for screen readers when the trigger shows its short name", async () => {
  await using screen = await render(
    <ProviderModelPicker
      environmentId={null}
      activeInstanceId={instanceId}
      model={opus.slug}
      lockedProvider={null}
      instanceEntries={deriveProviderInstanceEntries([provider])}
      modelOptionsByInstance={new Map([[instanceId, [opus]]])}
      onInstanceModelChange={() => {}}
    />,
  );

  const trigger = screen.container.querySelector<HTMLElement>("[data-chat-provider-model-picker]");
  await expect.element(trigger).toHaveTextContent("Opus 5.5");
  expect(trigger?.getAttribute("aria-label")).toBe("Claude Opus 5.5");
});

it("on a touch tablet, picking a model leaves the editor unfocused", async () => {
  const realMatchMedia = window.matchMedia.bind(window);
  using _touch = vi
    .spyOn(window, "matchMedia")
    .mockImplementation((query) => realMatchMedia(query === "(pointer: coarse)" ? "all" : query));
  const handle = { focusAtEnd: vi.fn() };
  const composerRef = { current: handle } as unknown as ComposerHandleRef;
  await using screen = await render(
    <ComposerHandleContext value={composerRef}>
      <ProviderModelPicker
        environmentId={null}
        activeInstanceId={instanceId}
        model={opus.slug}
        lockedProvider={null}
        instanceEntries={deriveProviderInstanceEntries([provider])}
        modelOptionsByInstance={new Map([[instanceId, [opus]]])}
        triggerAriaLabel="Choose model"
        isComposerOwned
        onInstanceModelChange={() => {}}
      />
    </ComposerHandleContext>,
  );
  await screen.getByRole("button", { name: "Choose model" }).click();
  const option = page.getByRole("option", { name: /Claude Opus 5\.5/ });
  await expect.element(option).toBeVisible();
  await userEvent.click(option);
  await expect.element(option).not.toBeInTheDocument();
  // Focusing the editor after a tap opens the on-screen keyboard on Android tablets.
  expect(handle.focusAtEnd).not.toHaveBeenCalled();
});
