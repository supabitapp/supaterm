import { describe, expect, it, vi } from "vite-plus/test";

import { act, render } from "../../../test/render";
import { AudioPreview } from "./AudioPreview";

describe("AudioPreview", () => {
  it("plays a paused compact audio chip from its renewed signed URL", async () => {
    const original =
      "data:audio/wav;base64,UklGRiUAAABXQVZFZm10IBAAAAABAAEAQB8AAEAfAAABAAgAZGF0YQEAAACA";
    const renewed = `${original}#renewed`;
    const preview = (src: string) => (
      <AudioPreview compact name="clip.wav" src={src} revision="clip-v1" />
    );
    await using screen = await render(preview(original));
    const audio = screen.container.querySelector("audio")!;
    await act(() => audio.dispatchEvent(new Event("loadedmetadata")));
    await screen.rerender(preview(renewed));
    const play = vi.spyOn(audio, "play").mockResolvedValue();
    await screen.getByRole("button", { name: "Play clip.wav" }).click();
    expect(play).toHaveBeenCalledOnce();
    expect(audio.getAttribute("src")).toBe(renewed);
  });
});
