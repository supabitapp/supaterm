import { ServerIcon, ShieldIcon } from "@supaterm/icons";
import { Link } from "@tanstack/react-router";
import { msg, useGT, useMessages } from "gt-react";
import type { ComponentType } from "react";

import { cn } from "../../lib/utils";
import { SETTINGS_CONNECTIONS, SETTINGS_SECTION_LABELS } from "./settingsSearch";
import { useSettingsSectionPrefetch } from "./useSettingsSectionPrefetch";

type ConnectionsPage = (typeof SETTINGS_CONNECTIONS.pages)[number];

const CONNECTIONS_PAGE_DETAILS: Readonly<
  Record<
    ConnectionsPage,
    { readonly icon: ComponentType<{ className?: string }>; readonly description: string }
  >
> = {
  "/settings/access": {
    icon: ShieldIcon,
    description: msg("Let devices connect to this machine"),
  },
  "/settings/connections": {
    icon: ServerIcon,
    description: msg("Connect this app to other machines"),
  },
};

/** The two directions a connection runs, as links so each keeps its own address. */
export function ConnectionsViewSwitch({ current }: { readonly current: ConnectionsPage }) {
  const gt = useGT();
  const m = useMessages();
  const preloadSection = useSettingsSectionPrefetch();
  return (
    <nav
      aria-label={gt`Connections`}
      className="@container/connections-views grid grid-cols-2 gap-0.5 rounded-xl bg-input/40 p-0.5"
    >
      {SETTINGS_CONNECTIONS.pages.map((to) => {
        const { icon: Icon, description } = CONNECTIONS_PAGE_DETAILS[to];
        const isCurrent = to === current;
        return (
          <Link
            key={to}
            to={to}
            replace
            hashScrollIntoView={false}
            aria-current={isCurrent ? "page" : undefined}
            onPointerEnter={() => preloadSection(to)}
            onFocus={() => preloadSection(to)}
            className={cn(
              "flex min-w-0 items-start gap-2.5 rounded-lg px-3 py-2 outline-none @max-[26rem]/connections-views:px-2 transition-[color,background-color,box-shadow] focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring motion-reduce:transition-none",
              isCurrent
                ? "bg-background shadow-xs/10 dark:bg-input/72"
                : "hover:bg-background/55 dark:hover:bg-input/32",
            )}
          >
            <Icon
              className={cn(
                "mt-0.5 size-4 shrink-0 @max-[26rem]/connections-views:hidden",
                isCurrent ? "text-foreground" : "text-muted-foreground",
              )}
            />
            <span className="min-w-0">
              <span
                className={cn(
                  "block text-sm font-medium",
                  isCurrent ? "text-foreground" : "text-muted-foreground",
                )}
              >
                {m(SETTINGS_SECTION_LABELS[to])}
              </span>
              <span className="block text-pretty text-xs text-muted-foreground @max-[26rem]/connections-views:hidden">
                {m(description)}
              </span>
            </span>
          </Link>
        );
      })}
    </nav>
  );
}
