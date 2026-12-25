import "../../src/index.css";
import { LegendList } from "@legendapp/list/react";
import { EnvironmentId, MessageId, RunId } from "@supaterm/contracts/baseSchemas";
import {
  createMemoryHistory,
  createRootRoute,
  createRouter,
  RouterProvider,
} from "@tanstack/react-router";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Atom from "effect/reactivity/Atom";
import { GTProvider, setLocale } from "gt-react";
import { useSyncExternalStore } from "react";
import { createRoot } from "react-dom/client";
import { flushSync } from "react-dom";
import ChatMarkdown from "../../src/components/ChatMarkdown";
import { environmentThreadDetails } from "../../src/state/threads";
import replay from "../../../server/scripts/dev-replay/bench_heavy_transcript.ndjson?raw";
import { ReadOnlyThreadTimeline } from "../../src/components/chat/ReadOnlyThreadTimeline";
import { SharedTooltipProvider } from "../../src/components/ui/shared-tooltip";
import { appAtomRegistry, AppAtomRegistryProvider } from "../../src/rpc/atomRegistry";
import { makeStreamingTimelineFixture, makeThreadProjectionFixture } from "../../src/test-fixtures";

const params = new URLSearchParams(location.search);
const kind = params.get("kind");
const count = Number(params.get("rows") ?? 200);
const rich = params.has("rich");
const heavy = params.has("heavy");
const reply = replay
  .split("\n")
  .map((line) => line && JSON.parse(line)?.frame?.params?.update)
  .find((update) => update?.sessionUpdate === "agent_message_chunk")?.content?.text;
if (typeof reply !== "string") throw Error("Missing replay response");
const fixture = makeStreamingTimelineFixture();
const base = makeThreadProjectionFixture();
const detail = Atom.make(AsyncResult.initial());
const emptyUrls = new Map<string, string>();
const ignore = () => {};
const source = { detail: () => detail };
const messages = Array.from({ length: count }, (_, i) => {
  const key = `#${i + 1}·`;
  if (i % 2 === 0)
    return `${key} Check the reconnect path in the client.${i % 6 === 0 ? " Can we keep the last position when the network drops?" : ""}`;
  if (heavy && i % 8 === 5) return key + "\n\n" + reply;
  const note = "The client keeps the last acknowledged event and resumes from that cursor. ";
  return `${key} ${note.repeat(1 + ((i * 7) % 5))}${rich ? "\n\n**Verified** with `replay` and a fresh session.\n\n- Kept the anchor\n- Restored the connection" : ""}`;
});
const items = messages.map((text, i) => {
  const shared = {
    ...fixture.base(`item-${i}`, RunId.make(`run-${i >> 1}`), i),
    threadId: base.thread.id,
    messageId: MessageId.make(`message-${i}`),
    text,
  };
  const item =
    i % 2 === 0
      ? {
          ...shared,
          type: "user_message" as const,
          attachments: [],
          inputIntent: "turn_start" as const,
          createdBy: "user" as const,
          creationSource: "web" as const,
        }
      : { ...shared, type: "assistant_message" as const, streaming: i === count - 1 };
  return {
    item,
    sourceItemId: item.id,
    sourceThreadId: item.threadId,
    position: i,
    visibility: "local" as const,
  };
});
const initial = { ...base, visibleTurnItems: items, turnItems: items.map((row) => row.item) };
const liveText = environmentThreadDetails.assistantMessageTextAtom(
  { environmentId: EnvironmentId.make("bench"), threadId: base.thread.id },
  items.at(-1)!.item.id,
);
let state = { active: false, rows: messages, slots: [] as number[] };
let notify = ignore;
const subscribe = (fn: () => void) => {
  notify = fn;
  return () => {
    notify = ignore;
  };
};
const snapshot = () => state;
const exactUrl = new URL("/exact/index.js", location.origin).href;
type Mount = (host: HTMLElement) => { destroy: () => void };
const mount: Mount | undefined =
  kind === "exact" || kind === "hybrid" ? (await import(exactUrl)).mount : undefined;
