import { useGT } from "gt-react-native";
import { SymbolView } from "./ui/AppSymbol";
import { AppText } from "./ui/AppText";
import { NodeIcon } from "./ui/NodeIcon";
import { Image } from "expo-image";
import { memo, useLayoutEffect, useMemo, useState } from "react";
import { View } from "react-native";
import { useResolveClassNames } from "uniwind";
import type { ProjectFaviconImage as ProjectFaviconSourceImage } from "@supaterm/client-runtime/project-favicon-cache";
import type { EnvironmentProject } from "@supaterm/client-runtime/state/models";
import type { EnvironmentId } from "@supaterm/contracts/baseSchemas";
import type { ProjectIconOverride } from "@supaterm/contracts/project";
import {
  getProjectFaviconCacheKey,
  getProjectFaviconResourceKey,
} from "@supaterm/shared/projectFavicon";
import { useAtomValue } from "@effect/atom-react";
import * as Atom from "effect/reactivity/Atom";
import { projectColorKey } from "@supaterm/shared/projectIdentity";
import { useAppearancePreferences } from "../features/settings/appearance/AppearancePreferencesProvider";
import { projectFaviconUrlAtom } from "../state/assets";
import { projectMonogramColorAtom } from "../state/projectIdentity";
import {
  countGlyphs,
  projectAutoMonogram,
  PROJECT_ICON_TILE,
  projectIconColorClassNames,
  resolveProjectIconGlyph,
  type ProjectIconGlyph,
} from "../lib/projectIcon";
import { resolveProjectFaviconColorScheme } from "../lib/projectFaviconColorScheme";

import {
  beginProjectFaviconRequest,
  createProjectFaviconRequest,
  hasLoadedProjectFavicon,
  markProjectFaviconFailed,
  markProjectFaviconLoaded,
} from "../lib/projectFaviconRequests";

const EMPTY_FAVICON = Atom.make<ProjectFaviconSourceImage | null>(null);

export const ProjectFavicon = memo(function ProjectFavicon(props: {
  readonly environmentId: EnvironmentId;
  readonly open?: boolean;
  readonly size?: number;
  readonly projectTitle: string;
  readonly workspaceRoot?: string | null;
  readonly faviconPath?: string | null;
  readonly projectIcon?: ProjectIconOverride | null;
  /** Projects whose icon to show, in order, when this project has none. */
  readonly fallbackProjects?: ReadonlyArray<ProjectFaviconSource>;
}) {
  const size = props.size ?? 42;
  const glyph = resolveProjectIconGlyph(props.projectIcon);
  const { themeAppearance } = useAppearancePreferences();
  const favicon = useAtomValue(
    props.workspaceRoot == null || glyph !== null
      ? EMPTY_FAVICON
      : projectFaviconUrlAtom({
          environmentId: props.environmentId,
          cwd: props.workspaceRoot,
          faviconPath: props.faviconPath,
          appearance: themeAppearance,
        }),
  );
  const faviconUrl = favicon?.url ?? null;
  // Key remote images by revision so token rotation reuses the cache while changed icons reload.
  const cacheKey =
    faviconUrl && props.workspaceRoot
      ? faviconUrl.startsWith("data:")
        ? getProjectFaviconResourceKey(props.environmentId, props.workspaceRoot, props.faviconPath)
        : getProjectFaviconCacheKey(props.environmentId, props.workspaceRoot, faviconUrl)
      : null;

  if (glyph !== null) {
    return <ProjectIconGlyphView glyph={glyph} size={size} />;
  }

  if (faviconUrl === null && props.fallbackProjects?.length) {
    return (
      <FallbackProjectFavicon
        projects={props.fallbackProjects}
        projectTitle={props.projectTitle}
        size={size}
        open={props.open}
      />
    );
  }

  return (
    <ProjectFaviconImage
      key={cacheKey}
      cacheKey={cacheKey}
      faviconUrl={faviconUrl}
      tile={favicon?.tile ?? false}
      open={props.open}
      projectTitle={props.projectTitle}
      size={size}
    />
  );
});

type ProjectFaviconSource = Pick<
  EnvironmentProject,
  "environmentId" | "workspaceRoot" | "faviconPath" | "projectIcon"
>;

function FallbackProjectFavicon(props: {
  readonly projects: ReadonlyArray<ProjectFaviconSource>;
  readonly projectTitle: string;
  readonly size: number;
  readonly open: boolean | undefined;
}) {
  const [project, ...laterProjects] = props.projects;
  if (!project) return null;
  return (
    <ProjectFavicon
      environmentId={project.environmentId}
      workspaceRoot={project.workspaceRoot}
      faviconPath={project.faviconPath}
      projectIcon={project.projectIcon}
      projectTitle={props.projectTitle}
      size={props.size}
      fallbackProjects={laterProjects}
      {...(props.open === undefined ? {} : { open: props.open })}
    />
  );
}

