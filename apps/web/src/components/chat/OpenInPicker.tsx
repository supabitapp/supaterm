import { useAtomValue } from "@effect/atom-react";
import { ThreadDetailsControl } from "./ThreadDetailsControl";
import { AuthOrchestrationOperateScope } from "@supaterm/contracts/auth";
import type { EnvironmentId } from "@supaterm/contracts/baseSchemas";
import { buildRemoteOpenUrl, EditorId } from "@supaterm/contracts/editor";
import { memo, use, useRef, useState } from "react";
import { BackgroundThreadContext } from "./backgroundThread";
import type { FileManagerAction } from "./OpenInPicker.logic";
import { OPEN_FAVORITE_EDITOR_ATTRIBUTE } from "./OpenInPickerShortcut";
import { usePreferredEditor } from "../../editorPreferences";
import { editorLabelForPlatform } from "../../editorLabels";
import {
  openRemoteEditorUrl,
  useRemoteCapableEditors,
  useRemoteOpenHint,
  useRemoteOpenState,
} from "../../remoteOpen";
import { environmentCatalog } from "../../connection/catalog";
import { ChevronDownIcon, ExternalLinkIcon } from "@supaterm/icons";

import { Group, GroupSeparator } from "../ui/group";
import {
  Menu,
  MenuItem,
  MenuItemLabel,
  MenuPopup,
  MenuShortcut,
  MenuSub,
  MenuSubTrigger,
  MenuSubPopup,
  MenuTrigger,
} from "../ui/menu";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";
import { Tooltip, TooltipPopup, TooltipTrigger } from "../ui/tooltip";
import { type EditorIconOption, editorIconOptions } from "../editorIcons";
import { useShiftHeld } from "~/shortcutModifierState";
import { announce } from "~/lib/announce";
import { cn } from "~/lib/utils";
import { shellEnvironment } from "~/state/shell";
import { useAtomCommand } from "~/state/use-atom-command";
import {
  THREAD_DETAILS_PANEL_CHEVRON_CLASS,
  THREAD_DETAILS_PANEL_ICON_CLASS,
  THREAD_DETAILS_PANEL_SPLIT_GROUP_CLASS,
  THREAD_DETAILS_PANEL_SPLIT_SEPARATOR_CLASS,
} from "./threadDetailsPanelStyles";
import { readEnvironmentScope, useEnvironmentScope } from "~/state/session";
import { useComposerMenuState } from "./useComposerMenuState";
import { useIsPaneInputOwner } from "../../chatPanes/paneScope";
import { T, useGT, Var, useMessages } from "gt-react";
import type { MessageResolver } from "../../i18n/messages";

type OpenInOption = EditorIconOption & { label: string };

const resolveOpenInOptions = (
  platform: string,
  availableEditors: ReadonlyArray<EditorId>,
  resolve: MessageResolver,
  shiftHeld: boolean,
): ReadonlyArray<OpenInOption> => {
  const availableEditorSet = new Set(availableEditors);
  return editorIconOptions(platform).flatMap((option) =>
    availableEditorSet.has(option.value)
      ? [{ ...option, label: editorLabelForPlatform(option.value, platform, resolve, shiftHeld) }]
      : [],
  );
};

function getOpenInIconClass(kind: OpenInOption["kind"]) {
  return cn(kind === "brand" ? "text-foreground opacity-100" : "text-muted-foreground");
}

