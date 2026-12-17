import { useRouterState } from "@tanstack/react-router";
import { useGT } from "gt-react";
import { useRef, useState, type ReactNode } from "react";
import { flushSync } from "react-dom";
import { workspaceAreaProps } from "../../lib/workspaceFocus";
import { useSidebar } from "../ui/sidebar";
import { SettingsBreadcrumb } from "./SettingsBreadcrumb";
import { SettingsSidebarNav } from "./SettingsSidebarNav";

export function SettingsNavigation({
  pathname,
  children,
  pageAction,
  close,
}: {
  pathname: string;
  children?: ReactNode;
  pageAction?: ReactNode;
  close?: ReactNode;
}) {
  const gt = useGT();
  const { isMobile } = useSidebar();
  const location = useRouterState({
    select: ({ location, resolvedLocation, matches }) =>
      matches.at(-1)?.pathname === location.pathname ? location : (resolvedLocation ?? location),
  });
  const entry = location.state.__TSR_key ?? location.pathname;
  const [listEntry, setListEntry] = useState(
    isMobile && location.state.settingsIndex ? entry : null,
  );
  const sections = useRef<HTMLElement>(null);
  const back = useRef<HTMLButtonElement>(null);
  const listOpen = isMobile && listEntry === entry;
  const contentArea = workspaceAreaProps("settings", 1, gt`Settings content`);
  const openList = () => {
    flushSync(() => setListEntry(entry));
    const active = sections.current?.querySelector<HTMLElement>('[aria-current="page"]');
    (active ?? sections.current)?.focus();
  };
  const showPage = () => {
    flushSync(() => setListEntry(null));
    back.current?.focus();
  };

  return (
    <div className="grid min-h-0 flex-1 grid-rows-[auto_minmax(0,1fr)] md:grid-cols-[auto_minmax(0,1fr)]">
      <SettingsSidebarNav
        ref={sections}
        pathname={location.pathname}
        view={isMobile ? (listOpen ? "list" : "page") : "wide"}
        onOpenList={openList}
        onShowPage={showPage}
      />
      <header className="row-start-1 flex h-12 min-w-0 items-center gap-3 border-b ps-5 pe-2 md:col-start-2">
        <SettingsBreadcrumb
          pathname={listOpen ? "/settings" : pathname}
          backRef={back}
          onBack={isMobile && !listOpen ? openList : undefined}
        />
        <div className="ms-auto flex shrink-0 items-center gap-1">
          {listOpen ? null : pageAction}
          {close}
        </div>
      </header>
      <div {...contentArea} hidden={listOpen} className="flex min-h-0 min-w-0 flex-col">
        {children}
      </div>
    </div>
  );
}