export function ProjectIconGlyphView(props: {
  readonly glyph: ProjectIconGlyph;
  readonly size: number;
}) {
  const { glyph, size } = props;
  if (glyph.kind === "emoji") {
    return (
      <View style={{ width: size, height: size, alignItems: "center", justifyContent: "center" }}>
        <AppText
          allowFontScaling={false}
          style={{
            fontSize: size * 0.8,
            lineHeight: size,
            textAlign: "center",
            includeFontPadding: false,
          }}
        >
          {glyph.emoji}
        </AppText>
      </View>
    );
  }

  if (glyph.kind === "icon") {
    return <ProjectIconNodeView glyph={glyph} size={size} />;
  }

  const colors = projectIconColorClassNames(glyph.color);
  return (
    <View
      className={colors.background}
      style={{
        width: size,
        height: size,
        borderRadius: size * 0.25,
        alignItems: "center",
        justifyContent: "center",
      }}
    >
      <AppText
        allowFontScaling={false}
        numberOfLines={1}
        className={`font-mono ${colors.text}`}
        style={{
          fontWeight: "700",
          fontSize: size * (countGlyphs(glyph.text) === 1 ? 0.6 : 0.515625),
          lineHeight: size,
          textAlign: "center",
          includeFontPadding: false,
        }}
      >
        {glyph.text}
      </AppText>
    </View>
  );
}

function ProjectFaviconImage(props: {
  readonly cacheKey: string | null;
  readonly faviconUrl: string | null;
  /** Draws a contrasting tile behind an icon the theme's background would swallow. */
  readonly tile: boolean;
  readonly open?: boolean;
  readonly projectTitle: string;
  readonly size: number;
}) {
  const gt = useGT();
  const faviconRequest = createProjectFaviconRequest(props.cacheKey, props.faviconUrl);
  // Registers with the module-level loader before the Image's native onLoad/onError can fire,
  // so stale loads for a superseded URL under the same cacheKey are ignored.
  // oxlint-disable-next-line supaterm/no-unreasoned-state-sync -- marks this favicon URL as the current request in the module registry before the native Image reports load or error
  useLayoutEffect(() => {
    if (faviconRequest === null) return;
    return beginProjectFaviconRequest(faviconRequest);
  }, [faviconRequest]);

  const [status, setStatus] = useState<"loading" | "loaded" | "error">(() =>
    props.faviconUrl?.startsWith("data:") || hasLoadedProjectFavicon(props.cacheKey)
      ? "loaded"
      : "loading",
  );

  const { themeAppearance } = useAppearancePreferences();
  const requestFaviconUrl = faviconRequest?.faviconUrl;
  const inlineFaviconUrl = useMemo(
    () =>
      requestFaviconUrl?.startsWith("data:")
        ? resolveProjectFaviconColorScheme(requestFaviconUrl, themeAppearance)
        : null,
    [requestFaviconUrl, themeAppearance],
  );

  const requestIsActive = faviconRequest !== null;
  const showImage = requestIsActive && status === "loaded";
  const monogramColor = useAtomValue(projectMonogramColorAtom(projectColorKey(props.projectTitle)));
  const fallbackGlyph = showImage ? null : projectAutoMonogram(props.projectTitle, monogramColor);
  const tiled = showImage && props.tile;
  const imageSize = tiled ? props.size * (1 - 2 * PROJECT_ICON_TILE.inset) : props.size;

  return (
    <View
      style={{
        width: props.size,
        height: props.size,
        alignItems: "center",
        justifyContent: "center",
        ...(tiled
          ? {
              backgroundColor: PROJECT_ICON_TILE.colors[themeAppearance],
              borderRadius: props.size * PROJECT_ICON_TILE.radius,
            }
          : {}),
      }}
    >
      {showImage ? null : fallbackGlyph ? (
        <ProjectIconGlyphView glyph={fallbackGlyph} size={props.size} />
      ) : (
        <SymbolView
          name={{ ios: "folder.fill", android: props.open ? "folder_open" : "folder" }}
          size={props.size}
          tintColorClassName={"accent-icon-subtle"}
          type="monochrome"
        />
      )}

      {faviconRequest !== null ? (
        <Image
          key={faviconRequest.faviconUrl}
          source={
            inlineFaviconUrl !== null
              ? { uri: inlineFaviconUrl }
              : { uri: faviconRequest.faviconUrl, cacheKey: faviconRequest.cacheKey }
          }
          cachePolicy={inlineFaviconUrl !== null ? "memory" : "memory-disk"}
          recyclingKey={faviconRequest.cacheKey}
          accessibilityLabel={gt`${{ projectTitle: props.projectTitle }} favicon`}
          style={{
            width: imageSize,
            height: imageSize,
            borderRadius: tiled ? 0 : props.size * 0.16,
            ...(showImage ? {} : { position: "absolute" as const, opacity: 0 }),
          }}
          contentFit="contain"
          onLoad={() => {
            if (!markProjectFaviconLoaded(faviconRequest)) return;
            setStatus("loaded");
          }}
          onError={() => {
            if (!markProjectFaviconFailed(faviconRequest)) return;
            setStatus("error");
          }}
        />
      ) : null}
    </View>
  );
}

function ProjectIconNodeView(props: {
  readonly glyph: Extract<ProjectIconGlyph, { kind: "icon" }>;
  readonly size: number;
}) {
  const { color } = useResolveClassNames(projectIconColorClassNames(props.glyph.color).text);
  return (
    <View
      style={{
        width: props.size,
        height: props.size,
        alignItems: "center",
        justifyContent: "center",
      }}
    >
      <NodeIcon node={props.glyph.node} size={props.size * 0.8} color={color} />
    </View>
  );
}
