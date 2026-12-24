/** Label, timeline and outcome columns, shared so every usage view lines up. Needs a `lanes` container. */
export const LANE_GRID =
  "@2xl/lanes:grid @2xl/lanes:grid-cols-[13rem_minmax(0,1fr)_12rem] @2xl/lanes:gap-x-5";

export const LANE_ROW = `relative grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-4 gap-y-2 border-b border-border/60 py-3 last:border-b-0 @2xl/lanes:py-2 ${LANE_GRID}`;

/** The plot drops below the row's text when narrow. */
export const LANE_PLOT = "order-last col-span-full @2xl/lanes:order-none @2xl/lanes:col-span-1";
