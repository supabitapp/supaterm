import type { EnvironmentProject } from "@supaterm/client-runtime/state/shell";
import { getProjectFaviconResourceKey } from "@supaterm/shared/projectFavicon";
import type { ThemeAppearance } from "@supaterm/shared/themePalettes";
import { FolderIcon, ListTreeIcon, NodeIcon } from "@supaterm/icons";
import type { ThreadGroup } from "@supaterm/contracts/orchestrationV2";
import {
  isProjectSymbolIcon,
  type ProjectIconOverride,
  type ProjectSymbolIconOverride,
} from "@supaterm/contracts/project";
import type { ComponentType, ReactNode } from "react";
import { lazy, Suspense, useState } from "react";
import { useAtomValue } from "@effect/atom-react";
import type { ProjectFaviconImage as ProjectFaviconSource } from "@supaterm/client-runtime/project-favicon-cache";
import { projectFaviconCache } from "../assets/projectFaviconCache";
import { useRenderedAppearance } from "../hooks/useTheme";
import { projectFaviconUrlAtom, refreshProjectFaviconUrl } from "../state/assets";
import { useProjectIdentity } from "../state/projectIdentity";
import { projectIconColorClassName } from "../projectIconColors";
import { ProjectMonogram } from "./ProjectMonogram";
import { observeIntersection } from "~/lib/observeIntersection";
import { cn } from "~/lib/utils";

// The project icon set loads as one chunk, only once a project picks an icon.
const ProjectSymbolIcon = lazy(() =>
  import("@supaterm/icons/project").then(({ resolveProjectIcon }) => ({
    default: function ProjectSymbolIcon(props: {
      icon: ProjectSymbolIconOverride;
      className: string;
    }) {
      return <NodeIcon node={resolveProjectIcon(props.icon).node} className={props.className} />;
    },
  })),
);

function DynamicProjectIconFallback() {
  return <FolderIcon className="size-full text-inherit" />;
}

const DEFERRED_FAVICON_SETTLE_MS = 50;

export type ProjectFaviconProject = Pick<
  EnvironmentProject,
  "environmentId" | "workspaceRoot" | "title" | "faviconPath" | "projectIcon"
>;

interface ProjectFaviconProps {
  readonly project: ProjectFaviconProject;
  readonly className?: string | undefined;
  readonly fallbackIcon?: ComponentType<{ className?: string }> | undefined;
  /** Projects whose icon to show, in order, when this project has none. */
  readonly fallbackProjects?: ReadonlyArray<ProjectFaviconProject>;
  /** The monogram shown when none of them has an icon. Defaults to this project's title. */
  readonly monogramTitle?: string;
  /** Defers automatic icon URL requests until the icon stays visible briefly. */
  readonly defer?: boolean | undefined;
}

function renderExplicitProjectIcon(
  icon: ProjectIconOverride | null | undefined,
  className?: string,
): ReactNode | null {
  if (icon?.kind === "monogram") {
    return <ProjectMonogram text={icon.text} color={icon.color} className={className} />;
  }
  if (icon?.kind === "emoji") {
    return <ProjectFaviconFallback className={className} icon={FolderIcon} emoji={icon.emoji} />;
  }
  if (icon && isProjectSymbolIcon(icon)) {
    const colorClassName = projectIconColorClassName(icon.color);
    const iconClassName = cn(
      "inline-flex size-3.5 shrink-0 items-center justify-center",
      colorClassName,
      className,
    );
    return (
      <span aria-hidden="true" className={iconClassName}>
        <Suspense fallback={<DynamicProjectIconFallback />}>
          <ProjectSymbolIcon icon={icon} className={cn("size-full", colorClassName)} />
        </Suspense>
      </span>
    );
  }
  return null;
}

export function ProjectFavicon(input: ProjectFaviconProps) {
  const explicit = renderExplicitProjectIcon(input.project.projectIcon, input.className);
  if (explicit !== null) return explicit;
  if (input.defer) return <DeferredAutomaticProjectFavicon {...input} />;
  return <AutomaticProjectFavicon {...input} />;
}

