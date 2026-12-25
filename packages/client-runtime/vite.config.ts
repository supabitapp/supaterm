import "vite-plus/test/config";
import { defineConfig } from "vite-plus";

import { testWorkerLimit } from "../shared/src/testing/workerLimit.ts";

export default defineConfig({
  test: {
    ...testWorkerLimit(),
    environment: "node",
    include: ["src/**/*.test.ts", "stories/**/*.story.ts", "benchmarks/**/*.test.ts"],
    setupFiles: [
      "../shared/src/testing/i18n.ts",
      "../shared/src/testing/longTempDir.ts",
      "../shared/src/testing/providerEnv.ts",
      "../shared/src/testing/gitEnv.ts",
    ],
  },
});
