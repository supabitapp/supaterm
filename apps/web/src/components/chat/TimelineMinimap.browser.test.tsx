import { expect, it } from "vite-plus/test";

import { render } from "../../../test/render";
import { createTimelineMinimapPosition, TimelineMinimap } from "./TimelineMinimap";

const items = ["First prompt", "Second prompt", "Third prompt"].map((userText, rowIndex) => ({
  id: `turn-${rowIndex}`,
  rowIndex,
  userText,
  assistantText: null,
  pin: null,
}));

it("previews the active turn without re-rendering in a loop", async () => {
  await using screen = await render(
    <TimelineMinimap
      hasPersistentGutter
      hitStripWidth={24}
      position={createTimelineMinimapPosition()}
      items={items}
      stripMap={new Map()}
      onWheel={() => undefined}
      onSelect={() => undefined}
      onStep={() => undefined}
    />,
  );

  screen.getByRole("button", { name: "Jump to message: User message" }).element().focus();

  await expect.element(screen.getByText("First prompt")).toBeVisible();
});
