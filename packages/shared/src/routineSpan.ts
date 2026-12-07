export const ROUTINE_ATTRIBUTE = "supaterm.trace.routine";
/** Marks high-volume bookkeeping spans the local trace file may sample. SQLite spans count without it. */
export const routineSpan = { [ROUTINE_ATTRIBUTE]: true } as const;
