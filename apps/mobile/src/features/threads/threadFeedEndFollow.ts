export const THREAD_FEED_MAINTAIN_SCROLL_AT_END = {
  animated: false,
  on: { dataChange: true, itemLayout: true, layout: true },
} as const;

// Re-arm end following only at the end itself: a release short of it, such as pulling to
// load earlier activity, must not snap back to the end.
export const THREAD_FEED_MAINTAIN_SCROLL_AT_END_THRESHOLD = 0;

// An end-aligned list holds its last visible row by default. While a run works that is the live
// activity row, so each new step would push the text being read upward.
export const THREAD_FEED_MAINTAIN_VISIBLE_CONTENT_POSITION = {
  anchor: "start",
  data: true,
} as const;
