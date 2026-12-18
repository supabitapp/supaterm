export interface PerfProbe {
  readonly startup: (milestone: string) => void;
  readonly touchStart: () => void;
  readonly touchEnd: () => void;
  readonly menuAction: () => void;
  readonly key: () => void;
  readonly contentShown: (thread: string) => () => void;
}

export const perfProbe: PerfProbe | null =
  process.env.EXPO_PUBLIC_SUPATERM_BEHAVIOR_PROBE === "1"
    ? ((globalThis as { __supatermPerfProbe?: PerfProbe }).__supatermPerfProbe ?? null)
    : null;
