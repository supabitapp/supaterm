let shareSite = false;

/** Marks this page as the static share site, which has no environment of its own. */
export function enterShareSite(): void {
  shareSite = true;
}

export const isShareSite = () => shareSite;
