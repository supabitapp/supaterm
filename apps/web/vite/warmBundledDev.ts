import * as NodeVM from "node:vm";

import { DevRuntime } from "vite/rolldown/experimental/runtime";
import type { Plugin, ViteDevServer } from "vite-plus";

const STARTUP_LAZY_ENTRIES = [
  "src/main.tsx",
  "src/routes/_chat.tsx",
  "src/routes/_chat.index.tsx",
  "src/routes/_chat.$environmentId.$threadId.tsx",
];

/**
 * Compiles `entries` as lazy chunks once and returns the lazy module ids it
 * compiled. The browser's own requests then reuse Rolldown's transform cache.
 * Entries are paths relative to the Vite root, parents before children.
 */
async function warmLazyEntries(
  server: ViteDevServer,
  entries: readonly string[],
): Promise<string[]> {
  const { bundledDev } = server.environments.client;
  if (!bundledDev) throw new Error("bundled dev has no engine");
  // Private in Vite's types; the type check fails if an upgrade moves it.
  await bundledDev["waitForInitialBuildFinish"]();

  // A request names modules by numbers that only the served code carries, so
  // read its graph rows into Rolldown's own client runtime, as a page would.
  const runtime = new DevRuntime();
  const readGraph = (code: string) => {
    const rows = code.match(/registerGraph\(\{.*\}\)/g) ?? [];
    for (const row of rows) {
      NodeVM.runInThisContext(`(runtime) => runtime.${row}`)(runtime);
    }
    return rows.length > 0;
  };
  readGraph(String(bundledDev.memoryFiles.get("assets/index.js")?.source));

  const warmed: string[] = [];
  for (const entry of entries) {
    // A route's lazy half carries a query, and is only known after its parent compiled.
    const lazyIds = [...runtime.dynamicImporters.keys()].filter((id) => id.split("?")[0] === entry);
    for (const id of lazyIds) {
      const query = runtime.encodeHave(new Set(), new Set([id]));
      const { payload } = await bundledDev.renderPatch(query);
      if (readGraph(payload.code)) warmed.push(id);
    }
  }
  if (warmed.length === 0) throw new Error("no startup entry compiled");
  return warmed;
}

// Bundled dev compiles lazy chunks on first request and ignores `server.warmup`.
// Warm them on listening to avoid serial compilation before first paint.
export function warmBundledDevPlugin(): Plugin {
  return {
    name: "supaterm:warm-bundled-dev",
    apply: "serve",
    configureServer(server) {
      if (!server.config.experimental.bundledDev) return;
      server.httpServer?.once("listening", () => {
        const startedAt = performance.now();
        warmLazyEntries(server, STARTUP_LAZY_ENTRIES).then(
          (warmed) => {
            const seconds = ((performance.now() - startedAt) / 1000).toFixed(1);
            server.config.logger.info(
              `[supaterm] pre-bundled ${String(warmed.length)} startup chunks in ${seconds}s`,
              { timestamp: true },
            );
          },
          (error: unknown) => {
            server.config.logger.warn(`[supaterm] startup chunk warmup failed: ${String(error)}`, {
              timestamp: true,
            });
          },
        );
      });
    },
  };
}
