import { defineTheme, glass, type Layer, type Theme } from "@anaarsonist/ruido";

import completionUrl from "./assets/notification-completion.mp3";
import inputUrl from "./assets/notification-input.mp3";

async function sample(context: OfflineAudioContext, url: string): Promise<Layer> {
  const response = await fetch(url);
  const buffer = await context.decodeAudioData(await response.arrayBuffer());
  return {
    kind: "sample",
    offset: 0,
    length: buffer.duration,
    render({ context, destination, time }) {
      const source = context.createBufferSource();
      source.buffer = buffer;
      source.connect(destination);
      source.start(time);
      const end = time + buffer.duration;
      return { end, release: () => end, stop: (at) => source.stop(at) };
    },
  };
}

async function loadClassicTheme() {
  const context = new OfflineAudioContext(1, 1, 44_100);
  const [success, notify] = await Promise.all([
    sample(context, completionUrl),
    sample(context, inputUrl),
  ]);
  return defineTheme({
    name: "classic",
    space: null,
    cues: { success: { layers: [success] }, notify: { layers: [notify] } },
  });
}

let cached: Promise<Theme> | undefined;

export function classicNotificationTheme() {
  cached ??= loadClassicTheme().catch(() => {
    cached = undefined;
    return glass;
  });
  return cached;
}
