import { resolveFilesystemReadAccess } from "@supaterm/client-runtime/state/filesystem";
import { projectPanelPath } from "@supaterm/client-runtime/project-entry-path";
import { environmentSession } from "../../state/session";
import type { EnvironmentId } from "@supaterm/contracts/baseSchemas";
import { AppBar } from "../../components/ui/AppBar";
import { ScreenContent } from "../../components/ui/ScreenContent";
import { useState } from "react";
import { SheetPane } from "../../components/ui/SheetPane";

import { useEnvironmentQuery } from "../../state/query";
import { useEnvironmentConnection } from "../../state/presentation";
import { useAppearancePreferences } from "../settings/appearance/AppearancePreferencesProvider";
import { FileTreeBrowser } from "./FileTreeBrowser";
import { useFileTreeEntries } from "./useFileTreeEntries";
import { preloadWorkspaceFileContents } from "./preload-workspace-file";
import { useGT, useMessages } from "gt-react-native";

export function ThreadFileNavigatorPane(props: {
  readonly cwd: string;
  readonly environmentId: EnvironmentId;
  readonly projectName: string;
  readonly selectedPath: string | null;
  readonly onSelectFile: (path: string) => void;
}) {
  const messages = useMessages();
  const gt = useGT();
  const workspaceKey = JSON.stringify([props.environmentId, props.cwd]);
  // The pane stays mounted across thread switches; a query only filters the workspace it was typed in.
  const [search, setSearch] = useState({ workspaceKey, query: "" });
  const searchQuery = search.workspaceKey === workspaceKey ? search.query : "";
  const setSearchQuery = (query: string) => setSearch({ workspaceKey, query });
  const { themeAppearance: highlightTheme } = useAppearancePreferences();
  const fileAccessSession = useEnvironmentQuery(
    environmentSession.sessionStateAtom(props.environmentId),
  );
  const fileEnvironment = useEnvironmentConnection(props.environmentId);
  const fileAccess = resolveFilesystemReadAccess(
    {
      isCatalogReady: fileEnvironment.isReady,
      connection: fileEnvironment.connection,
      session: fileAccessSession.data,
      sessionError: fileAccessSession.error,
    },
    messages,
  );
  const { canReadFiles } = fileAccess;
  const entriesQuery = useFileTreeEntries({
    environmentId: props.environmentId,
    cwd: canReadFiles ? props.cwd : null,
    searchQuery,
  });
  const handlePreviewFile = (relativePath: string) => {
    preloadWorkspaceFileContents({
      cwd: props.cwd,
      environmentId: props.environmentId,
      relativePath: projectPanelPath(relativePath),
      theme: highlightTheme,
    });
  };
  const error = canReadFiles
    ? entriesQuery.error
    : fileAccess.isPending
      ? null
      : (fileAccess.error ?? gt`This connection cannot read host files.`);
  const fileTree = (
    <FileTreeBrowser
      key={workspaceKey}
      revealSelection={entriesQuery.revealSelection}
      expandedPaths={entriesQuery.expandedPaths}
      setExpandedPaths={entriesQuery.setExpandedPaths}
      entries={entriesQuery.entries}
      loadingDirectories={entriesQuery.loadingDirectories}
      onLoadDirectory={entriesQuery.loadDirectory}
      error={error}
      isPending={fileAccess.isPending || entriesQuery.isPending}
      isRefreshing={entriesQuery.isRefreshing}
      searchQuery={searchQuery}
      searchResultPaths={entriesQuery.searchResultPaths}
      searchTruncated={entriesQuery.searchTruncated}
      selectedPath={props.selectedPath ?? entriesQuery.selectedPath}
      onPreviewFile={handlePreviewFile}
      onRefresh={entriesQuery.refresh}
      onSelectFile={(path) => {
        entriesQuery.selectPath(path);
        props.onSelectFile(path);
      }}
    />
  );

  return (
    <SheetPane>
      <AppBar
        title={gt({ context: "screen title, workspace files" })`Files`}
        subtitle={props.projectName}
        search={
          error && entriesQuery.entries.length === 0 && searchQuery.length === 0
            ? undefined
            : {
                value: searchQuery,
                onChangeText: setSearchQuery,
                placeholder: gt`Search files`,
              }
        }
        refresh={{ accessibilityLabel: gt`Refresh files`, onPress: entriesQuery.refresh }}
      />
      <ScreenContent insetHorizontal avoidsKeyboard>
        {fileTree}
      </ScreenContent>
    </SheetPane>
  );
}
