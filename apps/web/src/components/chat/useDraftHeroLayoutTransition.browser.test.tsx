import { describe, expect, it } from "vite-plus/test";

import { render } from "../../../test/render";
import { DRAFT_HERO_TRANSITION_ANIMATION_ID } from "./draftHeroTransition";
import { useDraftHeroLayoutTransition } from "./useDraftHeroLayoutTransition";

const DOCK_OFFSET_PX = 200;

function Composer({ hero, animated }: { readonly hero: boolean; readonly animated: boolean }) {
  const { transitionGroupRef, composerAnchorRef } = useDraftHeroLayoutTransition(
    hero,
    animated,
    animated ? 200 : 0,
  );
  return (
    <div
      ref={transitionGroupRef}
      data-testid="lane"
      style={{ marginTop: hero ? 0 : DOCK_OFFSET_PX }}
    >
      <div ref={composerAnchorRef} style={{ height: 40 }} />
    </div>
  );
}

function startOf(glide: Animation | undefined) {
  return glide?.effect instanceof KeyframeEffect ? glide.effect.getKeyframes()[0]?.transform : null;
}

describe("useDraftHeroLayoutTransition", () => {
  it("glides between the hero and the dock from where the layout puts the composer", async () => {
    await using screen = await render(<Composer hero animated />);
    const lane = screen.getByTestId("lane").element();
    const glides = () =>
      lane.getAnimations().filter((glide) => glide.id === DRAFT_HERO_TRANSITION_ANIMATION_ID);
    const toDock = `translate3d(0px, ${-DOCK_OFFSET_PX}px, 0px)`;
    const toHero = `translate3d(0px, ${DOCK_OFFSET_PX}px, 0px)`;

    await screen.rerender(<Composer hero={false} animated />);
    const [docking] = glides();
    expect(startOf(docking)).toBe(toDock);
    // Held on its first frame, so nothing here depends on how long the steps take.
    docking?.pause();

    // A route change holds panel motion off for a frame, then lets it back on.
    await screen.rerender(<Composer hero={false} animated={false} />);
    await screen.rerender(<Composer hero={false} animated />);
    expect(glides()).toEqual([docking]);

    docking?.finish();
    await docking?.finished;
    await screen.rerender(<Composer hero animated />);
    const [returning] = glides();
    expect(startOf(returning)).toBe(toHero);
    returning?.pause();

    // Sent again while the composer is still on its way back.
    await screen.rerender(<Composer hero={false} animated />);
    const [redocking] = glides();
    expect(redocking).not.toBe(returning);
    expect(startOf(redocking)).toBe(toDock);
  });
});
