import type { PreviewSessionSnapshot } from "@supaterm/contracts/preview";
import * as Option from "effect/Option";
import * as Atom from "effect/reactivity/Atom";

const PREVIEW_TABS_IDLE_TTL_MS = 5 * 60_000;

interface BrowserTabs {
  readonly serverEpoch: string | null;
  readonly loaded: boolean;
  readonly allTabs: ReadonlyArray<PreviewSessionSnapshot>;
  readonly tabs: ReadonlyArray<PreviewSessionSnapshot>;
  readonly closing: ReadonlySet<string>;
}

function visibleTabs(allTabs: BrowserTabs["allTabs"], closing: BrowserTabs["closing"]) {
  return closing.size === 0 ? allTabs : allTabs.filter((tab) => !closing.has(tab.tabId));
}

export function createServerBrowserTabsAtom(
  source: Atom.Atom<{
    readonly serverEpoch: string | null;
    readonly listed: boolean;
    readonly sessions: ReadonlyArray<PreviewSessionSnapshot>;
  }>,
) {
  const atom = Atom.writable<BrowserTabs, { tabId: string; closing: boolean }>(
    (get) => {
      const { serverEpoch, listed, sessions } = get(source);
      const previous = Option.getOrUndefined(get.self<BrowserTabs>());
      const allTabs = sessions.filter((tab) => tab.runtime === "server");
      if (
        previous?.serverEpoch === serverEpoch &&
        previous.loaded === listed &&
        previous.allTabs.length === allTabs.length &&
        previous.allTabs.every((tab, index) => tab === allTabs[index])
      ) {
        return previous;
      }
      const closing = new Set(
        previous?.serverEpoch === serverEpoch && previous.closing.size > 0
          ? allTabs.filter((tab) => previous.closing.has(tab.tabId)).map((tab) => tab.tabId)
          : [],
      );
      return { serverEpoch, loaded: listed, allTabs, tabs: visibleTabs(allTabs, closing), closing };
    },
    (context, change) => {
      const current = context.get(atom);
      const closing = new Set(current.closing);
      if (change.closing) closing.add(change.tabId);
      else closing.delete(change.tabId);
      context.setSelf({ ...current, closing, tabs: visibleTabs(current.allTabs, closing) });
    },
  ).pipe(Atom.setIdleTTL(PREVIEW_TABS_IDLE_TTL_MS), Atom.setLazy(false));
  return atom;
}

export function selectedBrowserTab(
  { tabs, allTabs }: Pick<BrowserTabs, "tabs" | "allTabs">,
  selectedTabId: string | null,
) {
  const selected = tabs.find((tab) => tab.tabId === selectedTabId);
  if (selected) return selected;
  const opener = allTabs.find((tab) => tab.tabId === selectedTabId)?.openerTabId;
  return (
    tabs.find((tab) => tab.tabId === opener) ??
    tabs.reduce<PreviewSessionSnapshot | null>(
      (latest, tab) => (latest === null || tab.updatedAt > latest.updatedAt ? tab : latest),
      null,
    )
  );
}
