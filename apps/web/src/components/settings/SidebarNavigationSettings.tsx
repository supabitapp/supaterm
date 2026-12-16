import {
  NAVIGATION_ENTRY_LABELS,
  OPTIONAL_NAVIGATION_ENTRIES,
} from "@supaterm/client-runtime/navigation-entries";
import { T, useGT, useMessages, Var } from "gt-react";
import { ChartColumnIcon, ChevronDownIcon, ClockIcon } from "@supaterm/icons";
import { useHiddenNavigationEntries } from "../../hooks/useHiddenNavigationEntries";
import { IssueGlyph } from "../issue/issuePresentation";
import { PullRequestGlyph } from "../pullRequest/pullRequestIcons";
import { Button } from "../ui/button";
import { Menu, MenuCheckboxItem, MenuPopup, MenuTrigger } from "../ui/menu";
import { SettingResetButton, SettingsRow } from "./settingsLayout";
import { useSearchableSetting } from "./settingsSearch";

const NAVIGATION_ENTRY_ICONS = {
  pullRequests: PullRequestGlyph.pullRequest,
  issues: IssueGlyph.issue,
  usage: ChartColumnIcon,
  automations: ClockIcon,
} as const;

export function SidebarNavigationSettings() {
  const gt = useGT();
  const m = useMessages();
  const setting = useSearchableSetting();
  const [hidden, setHidden] = useHiddenNavigationEntries();
  const visibleCount = OPTIONAL_NAVIGATION_ENTRIES.filter(
    (entry) => !hidden.includes(entry),
  ).length;
  return (
    <SettingsRow
      {...setting("navigation-entries")}
      devicePreference
      description={<T>Choose sidebar links for this device. Settings is always visible.</T>}
      resetAction={
        hidden.length > 0 ? (
          <SettingResetButton
            label={gt({ context: "setting name in a reset button label" })`navigation entries`}
            onClick={() => setHidden([])}
          />
        ) : null
      }
      control={
        <Menu>
          <MenuTrigger
            render={
              <Button
                variant="ghost-muted"
                size="comfortable"
                className="-mx-2 -my-1.5 w-[calc(100%+1rem)] justify-between @min-[32rem]/settings-row:w-56 @min-[32rem]/settings-row:justify-end"
                aria-label={gt`Navigation entries: ${{ enabled: visibleCount }} of ${{ total: OPTIONAL_NAVIGATION_ENTRIES.length }} on`}
              />
            }
          >
            <T>
              <Var>{visibleCount}</Var> of <Var>{OPTIONAL_NAVIGATION_ENTRIES.length}</Var> on
            </T>
            <ChevronDownIcon aria-hidden className="size-3" />
          </MenuTrigger>
          <MenuPopup align="end">
            {OPTIONAL_NAVIGATION_ENTRIES.map((entry) => {
              const Icon = NAVIGATION_ENTRY_ICONS[entry];
              const label = m(NAVIGATION_ENTRY_LABELS[entry]);
              return (
                <MenuCheckboxItem
                  key={entry}
                  indicatorPlacement="end"
                  checked={!hidden.includes(entry)}
                  onCheckedChange={(checked) =>
                    setHidden((current) =>
                      checked ? current.filter((value) => value !== entry) : [...current, entry],
                    )
                  }
                >
                  <span className="flex items-center gap-2">
                    <Icon aria-hidden className="size-3.5 shrink-0 text-muted-foreground" />
                    <span>{label}</span>
                  </span>
                </MenuCheckboxItem>
              );
            })}
          </MenuPopup>
        </Menu>
      }
    />
  );
}
