import { CatchBoundary } from "@tanstack/react-router";
import { expect, it, vi } from "vite-plus/test";

import { render } from "../../test/render";
import { Route } from "./__root";

function BrokenThread(): never {
  throw new Error("Thread rendering failed");
}

it("shows the React component stack in the route error report", async () => {
  await using screen = await render(null, { router: "/thread" });
  using _consoleError = vi.spyOn(console, "error").mockImplementation(() => undefined);

  await screen.rerender(
    <CatchBoundary
      getResetKey={() => 0}
      {...(Route.options.errorComponent && { errorComponent: Route.options.errorComponent })}
      {...(Route.options.onCatch && { onCatch: Route.options.onCatch })}
    >
      <BrokenThread />
    </CatchBoundary>,
  );

  const report = screen.container.querySelector("pre")?.textContent;
  expect(report).toContain("Thread rendering failed");
  expect(report).toMatch(/Component stack:\n\s+at BrokenThread/);
});
