import { ProviderDriverKind, type ServerProviderModel } from "@supaterm/contracts";
import { describe, expect, it, vi } from "vite-plus/test";
import { userEvent } from "vite-plus/test/browser";

import { render } from "../../../test/render";
import { TraitsPicker } from "./TraitsPicker";

const MODEL: ServerProviderModel = {
  slug: "gpt-test",
  name: "gpt-test",
  isCustom: false,
  capabilities: {
    optionDescriptors: [
      {
        id: "serviceTier",
        label: "Service Tier",
        type: "select",
        options: [
          { id: "default", label: "Standard", isDefault: true },
          { id: "priority", label: "Fast" },
          { id: "ultrafast", label: "Ultrafast" },
        ],
      },
    ],
  },
};

describe("TraitsPicker speed toggle", () => {
  it("switches to Ultrafast on alt-click without opening the menu", async () => {
    const onModelOptionsChange = vi.fn();
    await using screen = await render(
      <TraitsPicker
        provider={ProviderDriverKind.make("codex")}
        models={[MODEL]}
        model={MODEL.slug}
        modelOptions={[{ id: "serviceTier", value: "default" }]}
        onModelOptionsChange={onModelOptionsChange}
      />,
    );

    await userEvent.click(screen.getByRole("button", { name: "Fast mode off" }), {
      modifiers: ["Alt"],
    });

    expect(onModelOptionsChange).toHaveBeenCalledWith([{ id: "serviceTier", value: "ultrafast" }]);
    await expect.element(screen.getByRole("menu")).not.toBeInTheDocument();
  });

  it("opens the tier menu on a plain click", async () => {
    const onModelOptionsChange = vi.fn();
    await using screen = await render(
      <TraitsPicker
        provider={ProviderDriverKind.make("codex")}
        models={[MODEL]}
        model={MODEL.slug}
        modelOptions={[{ id: "serviceTier", value: "default" }]}
        onModelOptionsChange={onModelOptionsChange}
      />,
    );

    await userEvent.click(screen.getByRole("button", { name: "Fast mode off" }));

    await expect.element(screen.getByRole("menuitemcheckbox", { name: /Ultrafast/ })).toBeVisible();
    expect(onModelOptionsChange).not.toHaveBeenCalled();
  });
});