/** A tile sits behind an icon its theme's background would swallow, such as a black logo. */
function ProjectFaviconImg(props: {
  readonly image: ProjectFaviconSource;
  readonly className: string | undefined;
  readonly onError?: () => void;
}) {
  return (
    <img
      src={props.image.url}
      alt=""
      className={cn(
        "size-3.5 shrink-0 rounded-[25%] object-contain",
        props.image.tile && "bg-icon-tile p-px",
        props.className,
      )}
      onError={props.onError}
    />
  );
}

function previewProjectIcon(input: ProjectFaviconProps, appearance: ThemeAppearance): ReactNode {
  const candidates = input.fallbackProjects
    ? [input.project, ...input.fallbackProjects]
    : [input.project];
  for (const candidate of candidates) {
    const explicit = renderExplicitProjectIcon(candidate.projectIcon, input.className);
    if (explicit !== null) return explicit;
    const cached = projectFaviconCache.peek({
      environmentId: candidate.environmentId,
      cwd: candidate.workspaceRoot,
      faviconPath: candidate.faviconPath,
      appearance,
    });
    if (cached) return <ProjectFaviconImg image={cached} className={input.className} />;
  }
  return (
    <ProjectFaviconFallback
      className={input.className}
      icon={input.fallbackIcon ?? FolderIcon}
      projectName={input.monogramTitle ?? input.project.title}
    />
  );
}

function DeferredAutomaticProjectFavicon(input: ProjectFaviconProps) {
  const appearance = useRenderedAppearance();
  const [activated, setActivated] = useState(() => typeof IntersectionObserver === "undefined");
  if (activated) {
    return <AutomaticProjectFavicon {...input} />;
  }
  return (
    <span
      ref={(node) => {
        if (!node) return;
        const win = node.ownerDocument.defaultView ?? window;
        let frame: number | undefined;
        let timer: number | undefined;
        const cancel = () => {
          if (frame !== undefined) {
            win.cancelAnimationFrame(frame);
            frame = undefined;
          }
          if (timer !== undefined) {
            win.clearTimeout(timer);
            timer = undefined;
          }
        };
        const unobserve = observeIntersection(node, (entry) => {
          if (!entry.isIntersecting) {
            cancel();
            return;
          }
          if (frame !== undefined || timer !== undefined) return;
          frame = win.requestAnimationFrame(() => {
            frame = undefined;
            timer = win.setTimeout(() => {
              timer = undefined;
              setActivated(true);
            }, DEFERRED_FAVICON_SETTLE_MS);
          });
        });
        return () => {
          cancel();
          unobserve();
        };
      }}
      className="inline-flex shrink-0"
    >
      {previewProjectIcon(input, appearance)}
    </span>
  );
}

function AutomaticProjectFavicon(input: ProjectFaviconProps) {
  const { project } = input;
  const target = {
    environmentId: project.environmentId,
    cwd: project.workspaceRoot,
    faviconPath: project.faviconPath,
  };
  const appearance = useRenderedAppearance();
  const image = useAtomValue(projectFaviconUrlAtom({ ...target, appearance }));
  const FallbackIcon = input.fallbackIcon ?? FolderIcon;
  const monogramTitle = input.monogramTitle ?? project.title;

  if (!image) {
    const [nextProject, ...laterProjects] = input.fallbackProjects ?? [];
    if (nextProject) {
      return (
        <ProjectFavicon
          project={nextProject}
          className={input.className}
          fallbackIcon={input.fallbackIcon}
          fallbackProjects={laterProjects}
          monogramTitle={monogramTitle}
        />
      );
    }
    return (
      <ProjectFaviconFallback
        className={input.className}
        icon={FallbackIcon}
        projectName={monogramTitle}
      />
    );
  }

  const cacheKey = getProjectFaviconResourceKey(
    project.environmentId,
    project.workspaceRoot,
    project.faviconPath,
  );

  return (
    <ProjectFaviconImage
      key={cacheKey}
      image={image}
      className={input.className}
      fallbackIcon={FallbackIcon}
      fallbackProjectName={monogramTitle}
      // An icon too large to cache inline loads from a signed URL that expires.
      onRemoteLoadError={() => refreshProjectFaviconUrl(target)}
    />
  );
}

