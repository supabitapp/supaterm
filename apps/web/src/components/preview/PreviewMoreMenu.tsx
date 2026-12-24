import type { DesktopPreviewColorScheme } from "@supaterm/contracts/ipc";
import type { KeybindingCommand } from "@supaterm/contracts/keybindings";
import { EllipsisVerticalIcon, MinusIcon, PlusIcon, RotateCcwIcon } from "@supaterm/icons";
import { useId, type ReactNode } from "react";

import { Button } from "~/components/ui/button";
import {
  Menu,
  MenuDescription,
  MenuItem,
  MenuPopup,
  MenuShortcut,
  MenuRadioGroup,
  MenuRadioItem,
  MenuGroup,
  MenuGroupLabel,
  MenuSeparator,
  MenuSub,
  MenuSubPopup,
  MenuSubTrigger,
  MenuTrigger,
} from "~/components/ui/menu";
import { SharedTooltipTrigger } from "~/components/ui/shared-tooltip";
import { Tooltip, TooltipPopup, TooltipTrigger } from "~/components/ui/tooltip";
import { useInlineConfirm } from "~/hooks/useInlineConfirm";
import { useShortcutLabel } from "~/hooks/useShortcutLabel";
import { PREVIEW_FOCUS_SHORTCUT_OPTIONS } from "~/lib/previewFocus";
import { msg, T, useGT, useMessages, Var, type Msg } from "gt-react";

const COLOR_SCHEME_OPTIONS: ReadonlyArray<{
  value: DesktopPreviewColorScheme;
  label: string | Msg;
}> = [
  { value: "system", label: msg({ context: "color scheme" })`System` },
  { value: "light", label: msg({ context: "color scheme" })`Light` },
  { value: "dark", label: msg({ context: "color scheme" })`Dark` },
];

function ZoomButton({
  label,
  command,
  variant,
  disabled,
  onClick,
  children,
}: {
  label: string;
  command: KeybindingCommand;
  variant: "outline" | "ghost";
  disabled: boolean;
  onClick: () => void;
  children: ReactNode;
}) {
  const shortcut = useShortcutLabel(command, PREVIEW_FOCUS_SHORTCUT_OPTIONS);
  return (
    <Tooltip>
      <TooltipTrigger
        render={
          <Button
            variant={variant}
            size="icon-xs"
            type="button"
            onClick={onClick}
            aria-label={label}
            disabled={disabled}
          />
        }
      >
        {children}
      </TooltipTrigger>
      <TooltipPopup shortcut={shortcut}>{label}</TooltipPopup>
    </Tooltip>
  );
}

export interface PreviewMoreMenuActions {
  readonly hardReload: () => void;
  readonly setColorScheme: (colorScheme: DesktopPreviewColorScheme) => void;
  readonly zoomIn: () => void;
  readonly zoomOut: () => void;
  readonly resetZoom: () => void;
  readonly clearCookies: () => void;
  readonly clearCache: () => void;
  readonly openDevTools?: () => void;
  readonly toggleNativePictureInPicture?: () => void;
  readonly find?: () => void;
}

interface Props {
  enabled: boolean;
  actions: PreviewMoreMenuActions;
  zoomFactor: number;
  colorScheme: DesktopPreviewColorScheme;
  deviceToolbarVisible: boolean;
  onToggleDeviceToolbar: () => void;
  nativePictureInPicture: boolean;
  profileLabel: ReactNode;
  findShortcutLabel?: string | null;
  move?: { readonly label: string; readonly onMove: () => void };
}

const MenuTriggerButton = () => {
  const gt = useGT();
  return (
    <SharedTooltipTrigger
      render={
        <MenuTrigger
          render={
            <Button variant="ghost" size="icon-xs" type="button" aria-label={gt`Preview menu`} />
          }
        />
      }
      label={
        <>
          <T context="more actions menu">More</T>
        </>
      }
    >
      <EllipsisVerticalIcon />
    </SharedTooltipTrigger>
  );
};

