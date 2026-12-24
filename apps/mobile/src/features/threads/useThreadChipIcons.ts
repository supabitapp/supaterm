import { useAtomValue } from "@effect/atom-react";
import { scopeProjectRef, scopeThreadRef } from "@supaterm/client-runtime/environment";
import type { EnvironmentId } from "@supaterm/contracts/baseSchemas";
import type { ComposerContextRecord } from "@supaterm/contracts/composerContext";
import type { ScopedThreadRef } from "@supaterm/contracts/environment";
import type { MobileThemeAppearance } from "../../lib/mobileTheme";
import { projectMonogramColorAtom } from "../../state/projectIdentity";
import { projectColorKey } from "@supaterm/shared/projectIdentity";
import { parseThreadLinkHref } from "@supaterm/shared/threadLinks";
import * as Equal from "effect/Equal";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Atom from "effect/reactivity/Atom";

import { useAppearancePreferences } from "../settings/appearance/AppearancePreferencesProvider";
import { threadChipTargets, type ThreadChipTarget } from "../../lib/enrichedLinkPresentation";
import { resolveProjectChipIcon } from "../../lib/projectIcon";
import { readProjectChipImage } from "../../native/ProjectChipIconImages";
import { projectFaviconUrlAtom } from "../../state/assets";
import { resolveThreadLink } from "../../state/entities";
import { orchestrationEnvironment } from "../../state/orchestration";
import { environmentProjects } from "../../state/projects";
import { serverEnvironment } from "../../state/server";
import { environmentThreadShells } from "../../state/threads";
import { projectIconFallbacksAtom } from "./projectIconFallbacks";

interface ThemedThread {
  readonly scheme: MobileThemeAppearance;
  readonly ref: ScopedThreadRef;
}

const threadProjectChipIconAtom = Atom.family(({ scheme, ref }: ThemedThread) =>
  Atom.make((get) => {
    const metadata =
      get(environmentThreadShells.threadWorkspaceAtom(ref)) ??
      AsyncResult.getOrElse(
        get(
          orchestrationEnvironment.threadLinkMetadata({
            environmentId: ref.environmentId,
            input: { threadIds: [ref.threadId] },
          }),
        ),
        () => null,
      )?.[ref.threadId];
    const project = metadata?.projectId
      ? get(
          environmentProjects.projectAtom({
            environmentId: ref.environmentId,
            projectId: metadata.projectId,
          }),
        )
      : null;
    if (!project) return null;
    const fallbacks = get(
      projectIconFallbacksAtom(scopeProjectRef(project.environmentId, project.id)),
    );
    return resolveProjectChipIcon(
      project,
      get(serverEnvironment.configValueAtom(ref.environmentId))?.scratchWorkspaceRoot,
      (source) =>
        get(
          projectFaviconUrlAtom({
            environmentId: source.environmentId,
            cwd: source.workspaceRoot,
            faviconPath: source.faviconPath,
            appearance: scheme,
          }),
        ),
      (title) => get(projectMonogramColorAtom(projectColorKey(title))),
      fallbacks,
    );
  }).pipe(Atom.withEquality(Equal.equals), Atom.withLabel("mobile-thread-project-chip-icon")),
);

const EMPTY_THREAD_CHIP_ICONS: ReadonlyMap<string, string> = new Map();
const EMPTY_THREAD_CHIP_ICONS_ATOM = Atom.make(EMPTY_THREAD_CHIP_ICONS).pipe(
  Atom.withLabel("mobile-thread-chip-icons:empty"),
);

const threadChipIconAtom = Atom.family(
  (chip: { readonly scheme: MobileThemeAppearance; readonly target: ThreadChipTarget }) =>
    Atom.make((get) => {
      const { target } = chip;
      const link = target.link ? parseThreadLinkHref(target.href) : null;
      const ref =
        (link ? resolveThreadLink(get, link, target.environmentId) : null) ??
        scopeThreadRef(target.environmentId, target.threadId);
      const icon = get(threadProjectChipIconAtom({ scheme: chip.scheme, ref }));
      return icon && readProjectChipImage(get, icon, chip.scheme);
    }).pipe(Atom.withLabel("mobile-thread-chip-icon")),
);

const threadChipIconsAtom = Atom.family(
  ({
    scheme,
    targets,
  }: {
    readonly scheme: MobileThemeAppearance;
    readonly targets: ReadonlyArray<ThreadChipTarget>;
  }) => {
    // Every link's answer reruns the read below, so it only collects what each link resolved.
    const chips = targets.map(
      (target) => [target.href, threadChipIconAtom({ scheme, target })] as const,
    );
    return Atom.make((get) => {
      const icons = new Map<string, string>();
      for (const [href, icon] of chips) {
        const uri = get(icon);
        if (uri) icons.set(href, uri);
      }
      return icons;
    }).pipe(Atom.withEquality(Equal.equals), Atom.withLabel("mobile-thread-chip-icons"));
  },
);

export function useThreadChipIcons(
  environmentId: EnvironmentId,
  markdown: string,
  records?: ReadonlyArray<ComposerContextRecord>,
): ReadonlyMap<string, string> {
  const { themeAppearance } = useAppearancePreferences();
  const targets = threadChipTargets(environmentId, markdown, records);
  return useAtomValue(
    targets.length === 0
      ? EMPTY_THREAD_CHIP_ICONS_ATOM
      : threadChipIconsAtom({ scheme: themeAppearance, targets }),
  );
}
