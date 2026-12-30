import { type IKeyboardState, useKeyboardState } from "react-native-keyboard-controller";

import { isPromptOpen } from "../../components/ui/openPrompt";

let pageHeight = 0;

function selectPageHeight(keyboard: IKeyboardState) {
  if (keyboard.height === 0 || !isPromptOpen()) pageHeight = keyboard.height;
  return pageHeight;
}

export function usePageKeyboardHeight(): number {
  return useKeyboardState(selectPageHeight);
}
