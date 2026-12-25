/** A swipe from the trailing edge, still under the finger when it is handed over. */
export interface ForwardSwipe {
  /** Turns true when the finger lets go without going far or fast enough. */
  readonly cancelled: boolean;
}

export interface NativeForwardSwipeProps {
  readonly enabled: boolean;
  /** Push a screen in response; the push follows the finger and undoes itself on a cancel. */
  readonly onSwipe: (swipe: ForwardSwipe) => void;
}

/** Android's system Back owns both screen edges, so only iOS swipes forward. */
export function NativeForwardSwipe(_props: NativeForwardSwipeProps) {
  return null;
}