let shadow: ShadowRoot | null = null;
function send(id: string, text: string) {
  const field = shadow?.querySelector<HTMLTextAreaElement>(`#${id}`);
  if (!field) throw Error(`Missing ${id}`);
  field.value = text;
  field.dispatchEvent(new Event("input", { bubbles: true, composed: true }));
}
function attach(host: HTMLDivElement | null) {
  if (!host || !mount) return;
  const session = mount(host);
  shadow = host.shadowRoot;
  const container = shadow!.querySelector<HTMLElement>("[data-exact-app]")!;
  container.style.height = "100%";
  const history =
    kind === "hybrid" ? messages.map((message, i) => (i % 2 === 0 ? message : " ")) : messages;
  send("history", history.join("␞"));
  const viewport = shadow!.querySelector<HTMLElement>("#timeline")!;
  const rail = viewport.firstElementChild!;
  let following = true;
  const follow = () => {
    if (following) viewport.scrollTop = viewport.scrollHeight;
  };
  const size = new ResizeObserver(follow);
  size.observe(rail);
  viewport.addEventListener("scroll", () => {
    following = viewport.scrollHeight - viewport.scrollTop - viewport.clientHeight < 2;
  });
  const observer = new MutationObserver(() => {
    const slots = [];
    for (const row of viewport.querySelectorAll<HTMLElement>('[id^="message-"]')) {
      const i = Number(row.id.slice(8));
      if (i % 2 === 0) continue;
      slots.push(i);
      if (row.querySelector("slot")?.name !== row.id) {
        row.querySelector("slot")?.remove();
        const slot = document.createElement("slot");
        slot.name = row.id;
        row.firstElementChild!.setAttribute("hidden", "");
        row.append(slot);
      }
    }
    if (slots.join() !== state.slots.join()) update({ ...state, slots });
  });
  if (kind === "hybrid")
    observer.observe(rail, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: ["id"],
    });
  return () => {
    observer.disconnect();
    size.disconnect();
    container.dispatchEvent(new Event("exact-retire"));
    session.destroy();
    shadow = null;
  };
}
function Row({ item, index }: { item: string; index: number }) {
  return (
    <div id={`message-${index}`} className="flex flex-col p-3 text-sm leading-normal">
      {index % 2 === 0 ? (
        <div className="max-w-[80%] self-end rounded-2xl bg-message p-3 whitespace-pre-wrap">
          {item}
        </div>
      ) : rich ? (
        <Reply text={item} index={index} />
      ) : (
        <div className="whitespace-pre-wrap">{item}</div>
      )}
    </div>
  );
}
const key = (_: string, index: number) => String(index);
function Reply({ text, index }: { text: string; index: number }) {
  return (
    <ChatMarkdown
      text={text}
      cwd={undefined}
      isStreaming={index === count - 1}
      streamingId={String(index)}
      renderInsights
      previewMarkdownFences
    />
  );
}
function Scene() {
  const { active, rows, slots } = useSyncExternalStore(subscribe, snapshot);
  if (!active) return null;
  if (mount)
    return (
      <div className="h-full" ref={attach}>
        {slots.map((index) => (
          <div key={index} slot={`message-${index}`}>
            <Reply text={rows[index]!} index={index} />
          </div>
        ))}
      </div>
    );
  if (kind === "lean")
    return (
      <LegendList
        data={rows}
        keyExtractor={key}
        renderItem={Row}
        initialScrollAtEnd
        maintainScrollAtEnd
        estimatedItemSize={110}
        recycleItems={false}
        className="h-full"
      />
    );
  return (
    <ReadOnlyThreadTimeline
      threadKey={`bench:${base.thread.id}`}
      projection={initial}
      historyControls={undefined}
      turnItemSource={source}
      attachmentUrls={() => emptyUrls}
      onImageExpand={ignore}
      onFileOpen={ignore}
      renderHtmlRender={() => null}
    >
      {() => null}
    </ReadOnlyThreadTimeline>
  );
}
const router = createRouter({
  routeTree: createRootRoute({ component: Scene }),
  history: createMemoryHistory({ initialEntries: ["/"] }),
});
await setLocale("en");
await router.load();
const host = document.getElementById("timeline-host")!;
const root = createRoot(host);
flushSync(() =>
  root.render(
    <AppAtomRegistryProvider>
      <GTProvider>
        <SharedTooltipProvider>
          <RouterProvider router={router} />
        </SharedTooltipProvider>
      </GTProvider>
    </AppAtomRegistryProvider>,
  ),
);
function update(next: typeof state) {
  state = next;
  flushSync(notify);
}
function viewport() {
  const node =
    shadow?.querySelector<HTMLElement>("#timeline") ??
    host.querySelector<HTMLElement>(".messages-timeline-scroll") ??
    host.firstElementChild;
  if (!(node instanceof HTMLElement)) throw Error("Missing viewport");
  return node;
}
const original = messages.at(-1)!;
const bench = {
  viewport,
  scope: () => shadow ?? host,
  open() {
    update({ active: true, rows: messages, slots: [] });
    if (shadow) viewport().scrollTop = viewport().scrollHeight;
  },
  close() {
    update({ active: false, rows: messages, slots: [] });
  },
  stream(n: number) {
    const text = original + Array.from({ length: n }, (_, i) => ` tick${i + 1}·`).join("");
    if (kind === "exact") {
      send("delta", text);
      return;
    }
    if (kind === "current") {
      flushSync(() => appAtomRegistry.ensureNode(liveText).setInitialValue(text));
    } else update({ ...state, rows: messages.with(count - 1, text) });
  },
};
Object.assign(window, { bench });

declare global {
  interface Window {
    bench: typeof bench;
  }
}
