const SHIMMER_SWEEP_MS = 1_350;
const SHIMMER_PAUSE_MS = 1_450;
const SHIMMER_CYCLE_MS = SHIMMER_SWEEP_MS + SHIMMER_PAUSE_MS;
const SHIMMER_STEPS = 60;
const SHIMMER_STEP_MS = SHIMMER_SWEEP_MS / SHIMMER_STEPS;

// No progress updates run during the pause. Progress 0 and 1 both sit off the
// content, so the cycle only needs steps 1 through SHIMMER_STEPS.
// iOS fires JS timers on display frames, so each step reads the clock instead of
// counting callbacks; otherwise every late step would stretch the sweep.
export function startShimmerSteps(progress: { setValue(value: number): void }): () => void {
  const start = Date.now();
  let timer: ReturnType<typeof setTimeout>;
  const advance = () => {
    const elapsed = (Date.now() - start) % SHIMMER_CYCLE_MS;
    const step = Math.min(SHIMMER_STEPS, Math.floor(elapsed / SHIMMER_STEP_MS));
    progress.setValue(step / SHIMMER_STEPS);
    const next =
      step === SHIMMER_STEPS ? SHIMMER_CYCLE_MS + SHIMMER_STEP_MS : (step + 1) * SHIMMER_STEP_MS;
    timer = setTimeout(advance, next - elapsed);
  };
  timer = setTimeout(advance, SHIMMER_STEP_MS);
  return () => clearTimeout(timer);
}
