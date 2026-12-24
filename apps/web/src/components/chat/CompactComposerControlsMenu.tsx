import type { ResolvedKeybindingsConfig } from "@supaterm/contracts/keybindings";
import { RuntimeMode } from "@supaterm/contracts/providerPolicy";
import { memo, type ReactNode } from "react";
import { EllipsisIcon } from "@supaterm/icons";
import {
  Menu,
  MenuPopup,
  MenuRadioGroup,
  MenuRadioItem,
  MenuSeparator as MenuDivider,
  MenuShortcut,
  MenuTrigger,
} from "../ui/menu";
import { shortcutLabelForCommand } from "../../keybindings";
import { ComposerControl, ComposerControlIcon } from "./ComposerControl";
import { useComposerMenuProps } from "./composerEventScope";
import { useComposerMenuState } from "./useComposerMenuState";
import { T, useGT, useMessages, type Msg } from "gt-react";

export const CompactComposerControlsMenu = memo(function CompactComposerControlsMenu(props: {
  runtimeMode: RuntimeMode;
  runtimeModeOptions: ReadonlyArray<{
    readonly mode: RuntimeMode;
    readonly label: string | Msg;
    readonly disabledReason?: string;
  }>;
  keybindings: ResolvedKeybindingsConfig;
  traitsMenuContent?: ReactNode;
  size?: "sm" | "xs";
  /** Close the portaled popup when its trigger hides. */
  hidden?: boolean;
  onRuntimeModeChange: (mode: RuntimeMode) => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const composerFloatingLayerProps = useComposerMenuProps();
  const size = props.size ?? "sm";
  const [open, setOpen] = useComposerMenuState(props.hidden);
  const runtimeModeShortcut = shortcutLabelForCommand(props.keybindings, "composer.mode");
  const ceilingReason = props.runtimeModeOptions.find(
    (option) => option.disabledReason !== undefined,
  )?.disabledReason;

  return (
    <Menu open={open} onOpenChange={setOpen}>
      <MenuTrigger
        render={
          <ComposerControl
            size={size}
            className="shrink-0"
            aria-label={gt`More composer controls`}
            data-composer-shortcut={
              props.traitsMenuContent ? "composer.mode composer.effort" : "composer.mode"
            }
          />
        }
      >
        <ComposerControlIcon icon={EllipsisIcon} size={size} />
      </MenuTrigger>
      <MenuPopup align="start" {...composerFloatingLayerProps}>
        {props.traitsMenuContent ? (
          <>
            {props.traitsMenuContent}
            <MenuDivider />
          </>
        ) : null}
        <div className="flex items-center gap-2 px-2 py-1.5 font-medium text-muted-foreground text-xs">
          <T context="menu section heading, agent permission mode">Access</T>
          {runtimeModeShortcut ? <MenuShortcut>{runtimeModeShortcut}</MenuShortcut> : null}
        </div>
        <MenuRadioGroup
          value={props.runtimeMode}
          onValueChange={(value) => {
            if (!value || value === props.runtimeMode) return;
            props.onRuntimeModeChange(value as RuntimeMode);
          }}
        >
          {props.runtimeModeOptions.map((option) => (
            <MenuRadioItem
              key={option.mode}
              variant="check"
              value={option.mode}
              disabled={option.disabledReason !== undefined}
            >
              {m(option.label)}
            </MenuRadioItem>
          ))}
        </MenuRadioGroup>
        {ceilingReason !== undefined ? (
          <p className="max-w-64 px-2 py-1.5 text-muted-foreground text-xs">{ceilingReason}</p>
        ) : null}
      </MenuPopup>
    </Menu>
  );
});
