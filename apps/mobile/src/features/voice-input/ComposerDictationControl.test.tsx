import type { ReactNode } from "react";
import { act, create } from "react-test-renderer";
import { expect, it, vi } from "vite-plus/test";
import { ComposerDictationToolbar } from "./ComposerDictationControl";

vi.mock("react-native", () => ({
  Platform: { OS: "ios" },
  View: ({ children }: { children?: ReactNode }) => children,
}));
vi.mock("../../components/composerLayoutTransition", () => ({
  COMPOSER_LAYOUT_TRANSITION: undefined,
}));
vi.mock("../../components/ComposerSurface", () => ({}));
vi.mock("../layout/workspace-inspector-sheet", () => ({}));
vi.mock("./VoiceInputProvider", () => ({}));
vi.mock("@react-navigation/native", () => ({}));
vi.mock("../../components/ui/GlassSurface", () => ({}));
vi.mock("react-native-reanimated", () => ({
  default: { View: ({ children }: { children?: ReactNode }) => children },
  Easing: { out: () => undefined, inOut: () => undefined },
  ReduceMotion: { System: "system" },
  useReducedMotion: () => true,
}));
vi.mock("react-native-worklets", () => ({}));
vi.mock("../../components/ui/AppActivityIndicator", () => ({}));
vi.mock("../../components/ui/AppText", () => ({}));
vi.mock("../../components/ui/AppSymbol", () => ({}));
vi.mock("../../components/ui/useAndroidControlSizing", () => ({}));

it("moves screen reader focus only when dictation replaces the draft toolbar", () => {
  vi.useFakeTimers();
  const focusDraft = vi.fn();
  const focusDictation = vi.fn();
  const toolbar = (dictating: boolean, visible = true) => (
    <ComposerDictationToolbar
      showsDictation={dictating}
      visible={visible}
      onShown={focusDictation}
      onHidden={focusDraft}
    >
      {null}
    </ComposerDictationToolbar>
  );
  const advance = () =>
    act(() => {
      vi.runOnlyPendingTimers();
    });
  const root = create(<></>);

  try {
    act(() => root.update(toolbar(false)));
    act(() => root.update(toolbar(false, false)));
    advance();
    expect(focusDraft).not.toHaveBeenCalled();
    expect(focusDictation).not.toHaveBeenCalled();

    act(() => root.update(toolbar(false)));
    advance();
    expect(focusDraft).not.toHaveBeenCalled();
    expect(focusDictation).not.toHaveBeenCalled();

    act(() => root.update(toolbar(true)));
    advance();
    expect(focusDictation).toHaveBeenCalledOnce();
    expect(focusDraft).not.toHaveBeenCalled();

    act(() => root.update(toolbar(false)));
    advance();
    expect(focusDraft).toHaveBeenCalledOnce();
    expect(focusDictation).toHaveBeenCalledOnce();
  } finally {
    act(() => root.unmount());
    vi.useRealTimers();
  }
});
