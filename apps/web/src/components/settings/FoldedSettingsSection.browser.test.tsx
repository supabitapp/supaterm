import { describe, expect, it } from "vite-plus/test";

import "~/index.css";
import { act, render } from "../../../test/render";
import { FoldedSettingsSection } from "./FoldedSettingsSection";
import { SettingsPageContainer } from "./settingsLayout";

describe("FoldedSettingsSection", () => {
  it("reopens on a repeat jump after the user folded it", async () => {
    await using screen = await render(
      <SettingsPageContainer>
        <FoldedSettingsSection id="advanced" title="Advanced">
          <div>Folded body</div>
        </FoldedSettingsSection>
      </SettingsPageContainer>,
      { router: "/settings/general" },
    );
    const jump = () => act(() => screen.router!.navigate({ hash: "advanced" }));
    const trigger = screen.getByRole("button", { name: "Advanced" });
    await expect.element(trigger).toHaveAttribute("aria-expanded", "false");

    await jump();
    await expect.element(trigger).toHaveAttribute("aria-expanded", "true");
    expect(screen.router?.state.location.hash).toBe("");

    await trigger.click();
    await expect.element(trigger).toHaveAttribute("aria-expanded", "false");

    await jump();
    await expect.element(trigger).toHaveAttribute("aria-expanded", "true");
  });
});
