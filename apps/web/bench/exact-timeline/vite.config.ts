import { defineConfig } from "vite-plus";
import web from "../../vite.config";

export default defineConfig(async (env) => {
  const config = await web(env);
  return {
    ...config,
    build: {
      ...config.build,
      watch: null,
      outDir: "node_modules/.timeline-bench",
      sourcemap: false,
      rolldownOptions: {
        ...config.build?.rolldownOptions,
        input: "bench/exact-timeline/index.html",
      },
    },
  };
});
