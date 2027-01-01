import type { EnvironmentId } from "@supaterm/contracts/baseSchemas";
import {
  htmlRenderFrameHeight,
  htmlRenderHeightFollower,
  type HtmlRenderContentSize,
  type HtmlRenderReference,
} from "@supaterm/shared/htmlRender";

interface LiveHeight {
  readonly height: number;
  /** The page chases its frame, so only the reader can resize it again. */
  readonly held: boolean;
}

// A page that draws after it loads reports its empty height first.
const SHRINK_DELAY_MS = 300;

// Each shrink waits, so a page that chases its frame flips too slowly for a time window.
const newFollower = () => htmlRenderHeightFollower({ flipWindowMs: Infinity });

/**
 * Frame heights of inline pages that scroll internally. They outlive the rows showing them, because
 * a list sizes rows it has not mounted.
 */
export function createHtmlRenderHeights() {
  const pages = new Map<string, Map<number, LiveHeight>>();
  const listeners = new Set<() => void>();
  const pageKey = (environmentId: EnvironmentId, render: HtmlRenderReference) =>
    JSON.stringify([environmentId, render.attachmentId]);

  const frameHeight = (
    environmentId: EnvironmentId,
    render: HtmlRenderReference,
    width: number,
  ) => {
    const distance = ([measuredWidth]: readonly [number, unknown]) =>
      Math.abs(measuredWidth - width);
    const live = [...(pages.get(pageKey(environmentId, render)) ?? [])].sort(
      (left, right) => distance(left) - distance(right),
    )[0];
    const sampled = Math.min(...(render.heights ?? []).map(distance));
    // A page reports whole pixels, so its width can be one off the frame's.
    return live && distance(live) <= sampled + 1
      ? live[1].height
      : htmlRenderFrameHeight(render, width);
  };

  return {
    subscribe: (listener: () => void) => {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
    frameHeight,
    /**
     * Follows one load of a page, and returns whether a report resized its frame. `isShown` turns
     * false once another load or none replaced it.
     */
    follow: (environmentId: EnvironmentId, render: HtmlRenderReference) => {
      let follower = newFollower();
      let followedWidth: number | undefined;
      let shrink: ReturnType<typeof setTimeout> | undefined;
      return (size: HtmlRenderContentSize & { readonly width: number }, isShown: () => boolean) => {
        clearTimeout(shrink);
        const { width, byReader } = size;
        const key = pageKey(environmentId, render);
        const heights = pages.get(key) ?? new Map<number, LiveHeight>();
        pages.set(key, heights);
        if (heights.get(width)?.held && !byReader) return false;
        if (byReader || width !== followedWidth) follower = newFollower();
        followedWidth = width;
        const active = follower;
        const height = htmlRenderFrameHeight(render, width, size.height);
        const apply = () =>
          active(height, width, (next, held) => {
            if (active !== follower || !isShown()) return;
            heights.set(width, { height: next, held });
            for (const listener of listeners) listener();
          });
        const before = frameHeight(environmentId, render, width);
        if (byReader || height >= before) apply();
        // oxlint-disable-next-line effecttsgo/global-timers -- runs in the client, outside Effect
        else shrink = setTimeout(() => isShown() && apply(), SHRINK_DELAY_MS);
        return frameHeight(environmentId, render, width) !== before;
      };
    },
  };
}
