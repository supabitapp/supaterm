import { getElementContext } from "react-grab/primitives";

import { installPasskeyBridge } from "./PasskeyBridge.ts";

export interface PageWorldHost {
  readonly passkeys?: {
    readonly invoke: Parameters<typeof installPasskeyBridge>[0];
    readonly cancel: Parameters<typeof installPasskeyBridge>[1];
  };
}

/**
 * Runs in the page's own JavaScript world: React's fibers and `navigator.credentials` cannot be
 * reached from the isolated preload. The preload serializes this function into the page, so the
 * bundler inlines its imports (see `pageWorldFunction` in vite.config.ts), and everything it
 * returns is page-controlled data.
 */
export function installPageWorld(host: PageWorldHost) {
  if (host.passkeys) installPasskeyBridge(host.passkeys.invoke, host.passkeys.cancel);
  // Browsers ignore close() in a tab no script opened; Electron would destroy the guest and its tab.
  window.close = () => {};
  return {
    elementContext: async (element: Element) => {
      const context = await getElementContext(element);
      return {
        selector: context.selector,
        htmlPreview: context.htmlPreview,
        componentName: context.componentName,
        styles: context.styles,
        stack: context.stack?.map((frame) => ({
          functionName: frame.functionName,
          fileName: frame.fileName,
          lineNumber: frame.lineNumber,
          columnNumber: frame.columnNumber,
        })),
      };
    },
  };
}
