import type { EnvironmentId } from "@supaterm/contracts/baseSchemas";
import { buildRemoteOpenUrl, type EditorId } from "@supaterm/contracts/editor";
import { useEffect, useEffectEvent } from "react";

import { usePreferredEditor } from "../../editorPreferences";
import { editorLabelForPlatform } from "../../editorLabels";
import { announce } from "../../lib/announce";
import { useOwnerWindow } from "../../lib/ownerWindow";
import { openRemoteEditorUrl, useRemoteCapableEditors, useRemoteOpenState } from "../../remoteOpen";
import { registerCommands } from "../../shortcuts/dispatcher";
import { shellEnvironment } from "../../state/shell";
import { useAtomCommand } from "../../state/use-atom-command";
import { usePaneInputOwner } from "../../chatPanes/paneScope";
import { msg, useMessages } from "gt-react";

/** Marks an OpenInPicker's primary button as the target of `editor.openFavorite`. */
export const OPEN_FAVORITE_EDITOR_ATTRIBUTE = "data-open-favorite-editor";

/**
 * `editor.openFavorite` presses the marked OpenInPicker primary button, so the shortcut opens
 * exactly what the button on screen would. A missing or disabled button leaves the command to
 * the chat's fallback below. Capture phase, so a focused terminal does not swallow the chord.
 */
export function registerOpenFavoriteEditorCommand(view: Window = window): () => void {
  return registerCommands(
    {
      "editor.openFavorite": ({ repeat }) => {
        if (repeat) return false;
        const button = [
          ...view.document.querySelectorAll<HTMLButtonElement>(
            `[${OPEN_FAVORITE_EDITOR_ATTRIBUTE}]`,
          ),
        ].at(-1);
        if (button === undefined || button.disabled) return false;
        button.click();
      },
    },
    { capture: true, view },
  );
}

export function useOpenFavoriteEditorShortcut({
  enabled,
  environmentId,
  availableEditors,
  openInCwd,
}: {
  enabled: boolean;
  environmentId: EnvironmentId;
  availableEditors: ReadonlyArray<EditorId>;
  openInCwd: string | null;
}) {
  const m = useMessages();
  const openInEditorMutation = useAtomCommand(shellEnvironment.openInEditor, "open in editor");
  const remote = useRemoteOpenState(environmentId);
  const remoteCapableEditors = useRemoteCapableEditors();
  // Matches the picker: remote editors run on the viewing machine.
  const [preferredEditor] = usePreferredEditor(
    remote.mode === "local-exec" ? availableEditors : remoteCapableEditors,
  );
  const isPaneInputOwner = usePaneInputOwner();
  const view = useOwnerWindow();

  const isLive = useEffectEvent(
    () => enabled && remote.mode !== "remote-unavailable" && isPaneInputOwner(),
  );
  const openFavorite = useEffectEvent((repeat: boolean) => {
    if (repeat || !openInCwd || !preferredEditor) return false;
    const label = editorLabelForPlatform(preferredEditor, navigator.platform, m);
    if (remote.mode === "remote-links") {
      const url = buildRemoteOpenUrl({
        editor: preferredEditor,
        ...remote.host,
        absolutePath: openInCwd,
      });
      if (url === undefined) return;
      void openRemoteEditorUrl(url).then((opened) => {
        if (opened) announce(m(msg`Opened in ${{ editor: label }}`));
      });
      return;
    }
    void openInEditorMutation({
      environmentId,
      input: {
        cwd: openInCwd,
        editor: preferredEditor,
        position: {},
      },
    }).then((result) => {
      if (result._tag === "Success") announce(m(msg`Opened in ${{ editor: label }}`));
    });
  });
  // oxlint-disable-next-line supaterm/no-unreasoned-state-sync -- registers the open-in-editor fallback with the dispatcher for the component's lifetime
  useEffect(
    () =>
      registerCommands(
        { "editor.openFavorite": ({ repeat }) => openFavorite(repeat) },
        { view, when: () => isLive() },
      ),
    [view],
  );
}
