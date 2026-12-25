import { defineConfig } from "playwright/test";

export default defineConfig({
  testMatch: "measure.bench.ts",
  workers: 1,
  repeatEach: 3,
  reporter: "list",
  outputDir: "../../node_modules/.timeline-results",
});
