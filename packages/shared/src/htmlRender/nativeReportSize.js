import { reportSize } from "./reportSize.js";

// Android injects again each time the same document finishes loading. A second reporter would
// repeat every height, and the repeats stop the height follower from noticing a chasing page.
if (!window.__supatermReportsSize) {
  window.__supatermReportsSize = true;
  reportSize((message) =>
    // oxlint-disable-next-line unicorn/require-post-message-target-origin -- React Native accepts a single serialized message.
    window.ReactNativeWebView.postMessage(JSON.stringify(message)),
  );
}
