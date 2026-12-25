import { listenForImages } from "./openImage.js";
import { listenForSelection } from "./selection.js";

// oxlint-disable-next-line unicorn/require-post-message-target-origin -- React Native accepts a single serialized message.
const send = (message) => window.ReactNativeWebView.postMessage(JSON.stringify(message));
listenForImages(send);
listenForSelection(send);
