import { THREAD_GROUPING_OPTIONS } from "@supaterm/client-runtime/state/thread-grouping";
import { THREAD_ROWS_OPTIONS } from "@supaterm/client-runtime/thread-row-layout";
import { SidebarEnvironmentFilter } from "./SidebarEnvironmentFilter";
import { FolderPlusIcon, SlidersHorizontalIcon } from "@supaterm/icons";
import { T, useGT, useMessages } from "gt-react";
import type { ComponentProps, ReactNode } from "react";
import { updateClientSettings, useClientSettings } from "../../hooks/useSettings";
import {
  Menu,
  MenuCheckboxItem,
  MenuGroup,
  MenuGroupLabel,
  MenuItem,
  MenuPopup,
  MenuRadioGroup,
  MenuRadioItem,
  MenuRadioItemIndicator,
  MenuSeparator,
  MenuTrigger,
} from "../ui/menu";
import { SidebarHeaderIconButton } from "./SidebarHeaderActions";
import { resolveSidebarThreadRows, saveSidebarThreadRows } from "./sidebarThreadRows";

export function SidebarThreadListMenu({
  open,
  onOpenChange,
  hidesOfflineThreads,
  projectFilter,
  environmentFilter,
  onAddProject,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Whether hiding offline environments leaves out a row the list would otherwise show. */
  hidesOfflineThreads: boolean;
  projectFilter: ReactNode;
  environmentFilter: ComponentProps<typeof SidebarEnvironmentFilter> | null;
  onAddProject: () => void;
}) {
  const gt = useGT();
  const messages = useMessages();
  const grouping = useClientSettings((settings) => settings.sidebarThreadGrouping);
  const rows = useClientSettings(resolveSidebarThreadRows);
  const hideOfflineEnvironments = useClientSettings(
    (settings) => settings.sidebarHideOfflineEnvironments,
  );
  return (
    <Menu open={open} onOpenChange={onOpenChange}>
      <MenuTrigger
        render={
          <SidebarHeaderIconButton
            label={
              hidesOfflineThreads
                ? gt`Thread list options, offline environments hidden`
                : gt`Thread list options`
            }
          />
        }
      >
        <SlidersHorizontalIcon />
        {hidesOfflineThreads ? (
          <span
            aria-hidden
            className="absolute right-1 top-1 size-1.5 rounded-full bg-muted-foreground"
          />
        ) : null}
      </MenuTrigger>
      <MenuPopup align="end">
        <MenuGroup>
          <MenuGroupLabel>
            <T>Group by</T>
          </MenuGroupLabel>
          <MenuRadioGroup
            value={grouping}
            onValueChange={(value) => {
              const option = THREAD_GROUPING_OPTIONS.find((entry) => entry.value === value);
              if (option) void updateClientSettings({ sidebarThreadGrouping: option.value });
            }}
          >
            {THREAD_GROUPING_OPTIONS.map((option) => (
              <SidebarMenuRadioItem key={option.value} value={option.value}>
                {messages(option.label)}
              </SidebarMenuRadioItem>
            ))}
          </MenuRadioGroup>
        </MenuGroup>
        <MenuSeparator />
        <MenuGroup>
          <MenuGroupLabel>
            <T>Thread rows</T>
          </MenuGroupLabel>
          <MenuRadioGroup
            value={rows}
            onValueChange={(value) => {
              const option = THREAD_ROWS_OPTIONS.find((entry) => entry.value === value);
              if (option) void saveSidebarThreadRows(option.value);
            }}
          >
            {THREAD_ROWS_OPTIONS.map((option) => (
              <SidebarMenuRadioItem key={option.value} value={option.value}>
                {messages(option.label)}
              </SidebarMenuRadioItem>
            ))}
          </MenuRadioGroup>
        </MenuGroup>
        <MenuSeparator />
        {projectFilter}
        {environmentFilter && <SidebarEnvironmentFilter {...environmentFilter} />}
        <MenuCheckboxItem
          variant="switch"
          checked={hideOfflineEnvironments}
          closeOnClick={false}
          onCheckedChange={(checked) =>
            void updateClientSettings({ sidebarHideOfflineEnvironments: checked })
          }
        >
          <T>Hide offline environments</T>
        </MenuCheckboxItem>
        <MenuSeparator />
        <MenuItem onClick={onAddProject}>
          <FolderPlusIcon />
          <T>Add project</T>
        </MenuItem>
      </MenuPopup>
    </Menu>
  );
}

function SidebarMenuRadioItem({ value, children }: { value: string; children: ReactNode }) {
  return (
    <MenuRadioItem value={value}>
      <span className="flex items-center gap-6">
        <span className="flex-1">{children}</span>
        <MenuRadioItemIndicator />
      </span>
    </MenuRadioItem>
  );
}
