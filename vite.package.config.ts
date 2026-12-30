import "vite-plus/test/config";
import { defineConfig } from "vite-plus";
import * as NodeURL from "node:url";
import { testWorkerLimit } from "./packages/shared/src/testing/workerLimit.ts";

const fromRoot = (path: string) => NodeURL.fileURLToPath(new URL(path, import.meta.url));

export const testConfig = defineConfig({
  resolve: { alias: { "~": fromRoot("./apps/web/src") } },
  test: {
    ...testWorkerLimit(),
    environment: "node",
    include: ["**/*.{test,spec,story}.?(c|m)[jt]s?(x)"],
    exclude: [
      "**/.supacode/**",
      "**/.supaterm/**",
      "**/node_modules/**",
      "**/dist/**",
      "**/dist-electron/**",
      "**/.{idea,git,cache,output,temp}/**",
    ],
    hookTimeout: 60_000,
    testTimeout: 60_000,
    allowOnly: !process.env.CI,
    retry: 0,
    fakeTimers: {
      toFake: [
        "setTimeout",
        "clearTimeout",
        "setInterval",
        "clearInterval",
        "setImmediate",
        "clearImmediate",
        "Date",
        "performance",
        "requestAnimationFrame",
        "cancelAnimationFrame",
        "requestIdleCallback",
        "cancelIdleCallback",
      ],
    },
    setupFiles: [
      fromRoot("./packages/shared/src/testing/longTempDir.ts"),
      fromRoot("./packages/shared/src/testing/providerEnv.ts"),
      fromRoot("./packages/shared/src/testing/gitEnv.ts"),
      fromRoot("./packages/shared/src/testing/i18n.ts"),
    ],
  },
});

export default defineConfig({
  ...testConfig,
  run: {
    tasks: {
      test: {
        command: "vp test run",
        cache: {
          input: [{ auto: true }, "!**/node_modules/.vite/**", "!**/node_modules/.vitest-cache/**"],
          output: [],
          untrackedEnv: ["GITHUB_ACTIONS", "GITHUB_STEP_SUMMARY"],
        },
      },
    },
  },
});
