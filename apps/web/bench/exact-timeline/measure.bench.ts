import { test, expect, type CDPSession } from "playwright/test";

async function collect(session: CDPSession) {
  await session.send("HeapProfiler.collectGarbage");
  const heap = await session.send("Runtime.getHeapUsage");
  const dom = await session.send("Memory.getDOMCounters");
  return { heap: heap.usedSize, dom: dom.nodes, listeners: dom.jsEventListeners };
}
async function metrics(session: CDPSession) {
  const { metrics } = await session.send("Performance.getMetrics");
  return Object.fromEntries(metrics.map(({ name, value }) => [name, value]));
}
function cost(a: Record<string, number>, b: Record<string, number>) {
  const delta = (key: string) => 1000 * (b[key]! - a[key]!);
  return {
    task: delta("TaskDuration"),
    script: delta("ScriptDuration"),
    layout: delta("LayoutDuration") + delta("RecalcStyleDuration"),
  };
}
const dist = new URL("../../node_modules/.timeline-bench/", import.meta.url);
for (const rows of [200, 2000]) {
  for (const mode of rows === 2000 ? ["plain", "markdown", "heavy"] : ["plain", "markdown"]) {
    const rich = mode !== "plain";
    const kinds = ["current", "lean", rich ? "hybrid" : "exact"];
    for (const kind of kinds) {
      test(`${rows} ${mode} ${kind}`, async ({ page }, info) => {
        const errors: string[] = [];
        page.on("pageerror", (error) => errors.push(error.message));
        await page.setViewportSize({ width: 900, height: 760 });
        await page.route("**/*", async (route) => {
          const { origin, pathname } = new URL(route.request().url());
          if (origin !== "http://localhost" || !/^\/(assets|bench|exact)\//.test(pathname))
            return route.abort();
          return route.fulfill({ path: new URL(pathname.slice(1), dist).pathname });
        });
        const session = await page.context().newCDPSession(page);
        await session.send("Performance.enable");
        await page.goto(
          `http://localhost/bench/exact-timeline/index.html?kind=${kind}&rows=${rows}${rich ? "&rich" : ""}${mode === "heavy" ? "&heavy" : ""}`,
        );
        await page.waitForFunction(() => window.bench?.open);
        await page.evaluate(async () => {
          await document.fonts.ready;
          await new Promise(requestAnimationFrame);
        });
        const base = await collect(session);
        const a = await metrics(session);
        const opening = await page.evaluate(
          async ({ rows, kind, rich }) => {
            const bench = window.bench;
            const frame = () => new Promise(requestAnimationFrame);
            const current = kind === "current";
            const row = (i: number) =>
              bench
                .scope()
                .querySelector<HTMLElement>(
                  current ? `[data-message-id="message-${i}"]` : `#message-${i}`,
                );
            const body = (i: number) =>
              kind === "hybrid" && i % 2 === 1
                ? document.querySelector<HTMLElement>(`[slot="message-${i}"]`)
                : row(i);
            function at(i: number) {
              const node = body(i);
              if (
                !node?.textContent?.includes(`#${i + 1}·`) ||
                !node.checkVisibility({ opacityProperty: true })
              )
                return false;
              const rect = node.getBoundingClientRect();
              return rect.bottom > 0 && rect.top < innerHeight;
            }
            Object.assign(window, { sample: { at, body, frame } });
            await frame();
            const start = performance.now();
            bench.open();
            const sync = performance.now() - start;
            const v = bench.viewport();
            for (let i = 0; i < 45 && !at(rows - 1); i++) await frame();
            if (!at(rows - 1)) throw Error(`Last row missing ${v.outerHTML.slice(0, 500)}`);
            await frame();
            const ready = performance.now() - start;
            for (let i = 0; i < 8; i++) await frame();
            const formatted = !!body(rows - 1)?.querySelector("strong");
            if (rich && !formatted) throw Error("Missing formatted text");
            return {
              sync,
              ready,
              gap: v.scrollHeight - v.scrollTop - v.clientHeight,
              rendered: bench
                .scope()
                .querySelectorAll(current ? "[data-message-role]" : '[id^="message-"]').length,
            };
          },
          { rows, kind, rich },
        );
        const b = await metrics(session);
        const opened = await collect(session);
        if (mode === "heavy") {
          await expect(page.locator("table").first()).toBeAttached();
          await expect(page.locator("pre").first()).toBeAttached();
        }
        if (info.repeatEachIndex === 0)
          await page.screenshot({ path: info.outputPath("open.png") });
        const c = await metrics(session);
        const stream = await page.evaluate(async (rows) => {
          const { frame, body } = window.sample;
          const v = window.bench.viewport();
          const durations = [];
          let missed = 0;
          for (let i = 1; i <= 60; i++) {
            const start = performance.now();
            window.bench.stream(i);
            await frame();
            durations.push(performance.now() - start);
            if (!body(rows - 1)?.textContent?.includes(`tick${i}·`)) missed++;
          }
          for (let i = 0; i < 5; i++) await frame();
          return {
            missed,
            p95: durations.sort((a, b) => a - b)[56],
            gap: v.scrollHeight - v.scrollTop - v.clientHeight,
          };
        }, rows);
        const d = await metrics(session);
        const scroll = await page.evaluate(async (rows) => {
          const { frame, at } = window.sample;
          const v = window.bench.viewport();
          const start = v.scrollTop;
          const times = [];
          let blank = 0;
          const seen = new Set<string>();
          for (let i = 0; i < 60; i++) {
            const t = performance.now();
            v.scrollTop -= 96;
            await frame();
            times.push(performance.now() - t);
            const cells = window.bench
              .scope()
              .querySelectorAll('[id^="message-"],[data-message-role]');
            let visible = false;
            for (const n of cells) {
              const rect = n.getBoundingClientRect();
              if (
                rect.top < innerHeight &&
                rect.bottom > 0 &&
                n.checkVisibility({ opacityProperty: true })
              ) {
                visible = true;
                seen.add(n.getAttribute("data-message-id") ?? n.id);
              }
            }
            if (!visible) blank++;
          }
          const distance = start - v.scrollTop;
          const before = v.scrollTop;
          window.bench.stream(61);
          for (let i = 0; i < 4; i++) await frame();
          const drift = v.scrollTop - before;
          v.scrollTop = 0;
          for (let i = 0; i < 8; i++) await frame();
          const first = at(0);
          v.scrollTop = v.scrollHeight;
          for (let i = 0; i < 8; i++) await frame();
          return {
            seen: seen.size,
            distance,
            blank,
            drift,
            first,
            last: at(rows - 1),
            p95: times.sort((a, b) => a - b)[56],
            slow: times.filter((d) => d > 25).length,
          };
        }, rows);
        const e = await metrics(session);
        const after = await collect(session);
        await page.evaluate(async () => {
          window.bench.close();
          for (let i = 0; i < 6; i++) await window.sample.frame();
        });
        const closed = await collect(session);
        const cycles = [];
        if (rows === 2000 && mode !== "heavy" && info.repeatEachIndex === 0) {
          for (let i = 1; i <= 12; i++) {
            await page.evaluate(async () => {
              window.bench.open();
              for (let j = 0; j < 7; j++) await window.sample.frame();
              window.bench.close();
              for (let j = 0; j < 3; j++) await window.sample.frame();
            });
            if (i % 4 === 0) cycles.push(await collect(session));
          }
        }
        console.log(
          "TIMELINE " +
            JSON.stringify({
              cycles,
              kind,
              rows,
              mode,
              rich,
              run: info.repeatEachIndex,
              opening,
              stream,
              scroll,
              base,
              opened,
              after,
              closed,
              mountCost: cost(a, b),
              streamCost: cost(c, d),
              scrollCost: cost(d, e),
              errors,
            }),
        );
        expect(errors).toEqual([]);
        expect(stream.missed).toBe(0);
        expect(scroll.seen).toBeGreaterThan(10);
        expect(scroll.first && scroll.last).toBe(true);
      });
    }
  }
}
declare global {
  interface Window {
    sample: {
      frame: () => Promise<unknown>;
      at: (i: number) => boolean;
      body: (i: number) => HTMLElement | null;
    };
  }
}

for (const retire of [false, true]) {
  test(`bare embed lifecycle, retire=${retire}`, async ({ page }) => {
    await page.route("http://localhost/**", (route) =>
      route.request().url().endsWith("/exact.js")
        ? route.fulfill({ path: new URL("exact/index.js", dist).pathname })
        : route.fulfill({ contentType: "text/html", body: "<body></body>" }),
    );
    await page.goto("http://localhost/");
    const session = await page.context().newCDPSession(page);
    const samples = [];
    for (let cycle = 0; cycle <= 20; cycle += 5) {
      await page.evaluate(
        async ({ retire, cycle }) => {
          const url = "/exact.js";
          const { mount } = await import(url);
          if (!cycle) return;
          for (let i = 0; i < 5; i++) {
            const host = document.createElement("div");
            document.body.append(host);
            const embed = mount(host);
            const root = host.shadowRoot!.querySelector<HTMLElement>("[data-exact-app]")!;
            root.style.height = "760px";
            const input = root.querySelector("textarea")!;
            input.value = Array.from(
              { length: 2000 },
              (_, index) =>
                String(index) + " " + "Warmup request with several paragraphs of text. ".repeat(3),
            ).join("␞");
            input.dispatchEvent(new Event("input", { bubbles: true, composed: true }));
            await new Promise(requestAnimationFrame);
            await new Promise(requestAnimationFrame);
            if (!root.querySelector("#message-1")) throw Error("Empty list");
            if (retire) root.dispatchEvent(new Event("exact-retire"));
            embed.destroy();
            host.remove();
            await new Promise(requestAnimationFrame);
          }
        },
        { retire, cycle },
      );
      const fonts = await session.send("Runtime.evaluate", { expression: "document.fonts" });
      const { listeners } = await session.send("DOMDebugger.getEventListeners", {
        objectId: fonts.result.objectId!,
      });
      samples.push({ cycle, fonts: listeners.length, ...(await collect(session)) });
    }
    console.log("LIFECYCLE " + JSON.stringify({ retire, samples }));
  });
}
