import { EnvironmentId } from "@supaterm/contracts/baseSchemas";
import { expect, it } from "vite-plus/test";

import { render } from "../../../test/render";
import { createTimelineMinimapPosition, TimelineMinimap } from "./TimelineMinimap";

const items = ["First prompt", "Second prompt", "Third prompt"].map((userText, rowIndex) => ({
  id: `turn-${rowIndex}`,
  rowIndex,
  userText,
  assistantText: null,
  pins: [],
}));

it("previews the active turn without re-rendering in a loop", async () => {
  await using screen = await render(
    <TimelineMinimap
      environmentId={EnvironmentId.make("environment:test")}
      onMarksRegroup={() => {}}
      gutter={56}
      position={createTimelineMinimapPosition()}
      items={items}
      stripMap={new Map()}
      timestampFormat="locale"
      scrollNode={document.body}
      onSelect={() => undefined}
    />,
  );

  screen.getByRole("button", { name: "Jump to message: User message" }).element().focus();

  await expect.element(screen.getByText("First prompt")).toBeVisible();
});
