import { defineConfig } from "vite-plus";

// Astro reads astro.config.mjs. This file only configures `vp run` tasks.
export default defineConfig({
  run: {
    tasks: {
      // `astro check` regenerates .astro/*.d.ts and then reads them, which
      // keeps a task out of the cache. Its real inputs are tracked as usual.
      typecheck: {
        command: "astro check && tsc -p cdn",
        cache: { input: [{ auto: true }, "!.astro/**"] },
      },
      test: {
        command: "vp test run",
        cache: {
          // Vitest reads and rewrites these caches while running otherwise unchanged tests;
          // ignore Astro's generated .astro/ directory to match typecheck above.
          input: [
            { auto: true },
            "!.astro/**",
            "!**/node_modules/.vite/**",
            "!**/node_modules/.vitest-cache/**",
          ],
          output: [],
          untrackedEnv: ["GITHUB_ACTIONS", "GITHUB_STEP_SUMMARY"],
        },
      },
    },
  },
});
