/** The light B casts on what it sits on: its silhouette in `hot` and `warm`, blurred and summed. */
export interface BoltAura {
  readonly hot: string;
  readonly warm: string;
}

export const GOLD_AURA: BoltAura = { hot: "#FFDD8C", warm: "#FF9500" };

// Error's reds stay deep: a pale salmon, stacked four times, read as orange.
export const ERROR_AURA: BoltAura = { hot: "#FF4433", warm: "#C8140A" };

// [blur as a share of B's height, strength, colour]. Wider layers are kept strong: a blur spreads
// the same light over more area, so it already reads fainter.
export const AURA_BLOOM = [
  [0.03, 0.4, "hot"],
  [0.08, 0.55, "hot"],
  [0.18, 0.75, "warm"],
  [0.38, 0.85, "warm"],
] as const;

/** How far B's motions reach when it floats with its aura, as on the website's hero. */
export const FLOATING_AMPLITUDE = 0.8;

/** The aura's side as a multiple of B's height: room for its widest bloom to fade out. */
export const AURA_SPAN = 3.4;
