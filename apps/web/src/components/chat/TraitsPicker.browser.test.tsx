import { ProviderDriverKind } from "@supaterm/contracts/providerInstance";
import type { ServerProviderModel } from "@supaterm/contracts/server";
import { describe, expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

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

function picker(serviceTier: string, onModelOptionsChange: () => void) {
  return (
    <TraitsPicker
      provider={ProviderDriverKind.make("codex")}
      models={[MODEL]}
      model={MODEL.slug}
      modelOptions={[{ id: "serviceTier", value: serviceTier }]}
      onModelOptionsChange={onModelOptionsChange}
    />
  );
}

describe("TraitsPicker speed toggle", () => {
  it("toggles Ultrafast on alt-click without opening the tier menu", async () => {
    const onModelOptionsChange = vi.fn();
    await using screen = await render(picker("default", onModelOptionsChange));

    await userEvent.click(screen.getByRole("button", { name: "Fast mode off" }), {
      modifiers: ["Alt"],
    });
    expect(onModelOptionsChange).toHaveBeenLastCalledWith([
      { id: "serviceTier", value: "ultrafast" },
    ]);
    await expect.element(page.getByRole("menu")).not.toBeInTheDocument();

    await screen.rerender(picker("ultrafast", onModelOptionsChange));
    await userEvent.click(screen.getByRole("button", { name: "Ultrafast mode on" }), {
      modifiers: ["Alt"],
    });
    expect(onModelOptionsChange).toHaveBeenLastCalledWith([
      { id: "serviceTier", value: "default" },
    ]);
    await expect.element(page.getByRole("menu")).not.toBeInTheDocument();

    await userEvent.click(screen.getByRole("button", { name: "Ultrafast mode on" }));
    await expect.element(page.getByRole("menu")).toBeVisible();
    expect(onModelOptionsChange).toHaveBeenCalledTimes(2);
  });
});