export function PreviewMoreMenu({
  enabled,
  actions,
  zoomFactor,
  colorScheme,
  deviceToolbarVisible,
  onToggleDeviceToolbar,
  nativePictureInPicture,
  profileLabel,
  findShortcutLabel,
  move,
}: Props) {
  const gt = useGT();
  const m = useMessages();
  const confirm = useInlineConfirm<"cookies" | "cache">();
  const cookiesHintId = useId();
  const zoomLabel = `${Math.round(zoomFactor * 100)}%`;
  const disabled = !enabled;
  return (
    <Menu>
      <MenuTriggerButton />
      <MenuPopup align="end" sideOffset={6}>
        {actions.find ? (
          <MenuItem onClick={actions.find} disabled={disabled}>
            <T>Find on page</T>
            {findShortcutLabel ? <MenuShortcut>{findShortcutLabel}</MenuShortcut> : null}
          </MenuItem>
        ) : null}
        <MenuItem onClick={actions.hardReload} disabled={disabled}>
          <T>Hard reload</T>
        </MenuItem>
        {actions.openDevTools ? (
          <MenuItem onClick={actions.openDevTools} disabled={disabled}>
            <T>Toggle DevTools</T>
          </MenuItem>
        ) : null}
        {actions.toggleNativePictureInPicture ? (
          <MenuItem onClick={actions.toggleNativePictureInPicture} disabled={disabled}>
            {nativePictureInPicture
              ? gt`Close separate preview window`
              : gt`Open separate preview window`}
          </MenuItem>
        ) : null}
        {move ? <MenuItem onClick={move.onMove}>{move.label}</MenuItem> : null}
        <MenuItem onClick={onToggleDeviceToolbar} disabled={disabled}>
          {deviceToolbarVisible ? gt`Hide device toolbar` : gt`Show device toolbar`}
        </MenuItem>
        <MenuSub>
          <MenuSubTrigger disabled={disabled}>
            <T>Appearance</T>
          </MenuSubTrigger>
          <MenuSubPopup>
            <MenuRadioGroup
              value={colorScheme}
              onValueChange={(value) => actions.setColorScheme(value as DesktopPreviewColorScheme)}
            >
              {COLOR_SCHEME_OPTIONS.map((option) => (
                <MenuRadioItem key={option.value} value={option.value}>
                  {m(option.label)}
                </MenuRadioItem>
              ))}
            </MenuRadioGroup>
          </MenuSubPopup>
        </MenuSub>
        <MenuSeparator />
        <MenuItem
          closeOnClick={false}
          onClick={(event: React.MouseEvent) => event.preventDefault()}
          className="justify-between"
          disabled={disabled}
        >
          <span>
            <T>Zoom</T>
          </span>
          <span className="flex items-center gap-1">
            <ZoomButton
              label={gt`Zoom out`}
              command="preview.zoomOut"
              variant="outline"
              disabled={disabled}
              onClick={actions.zoomOut}
            >
              <MinusIcon />
            </ZoomButton>
            <span className="min-w-12 text-center text-xs tabular-nums text-muted-foreground">
              {zoomLabel}
            </span>
            <ZoomButton
              label={gt`Zoom in`}
              command="preview.zoomIn"
              variant="outline"
              disabled={disabled}
              onClick={actions.zoomIn}
            >
              <PlusIcon />
            </ZoomButton>
            <ZoomButton
              label={gt`Reset zoom`}
              command="preview.resetZoom"
              variant="ghost"
              disabled={disabled}
              onClick={actions.resetZoom}
            >
              <RotateCcwIcon />
            </ZoomButton>
          </span>
        </MenuItem>
        <MenuSeparator />
        <MenuGroup>
          {profileLabel ? (
            <MenuGroupLabel className="max-w-64">
              <span className="block wrap-anywhere">
                <T>
                  Profile: <Var>{profileLabel}</Var>
                </T>
              </span>
            </MenuGroupLabel>
          ) : null}
          <MenuItem
            disabled={disabled}
            {...confirm.bind("cookies", actions.clearCookies)}
            aria-describedby={confirm.armed === "cookies" ? cookiesHintId : undefined}
          >
            {confirm.armed === "cookies" ? gt`Confirm clear` : <T>Clear cookies</T>}
          </MenuItem>
          {confirm.armed === "cookies" ? (
            <MenuDescription id={cookiesHintId}>
              <T>Signs you out of every site in this profile.</T>
            </MenuDescription>
          ) : null}
          <MenuItem disabled={disabled} {...confirm.bind("cache", actions.clearCache)}>
            {confirm.armed === "cache" ? gt`Confirm clear` : <T>Clear cache</T>}
          </MenuItem>
        </MenuGroup>
      </MenuPopup>
    </Menu>
  );
}
