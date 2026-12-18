/** Enter and exit for anchored popups. Pair it with the popup's own `transition-[...]` property list. */
const POPUP_MOTION_CLASS =
  "duration-150 ease-drawer data-starting-style:scale-98 data-starting-style:opacity-0 data-ending-style:scale-98 data-ending-style:opacity-0 data-ending-style:duration-100 data-ending-style:ease-in data-instant:duration-0 motion-reduce:transition-none";

/** A floating glass popup shown and hidden through `usePresence` props instead of Base UI. */
const PRESENCE_POPUP_CLASS =
  "dropdown-glass text-popover-foreground shadow-xl shadow-black/25 transition-[opacity,scale] duration-150 ease-drawer data-enter:starting:scale-98 data-enter:starting:opacity-0 data-ending-style:scale-98 data-ending-style:opacity-0 data-ending-style:duration-100 data-ending-style:ease-in motion-reduce:transition-none";

export { POPUP_MOTION_CLASS, PRESENCE_POPUP_CLASS };
