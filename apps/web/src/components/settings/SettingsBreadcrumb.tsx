import { ChevronLeftIcon } from "@supaterm/icons";
import type { Ref } from "react";
import { Button } from "../ui/button";
import { msg, useGT, useMessages, type Msg } from "gt-react";

import {
  WorkspaceBreadcrumb,
  WorkspaceBreadcrumbItem,
  WorkspaceBreadcrumbSeparator,
} from "../WorkspaceBreadcrumb";
import { SETTINGS_SECTION_LABELS } from "./settingsSearch";

const SETTINGS_LABEL = msg("Settings");

const SETTINGS_BREADCRUMB_LABELS: Readonly<Record<string, string | Msg>> = {
  ...SETTINGS_SECTION_LABELS,
  "/settings/diagnostics": msg("Diagnostics"),
  "/settings/open-source-licenses": msg("Open source licenses"),
};

function settingsBreadcrumbLabel(pathname: string): string | Msg | null {
  const normalizedPathname = pathname.replace(/\/+$/, "") || "/";
  return SETTINGS_BREADCRUMB_LABELS[normalizedPathname] ?? null;
}

export function SettingsBreadcrumb({
  pathname,
  onBack,
  backRef,
}: {
  pathname: string;
  onBack: (() => void) | undefined;
  backRef: Ref<HTMLButtonElement>;
}) {
  const gt = useGT();
  const m = useMessages();
  const sectionLabel = settingsBreadcrumbLabel(pathname);

  return (
    <WorkspaceBreadcrumb ariaLabel={gt`Settings breadcrumb`}>
      {onBack ? (
        <WorkspaceBreadcrumbItem className="-ms-4">
          <Button
            ref={backRef}
            variant="ghost-muted"
            size="icon-xl"
            onClick={onBack}
            aria-label={gt`Settings sections`}
          >
            <ChevronLeftIcon className="rtl:rotate-180" />
          </Button>
        </WorkspaceBreadcrumbItem>
      ) : sectionLabel ? (
        <>
          <WorkspaceBreadcrumbItem>{m(SETTINGS_LABEL)}</WorkspaceBreadcrumbItem>
          <WorkspaceBreadcrumbSeparator />
        </>
      ) : null}
      <WorkspaceBreadcrumbItem current className="truncate">
        {m(sectionLabel ?? SETTINGS_LABEL)}
      </WorkspaceBreadcrumbItem>
    </WorkspaceBreadcrumb>
  );
}