export const OpenInPicker = memo(function OpenInPicker({
  environmentId,
  openFavoriteEditorShortcutLabel,
  availableEditors,
  openInCwd,
  openInCwdIsFile = false,
  presentation = "toolbar",
  compact = false,
  enableShortcut = true,
  displayMode = "toolbar",
  fileManagerAction = "open",
}: {
  environmentId: EnvironmentId;
  openFavoriteEditorShortcutLabel: string | null;
  availableEditors: ReadonlyArray<EditorId>;
  openInCwd: string | null;
  openInCwdIsFile?: boolean;
  presentation?: "toolbar" | "menu";
  compact?: boolean;
  enableShortcut?: boolean;
  displayMode?: "toolbar" | "panel";
  fileManagerAction?: FileManagerAction;
}) {
  const messages = useMessages();
  const gt = useGT();
  const isPanel = displayMode === "panel";
  const ActionGroup = isPanel ? "div" : Group;
  const panelAnchorRef = useRef<HTMLDivElement | null>(null);
  const openInEditorMutation = useAtomCommand(shellEnvironment.openInEditor, "open in editor");
  const remote = useRemoteOpenState(environmentId);
  const canOperateHost = useEnvironmentScope(environmentId, AuthOrchestrationOperateScope);
  const isHostEditorDenied = remote.mode === "local-exec" && !canOperateHost;
  const canOpenEditor = remote.mode !== "remote-unavailable" && !isHostEditorDenied;
  const [menuOpen, setMenuOpen] = useComposerMenuState(isHostEditorDenied);
  const remoteCapableEditors = useRemoteCapableEditors();
  const [remoteHintSeen, markRemoteHintSeen] = useRemoteOpenHint();
  const environmentLabel = useAtomValue(
    environmentCatalog.catalogValueAtom,
    (catalog) => catalog.entries.get(environmentId)?.target.label ?? null,
  );
  // Remote editors run on the viewing machine; only desktop can probe that PATH.
  const effectiveEditors = remote.mode === "local-exec" ? availableEditors : remoteCapableEditors;
  const [preferredEditor, setPreferredEditor] = usePreferredEditor(effectiveEditors);
  const isEditorUnavailable = (editor: EditorId | null) =>
    editor === "file-manager" && fileManagerAction === "unavailable";

  const openInEditor = async (editorId: EditorId | null): Promise<boolean> => {
    if (!openInCwd) return false;
    const editor = editorId ?? preferredEditor;
    if (!editor || isEditorUnavailable(editor)) return false;
    if (remote.mode === "remote-unavailable") return false;
    if (remote.mode === "remote-links") {
      const url = buildRemoteOpenUrl({
        editor,
        ...remote.host,
        absolutePath: openInCwd,
        isFile: openInCwdIsFile,
      });
      if (url === undefined) return false;
      // Only record hint-seen/preferred when the shell actually accepted
      // the URL (an older desktop build can refuse the editor scheme).
      const opened = await openRemoteEditorUrl(url);
      if (!opened) return false;
      markRemoteHintSeen();
      setPreferredEditor(editor);
      return true;
    }
    if (!readEnvironmentScope(environmentId, AuthOrchestrationOperateScope)) return false;
    const result = openInEditorMutation({
      environmentId,
      input: {
        cwd: openInCwd,
        editor,
        position: {},
        ...(fileManagerAction === "reveal" && editor === "file-manager"
          ? { reveal: true, acceptRevealTargetMissing: true, acceptNoDesktopSession: true }
          : {}),
      },
    });
    setPreferredEditor(editor);
    return (await result)._tag === "Success";
  };

  // Only the focused pane's picker answers the shortcut.
  const ownsPaneInput = useIsPaneInputOwner();
  const backgroundThread = use(BackgroundThreadContext);
  const [hovered, setHovered] = useState(false);
  const [keyboardFocused, setKeyboardFocused] = useState(false);
  const shiftHeld = useShiftHeld(
    (hovered || keyboardFocused || menuOpen) && effectiveEditors.includes("cursor"),
  );
  const openAndAnnounce = (editor: EditorId | null) => {
    if (!editor) return;
    const label = editorLabelForPlatform(editor, navigator.platform, messages, shiftHeld);
    void openInEditor(editor).then((opened) => {
      if (opened) announce(gt`Opened in ${{ editor: label }}`);
    });
  };

  const options = resolveOpenInOptions(navigator.platform, effectiveEditors, messages, shiftHeld);
  const primaryOption = options.find(({ value }) => value === preferredEditor) ?? null;
  const openInLabel = primaryOption
    ? gt`Open in ${{ editor: primaryOption.label }}`
    : gt`Open in editor`;
  const primaryLabel = isPanel
    ? openInLabel
    : gt({ context: "verb, opens the project in the preferred editor" })`Open`;

  const unavailableReason =
    remote.mode === "remote-unavailable"
      ? environmentLabel !== null
        ? gt`No SSH route to ${{ environment: environmentLabel }}`
        : gt`No SSH route to this machine`
      : remote.mode === "remote-links" && options.length === 0
        ? environmentLabel !== null
          ? gt`Open from a computer to edit on ${{ environment: environmentLabel }}`
          : gt`Open from a computer to edit on this machine`
        : null;

  const editorItems = (
    <>
      {unavailableReason !== null ? (
        <MenuItem disabled>{unavailableReason}</MenuItem>
      ) : (
        <>
          {options.length === 0 && (
            <MenuItem disabled>
              <T>No installed editors found</T>
            </MenuItem>
          )}
          {options.map(({ label, Icon, value, kind }) => (
            <MenuItem
              disabled={
                !openInCwd ||
                !canOpenEditor ||
                (presentation === "menu" && isEditorUnavailable(value))
              }
              key={value}
              onClick={() => {
                if (presentation === "menu") {
                  openAndAnnounce(value);
                } else {
                  setPreferredEditor(value);
                }
              }}
            >
              <Icon aria-hidden="true" className={getOpenInIconClass(kind)} />
              <MenuItemLabel>{label}</MenuItemLabel>
              {value === preferredEditor && openFavoriteEditorShortcutLabel && (
                <MenuShortcut>{openFavoriteEditorShortcutLabel}</MenuShortcut>
              )}
            </MenuItem>
          ))}
          {remote.mode === "remote-links" && !remoteHintSeen && (
            <MenuItem disabled>
              {environmentLabel !== null
                ? gt`Opens over SSH. Needs your key on ${{ environment: environmentLabel }}`
                : gt`Opens over SSH. Needs your key on this machine`}
            </MenuItem>
          )}
        </>
      )}
    </>
  );
  if (presentation === "menu") {
    return (
      <>
        {primaryOption && (
          <MenuItem
            disabled={!openInCwd || !canOpenEditor || isEditorUnavailable(preferredEditor)}
            onClick={() => openAndAnnounce(preferredEditor)}
          >
            <primaryOption.Icon className={cn("size-4", getOpenInIconClass(primaryOption.kind))} />
            <MenuItemLabel>
              <T>
                Open in <Var>{primaryOption.label}</Var>
              </T>
            </MenuItemLabel>
            {openFavoriteEditorShortcutLabel && (
              <MenuShortcut>{openFavoriteEditorShortcutLabel}</MenuShortcut>
            )}
          </MenuItem>
        )}
        <MenuSub>
          <MenuSubTrigger disabled={isHostEditorDenied}>
            <ExternalLinkIcon className="size-4" />
            <MenuItemLabel>
              <T>Open in…</T>
            </MenuItemLabel>
          </MenuSubTrigger>
          <MenuSubPopup>{editorItems}</MenuSubPopup>
        </MenuSub>
      </>
    );
  }

  return (
    <ActionGroup
      aria-label={gt`Open in editor`}
      role="group"
      onPointerEnter={(event) => {
        if (event.pointerType !== "touch") setHovered(true);
      }}
      onPointerLeave={() => setHovered(false)}
      onFocus={(event) => setKeyboardFocused(event.target.matches(":focus-visible"))}
      onBlur={() => setKeyboardFocused(false)}
      {...(isPanel
        ? { className: THREAD_DETAILS_PANEL_SPLIT_GROUP_CLASS, ref: panelAnchorRef }
        : {})}
    >
      <Tooltip>
        <TooltipTrigger
          render={
            <ThreadDetailsControl
              aria-label={compact ? gt`Open file in preferred editor` : primaryLabel}
              // Tooltip replaces the button data-slot, so toolbar theming needs a separate hook.
              data-toolbar-control=""
              size={isPanel ? "sm" : "xs"}
              variant={isPanel ? "ghost" : "outline"}
              part="primary"
              panel={isPanel}
              disabled={
                !preferredEditor ||
                !openInCwd ||
                !canOpenEditor ||
                isEditorUnavailable(preferredEditor)
              }
              {...(enableShortcut && !backgroundThread && ownsPaneInput
                ? { [OPEN_FAVORITE_EDITOR_ATTRIBUTE]: "" }
                : {})}
              onClick={() => openAndAnnounce(preferredEditor)}
            />
          }
        >
          {primaryOption?.Icon ? (
            <primaryOption.Icon
              aria-hidden="true"
              className={cn(
                isPanel ? THREAD_DETAILS_PANEL_ICON_CLASS : "size-3.5",
                getOpenInIconClass(primaryOption.kind),
              )}
            />
          ) : (
            <ExternalLinkIcon
              aria-hidden="true"
              className={isPanel ? THREAD_DETAILS_PANEL_ICON_CLASS : "size-3.5"}
            />
          )}
          <span
            className={cn(
              compact
                ? "sr-only"
                : "sr-only @3xl/header-actions:not-sr-only @3xl/header-actions:ml-0.5",
              isPanel && "not-sr-only ml-0 min-w-0 truncate",
            )}
          >
            {primaryLabel}
          </span>
        </TooltipTrigger>
        <TooltipPopup side="top" shortcut={openFavoriteEditorShortcutLabel}>
          {openInLabel}
        </TooltipPopup>
      </Tooltip>
      {isPanel ? (
        <span aria-hidden="true" className={THREAD_DETAILS_PANEL_SPLIT_SEPARATOR_CLASS} />
      ) : (
        <GroupSeparator {...(!compact ? { className: "hidden @3xl/header-actions:block" } : {})} />
      )}
      <Menu open={menuOpen} onOpenChange={setMenuOpen}>
        <SharedTooltipTrigger
          render={
            <MenuTrigger
              disabled={isHostEditorDenied}
              render={
                <ThreadDetailsControl
                  aria-label={gt`Choose editor`}
                  data-toolbar-control=""
                  size={isPanel ? "sm" : "icon-xs"}
                  variant={isPanel ? "ghost" : "outline"}
                  part="secondary"
                  panel={isPanel}
                />
              }
            />
          }
          label={
            <>
              <T>Choose editor</T>
            </>
          }
        >
          <ChevronDownIcon
            aria-hidden="true"
            className={isPanel ? THREAD_DETAILS_PANEL_CHEVRON_CLASS : "size-4"}
          />
        </SharedTooltipTrigger>
        <MenuPopup
          align="end"
          {...(isPanel ? { anchor: panelAnchorRef } : {})}
          className={isPanel ? "w-(--anchor-width)" : undefined}
        >
          {editorItems}
        </MenuPopup>
      </Menu>
    </ActionGroup>
  );
});
