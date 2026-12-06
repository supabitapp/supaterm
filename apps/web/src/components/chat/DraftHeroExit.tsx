import { Component } from "react";

import { captureDraftHeroExit, playDraftHeroExit } from "./draftHeroTransition";

interface DraftHeroExitProps {
  readonly hero: boolean;
  /** The element that holds the hero's parts and, once docked, the composer. */
  readonly host: HTMLElement | null;
  /** How long the composer takes to dock. Zero plays nothing. */
  readonly composerDurationMs: number;
}

/**
 * Fades what the hero held when a send ends it. A class, because only getSnapshotBeforeUpdate
 * runs while the leaving parts are still in the document, whatever state ended the hero.
 */
export class DraftHeroExit extends Component<DraftHeroExitProps, object, HTMLElement | null> {
  override getSnapshotBeforeUpdate(previous: DraftHeroExitProps) {
    const { hero, host, composerDurationMs } = this.props;
    const leaving = previous.hero && !hero && composerDurationMs > 0;
    // The mobile route transition snapshots the whole page and fades the hero itself.
    return leaving &&
      host &&
      document.documentElement.dataset.mobileComposerRouteTransition !== "true"
      ? captureDraftHeroExit(host)
      : null;
  }

  override componentDidUpdate(
    _previous: DraftHeroExitProps,
    _state: object,
    exit: HTMLElement | null,
  ) {
    const { host, composerDurationMs } = this.props;
    if (exit && host) playDraftHeroExit(exit, host, composerDurationMs);
  }

  override render() {
    return null;
  }
}