function ProjectFaviconFallback({
  className,
  icon: Icon,
  emoji,
  projectName,
}: {
  readonly className?: string | undefined;
  readonly icon: ComponentType<{ className?: string }>;
  readonly emoji?: string | undefined;
  readonly projectName?: string | undefined;
}) {
  if (projectName && projectName.trim().length > 0) {
    return <AutomaticProjectMonogram projectName={projectName} className={className} />;
  }

  if (emoji) {
    return (
      <span
        aria-hidden="true"
        className={cn(
          "inline-flex size-3.5 shrink-0 items-center justify-center leading-none [container-type:size] container-unskipped",
          className,
        )}
      >
        <span className="text-[length:80cqh] leading-none">{emoji}</span>
      </span>
    );
  }

  return <Icon className={cn("size-3.5 shrink-0 text-icon-muted", className)} />;
}

function AutomaticProjectMonogram({
  projectName,
  className,
}: {
  readonly projectName: string;
  readonly className?: string | undefined;
}) {
  const identity = useProjectIdentity(projectName);
  return <ProjectMonogram text={identity.monogram} color={identity.color} className={className} />;
}

function ProjectFaviconImage({
  image,
  className,
  fallbackIcon: FallbackIcon,
  fallbackProjectName,
  onRemoteLoadError,
}: {
  readonly image: ProjectFaviconSource;
  readonly className?: string | undefined;
  readonly fallbackIcon: ComponentType<{ className?: string }>;
  readonly fallbackProjectName?: string | undefined;
  readonly onRemoteLoadError: () => void;
}) {
  const [loaded, setLoaded] = useState<ProjectFaviconSource | null>(() =>
    image.url.startsWith("data:image/") ? image : null,
  );
  // One refresh per failure: a fresh URL for a file that cannot load would fail again.
  const [refreshedAfterError, setRefreshedAfterError] = useState(false);
  const isLoading = loaded?.url !== image.url;
  // The previous image keeps its own tile until the next one replaces it.
  const displayed = isLoading ? loaded : image;
  const handleLoadError = (failedSrc: string) => {
    setLoaded((current) => (current?.url === failedSrc ? null : current));
    if (failedSrc.startsWith("data:") || refreshedAfterError) return;
    setRefreshedAfterError(true);
    onRemoteLoadError();
  };

  return (
    <>
      {displayed === null ? (
        <ProjectFaviconFallback
          className={className}
          icon={FallbackIcon}
          projectName={fallbackProjectName}
        />
      ) : null}
      {displayed ? (
        <ProjectFaviconImg
          image={displayed}
          className={className}
          onError={() => handleLoadError(displayed.url)}
        />
      ) : null}
      {isLoading ? (
        // The attribute, not just the class: preflight hides [hidden] with !important, which
        // unlayered rules such as `.chat-markdown img` cannot override.
        <img
          src={image.url}
          alt=""
          hidden
          className="hidden"
          onLoad={() => {
            setLoaded(image);
            setRefreshedAfterError(false);
          }}
          onError={() => handleLoadError(image.url)}
        />
      ) : null}
    </>
  );
}

export function ProjectIconGlyph(props: { icon: ProjectIconOverride; className: string }) {
  return renderExplicitProjectIcon(props.icon, props.className);
}

export function ThreadGroupIcon(props: { icon: ThreadGroup["icon"]; className: string }) {
  return props.icon ? (
    <ProjectIconGlyph icon={props.icon} className={props.className} />
  ) : (
    <ListTreeIcon className={props.className} />
  );
}
