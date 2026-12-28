import { SETTINGS_ROW_DIVIDERS, SettingsGroup } from "./SettingsGroup";
import { textDirection } from "../../textDirection";
import { AuthOrchestrationOperateScope, AuthSettingsWriteScope } from "@supaterm/contracts/auth";
import type { EnvironmentId } from "@supaterm/contracts/baseSchemas";
import type { ServerSettings } from "@supaterm/contracts/settings";
import { usePrimaryEnvironmentId, usePrimaryEnvironment } from "../../state/environments";
import { useEnvironmentScope, useEnvironmentsWithScope } from "../../state/session";
import {
  BuildingIcon,
  ChevronRightIcon,
  ExternalLinkIcon,
  InfoIcon,
  UndoIcon,
} from "@supaterm/icons";
import { useRender } from "@base-ui/react/use-render";
import { mergeProps } from "@base-ui/react/merge-props";
import { T } from "gt-react";
import { useLocation, useNavigate } from "@tanstack/react-router";
import {
  createContext,
  type ComponentPropsWithoutRef,
  type ReactNode,
  useContext,
  useId,
  useState,
} from "react";

import {
  PRIMARY_SETTINGS_UNAVAILABLE_MESSAGE,
  usePrimarySettingsAvailable,
} from "../../hooks/useSettings";
import { cn } from "../../lib/utils";
import { InlineConfirmButton } from "../InlineConfirm";
import { WorkspacePageContainer, type WorkspacePageWidth } from "../WorkspacePageContainer";
import { Button } from "../ui/button";
import { Spinner } from "../ui/spinner";
import { Tooltip, TooltipPopup, TooltipTrigger } from "../ui/tooltip";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";
import { useOptionalSettingsScope } from "./SettingsScopeContext";
import { SettingsScopeSentence } from "./SettingsScopeSentence";
import {
  isProjectScopedSettingKey,
  listProjectOverrides,
  overrideChangesField,
  type ProjectOverrideEntry,
  type ScopedSettingsTarget,
  scopedSettingsAreMixed,
  scopedSettingsSource,
  type SettingField,
} from "./scopedSettings";
import {
  useClearProjectOverrides,
  useClearScopedSettings,
  useManagedSettingDenial,
} from "./useScopedSettings";
import {
  isEnvironmentSettingCustomized,
  SettingInheritance,
  type SettingInheritanceState,
  type SettingOverridingProject,
} from "./SettingInheritance";
import { useGT, useMessages } from "gt-react";

const EMPTY_SETTING_KEYS: readonly (keyof ServerSettings)[] = [];
const EMPTY_MANAGED_PATHS: readonly string[] = [];

interface SettingsSearchTargetContextValue {
  readonly targetId: string | null;
  readonly onTargetHandled: () => void;
}

const noop = () => undefined;
const SettingsSearchTargetContext = createContext<SettingsSearchTargetContextValue>({
  targetId: null,
  onTargetHandled: noop,
});

function SettingsSearchTargetProvider({
  targetId,
  onTargetHandled = noop,
  children,
}: {
  targetId: string | null;
  onTargetHandled?: () => void;
  children: ReactNode;
}) {
  const value = { targetId, onTargetHandled };
  return <SettingsSearchTargetContext value={value}>{children}</SettingsSearchTargetContext>;
}

let pendingTargetScroll: AbortController | undefined;

function scrollAndFocusSettingsTarget(target: HTMLElement): void {
  pendingTargetScroll?.abort();
  const prefersReducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  const markedScrollTarget =
    typeof target.querySelector === "function"
      ? target.querySelector<HTMLElement>(":scope > [data-settings-scroll-target]")
      : null;
  const scrollTarget =
    markedScrollTarget ??
    (target.tagName === "SECTION" && target.firstElementChild
      ? (target.firstElementChild as HTMLElement)
      : target);

  const scroll = () =>
    scrollTarget.scrollIntoView({
      behavior: prefersReducedMotion ? "auto" : "smooth",
      block: "center",
    });
  scroll();
  const panel = target.parentElement?.closest<HTMLElement>(
    '[data-slot="collapsible-panel"][data-open]',
  );
  const heightTransition = () =>
    panel
      ?.getAnimations()
      .find(
        (animation) =>
          animation instanceof CSSTransition && animation.transitionProperty === "height",
      );
  if (panel && (panel.hasAttribute("data-starting-style") || heightTransition())) {
    const controller = new AbortController();
    pendingTargetScroll = controller;
    const { signal } = controller;
    const finishScroll = () => {
      if (signal.aborted) return;
      controller.abort();
      if (
        panel.hasAttribute("data-open") &&
        target.isConnected &&
        document.activeElement === target
      ) {
        scroll();
      }
    };
    const waitForHeight = () => {
      const transition = heightTransition();
      if (transition) {
        void transition.finished.then(finishScroll, () => controller.abort());
      } else {
        finishScroll();
      }
    };
    // Base UI clears the starting style before the height transition finishes.
    if (panel.hasAttribute("data-starting-style")) {
      const observer = new MutationObserver(() => {
        if (!panel.hasAttribute("data-starting-style")) {
          observer.disconnect();
          waitForHeight();
        }
      });
      observer.observe(panel, { attributes: true, attributeFilter: ["data-starting-style"] });
      signal.addEventListener("abort", () => observer.disconnect(), { once: true });
    } else {
      waitForHeight();
    }
    target.addEventListener("blur", () => controller.abort(), { once: true, signal });
  }
  target.focus({ preventScroll: true });
  target.classList.remove("settings-search-target-pulse");
  if (prefersReducedMotion) return;
  void target.offsetWidth;
  target.classList.add("settings-search-target-pulse");
  target.addEventListener("blur", () => target.classList.remove("settings-search-target-pulse"), {
    once: true,
  });
}

export function useSettingsSearchTargetId(): string | null {
  return useContext(SettingsSearchTargetContext).targetId;
}

export function useOpenOnSearchTarget(id: string, targetIds?: readonly string[]) {
  const target = useSettingsSearchTargetId();
  const [seenTarget, setSeenTarget] = useState<string | null>(null);
  const [open, setOpen] = useState(false);
  if (seenTarget !== target) {
    setSeenTarget(target);
    if (target !== null && (target === id || targetIds?.includes(target))) setOpen(true);
  }
  return [open, setOpen] as const;
}

export function useSettingsSearchTarget<T extends HTMLElement>(id: string | undefined) {
  const { targetId, onTargetHandled } = useContext(SettingsSearchTargetContext);
  const isSearchTarget = id !== undefined && id === targetId;
  const targetRef = (target: T | null) => {
    if (target && isSearchTarget) {
      scrollAndFocusSettingsTarget(target);
      onTargetHandled();
    }
  };

  return targetRef;
}

export function SettingsSearchTarget({
  children,
  ...targetProps
}: ComponentPropsWithoutRef<"div">) {
  const targetRef = useSettingsSearchTarget<HTMLDivElement>(targetProps.id);
  return (
    <div {...targetProps} ref={targetRef} tabIndex={targetProps.id ? -1 : targetProps.tabIndex}>
      {children}
    </div>
  );
}

export function PolicyTooltip({ children }: { readonly children: string }) {
  const gt = useGT();
  return (
    <Tooltip>
      <TooltipTrigger
        delay={200}
        render={
          <Button
            size="icon-micro"
            variant="ghost-muted"
            aria-label={gt`Background policy details`}
          >
            <InfoIcon className="size-3.5" />
          </Button>
        }
      />
      <TooltipPopup side="top">{children}</TooltipPopup>
    </Tooltip>
  );
}

export const SETTINGS_HEADING_CLASS = "text-sm font-medium text-muted-foreground";

export const SETTINGS_PANE_HEADER_CLASS = "px-3 pt-5 sm:px-4";
export const SETTINGS_PANE_HEADING_CLASS = "text-xs font-medium text-muted-foreground";

const SETTINGS_SECTION_HEADING = {
  section: { header: "min-h-7", title: cn("min-h-7", SETTINGS_HEADING_CLASS) },
  paneTitle: {
    header: "min-h-7 px-3 sm:px-4",
    title: "min-h-7 text-base font-semibold text-foreground",
  },
  pane: { header: SETTINGS_PANE_HEADER_CLASS, title: SETTINGS_PANE_HEADING_CLASS },
};

export function SettingsSection({
  title,
  hideTitle = false,
  icon,
  titleAction,
  headerAction,
  description,
  variant = "grouped",
  heading = "section",
  children,
  className,
  ...sectionProps
}: Omit<ComponentPropsWithoutRef<"section">, "title"> & {
  title: ReactNode;
  hideTitle?: boolean;
  icon?: ReactNode;

  titleAction?: ReactNode;
  headerAction?: ReactNode;
  description?: ReactNode;
  variant?: "grouped" | "plain";
  heading?: keyof typeof SETTINGS_SECTION_HEADING;
  children: ReactNode;
}) {
  const targetRef = useSettingsSearchTarget<HTMLElement>(sectionProps.id);

  return (
    <section
      {...sectionProps}
      ref={targetRef}
      tabIndex={sectionProps.id ? -1 : sectionProps.tabIndex}
      className={cn(!hideTitle && heading === "section" && "space-y-2", className)}
    >
      {hideTitle ? (
        <h2 className="sr-only">{title}</h2>
      ) : (
        <div
          data-settings-scroll-target
          data-slot="settings-section-header"
          className={cn(
            "flex flex-wrap items-center justify-between gap-x-4 gap-y-1",
            SETTINGS_SECTION_HEADING[heading].header,
          )}
        >
          <div className="flex min-w-0 items-center gap-1">
            <h2
              className={cn(
                "flex items-center gap-2 wrap-anywhere",
                SETTINGS_SECTION_HEADING[heading].title,
              )}
            >
              {icon}
              <span dir={typeof title === "string" ? textDirection(title) : undefined}>
                {title}
              </span>
            </h2>
            {titleAction}
          </div>
          {headerAction ? (
            <div className="flex min-h-7 min-w-7 items-center justify-end">{headerAction}</div>
          ) : null}
          {description ? (
            <p className="w-full text-xs text-muted-foreground empty:hidden">{description}</p>
          ) : null}
        </div>
      )}
      <SettingsGroup data-settings-scroll-target={hideTitle ? "" : undefined} variant={variant}>
        {children}
      </SettingsGroup>
    </section>
  );
}

export function SettingsUnavailableGroup({
  children,
  message,
}: {
  children: ReactNode;
  message?: ReactNode;
}) {
  if (message === undefined) return children;

  return (
    <div className="border-border/60 bg-muted/20">
      <div className="flex items-start gap-2 px-3 py-2.5 text-sm leading-normal text-muted-foreground sm:px-4 sm:text-xs">
        <InfoIcon className="mt-0.5 size-3.5 shrink-0 text-warning" />
        <p>{message}</p>
      </div>
      <div
        className={cn(
          SETTINGS_ROW_DIVIDERS,
          "*:border-t *:border-border/50 dark:*:border-white/8 [&_h3]:opacity-64 [&_p]:opacity-64 [&>[data-slot=settings-row]]:rounded-none",
        )}
      >
        {children}
      </div>
    </div>
  );
}

const SETTINGS_ROW_TITLE_CLASS =
  "min-w-0 text-base font-medium text-balance text-foreground wrap-anywhere sm:text-sm";
const SETTINGS_ROW_DESCRIPTION_CLASS =
  "min-w-0 max-w-prose text-pretty text-sm leading-normal text-muted-foreground wrap-break-word sm:text-xs";

export function SettingsLinkRow({
  title,
  description,
  trailing = "chevron",
  className,
  render,
  ...props
}: Omit<useRender.ComponentProps<"a">, "title" | "children" | "ref"> & {
  title: ReactNode;
  description?: ReactNode;
  trailing?: "chevron" | "external";
}) {
  const targetRef = useSettingsSearchTarget<HTMLElement>(props.id);
  const TrailingIcon = trailing === "external" ? ExternalLinkIcon : ChevronRightIcon;
  const slotProps = {
    "data-slot": "settings-link-row",
    className: cn(
      "flex w-full cursor-pointer items-center justify-between gap-3 px-3 py-3 text-start outline-none first:rounded-t-xl last:rounded-b-xl hover:bg-accent/50 focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring sm:px-4",
      className,
    ),
    children: (
      <>
        <span className="flex min-h-8 min-w-0 flex-col justify-center gap-0.5 sm:min-h-7">
          <span className={SETTINGS_ROW_TITLE_CLASS}>{title}</span>
          {description ? (
            <span className={cn(SETTINGS_ROW_DESCRIPTION_CLASS, "font-normal")}>{description}</span>
          ) : null}
        </span>
        <TrailingIcon
          aria-hidden
          className={cn(
            "size-4 shrink-0 text-muted-foreground",
            trailing === "chevron" && "rtl:rotate-180",
          )}
        />
      </>
    ),
  };
  return useRender({
    defaultTagName: "a",
    ref: targetRef,
    render,
    props: mergeProps<"a">(slotProps, props),
  });
}

const SETTINGS_NOTE_TEXT_CLASS =
  "text-pretty text-sm leading-normal text-muted-foreground sm:text-xs";

export function SettingsGroupNote({ className, ...props }: ComponentPropsWithoutRef<"p">) {
  return (
    <p
      data-slot="settings-group-note"
      {...props}
      className={cn("px-3 py-2.5 sm:px-4", SETTINGS_NOTE_TEXT_CLASS, className)}
    />
  );
}

export function SettingsEmptyRow({
  title,
  description,
  action,
  className,
  ...props
}: Omit<ComponentPropsWithoutRef<"div">, "title" | "children"> & {
  title: ReactNode;
  description: ReactNode;
  action?: ReactNode;
}) {
  return (
    <div
      data-slot="settings-empty-row"
      {...props}
      className={cn("flex flex-wrap items-center gap-x-6 gap-y-2 px-3 py-3 sm:px-4", className)}
    >
      <div className="min-w-0 flex-[1_1_12rem] space-y-0.5">
        <p className={SETTINGS_ROW_TITLE_CLASS}>{title}</p>
        <p className={SETTINGS_ROW_DESCRIPTION_CLASS}>{description}</p>
      </div>
      {action ? <div className="ms-auto flex shrink-0 items-center gap-2">{action}</div> : null}
    </div>
  );
}

function projectOverrides(
  context: ReturnType<typeof useOptionalSettingsScope>,
  scopedKeys: ReadonlyArray<keyof ServerSettings>,
  field: SettingField | undefined,
): SettingOverridingProject[] {
  if (context === null || scopedKeys.length === 0) return [];
  return listProjectOverrides(context.connectedEnvironments, scopedKeys, field).flatMap((entry) => {
    const group = context.groups.find((candidate) =>
      candidate.memberProjects.some(
        (member) => member.environmentId === entry.environmentId && member.id === entry.projectId,
      ),
    );
    if (!group) return [];
    return [
      {
        ...entry,
        label: group.displayName,
        open: () =>
          context.selectScope({
            project: group.projectKey,
            ...(context.search.machine ? { machine: context.search.machine } : {}),
          }),
      },
    ];
  });
}

/**
 * `serverScoped` rows go inert without a primary environment, since an edit would never save.
 * Add a description only when title and control cannot explain the setting, in one short line.
 */
export function SettingsRow({
  title,
  titleAs = "heading",
  description,
  status,
  resetAction,
  onResetOverride,
  control,
  field,
  serverScoped = false,
  devicePreference = false,
  settingKeys = EMPTY_SETTING_KEYS,
  managedPaths = EMPTY_MANAGED_PATHS,
  settingField,
  mixed: mixedOverride,
  managed,
  children,
  className,
  ...rowProps
}: Omit<ComponentPropsWithoutRef<"div">, "title"> & {
  title: ReactNode;
  titleAs?: "heading" | "note";
  description?: ReactNode;
  status?: ReactNode;
  resetAction?: ReactNode;
  onResetOverride?: () => void;
  control?: ReactNode;
  /** A control that spans the row under the title, locked together with `control`. */
  field?: ReactNode;
  serverScoped?: boolean;
  /** Saved on this device, so a project cannot override it and the row is read-only there. */
  devicePreference?: boolean;
  settingKeys?: readonly (keyof ServerSettings)[];
  /** Dot paths inside a setting, such as `storageCleanup.logsAfterDays`, an administrator can lock. */
  managedPaths?: readonly string[];
  /** The fields of an object setting this row edits, shown in the value source popover. */
  settingField?: SettingField;
  mixed?: boolean;
  /** Why an administrator's policy turns this row's control off, from the contract's denial helpers. */
  managed?: string | undefined;
  children?: ReactNode;
}) {
  const gt = useGT();
  const targetRef = useSettingsSearchTarget<HTMLDivElement>(rowProps.id);
  const titleId = useId();
  const {
    reason,
    managedReason,
    unavailable,
    context,
    canWriteSettings,
    isProjectScope,
    scopedKeys,
  } = useSettingsControlLock({
    serverScoped,
    devicePreference,
    settingKeys,
    managedPaths,
    managed,
  });
  const clearOverrides = useClearScopedSettings();
  const clearProjectOverrides = useClearProjectOverrides();
  const mixed =
    mixedOverride ?? (context !== null && scopedSettingsAreMixed(context.targets, settingKeys));
  const environmentSettingsById = new Map(
    (context?.connectedEnvironments ?? []).flatMap((environment) =>
      environment.serverConfig
        ? [[environment.environmentId, environment.serverConfig.settings] as const]
        : [],
    ),
  );
  // A project override that leaves this row's fields alone is inherited for this row.
  const source =
    context && isProjectScope
      ? scopedSettingsSource(
          context.targets.map((target) => ({
            sources: Object.fromEntries(
              scopedKeys.map((key) => [
                key,
                target.sources[key] === "project" &&
                !overrideChangesField(
                  target.settings[key],
                  environmentSettingsById.get(target.environmentId)?.[key],
                  settingField,
                )
                  ? "environment"
                  : target.sources[key],
              ]),
            ) as ScopedSettingsTarget["sources"],
          })),
          scopedKeys,
        )
      : null;
  const inheritedFrom =
    source === "environment" && context?.scope.environmentIds.length === 1
      ? (context.environments.find(
          (environment) => environment.environmentId === context.scope.environmentIds[0],
        )?.label ?? null)
      : null;
  const overridingProjects = isProjectScope
    ? []
    : projectOverrides(context, scopedKeys, settingField);
  const renderedReset =
    managedReason !== undefined ? (
      <BuildingIcon aria-hidden="true" className="size-3.5 text-muted-foreground" />
    ) : reason !== undefined ? null : isProjectScope && scopedKeys.length > 0 ? (
      source === "project" || source === "mixed" ? (
        <SettingResetButton
          label={
            typeof title === "string"
              ? title
              : gt({ context: "setting name in a reset button label" })`override`
          }
          tooltip={gt`Reset to inherited value`}
          onClick={() =>
            onResetOverride ? onResetOverride() : clearOverrides(scopedKeys, settingField)
          }
        />
      ) : null
    ) : (
      resetAction
    );
  const renderedControl =
    reason !== undefined && control ? (
      <SettingsInertControl reason={reason} labelledBy={titleId} className="max-w-full">
        {control}
      </SettingsInertControl>
    ) : (
      control
    );
  const renderedField =
    reason !== undefined && field ? (
      <SettingsInertControl
        reason={reason}
        labelledBy={titleId}
        className="w-full min-w-0 *:min-w-0 *:flex-1"
      >
        {field}
      </SettingsInertControl>
    ) : (
      field
    );
  const customized =
    context !== null &&
    settingKeys.some((key) =>
      context.targets.some((candidate) => {
        const environmentSettings = environmentSettingsById.get(candidate.environmentId);
        return (
          environmentSettings !== undefined &&
          isEnvironmentSettingCustomized(environmentSettings, key, settingField)
        );
      }),
    );
  const inheritance: { state: SettingInheritanceState; summary: string } = mixed
    ? { state: "mixed", summary: gt`Mixed across selected environments` }
    : source === "project"
      ? { state: "overridden", summary: gt`Overridden for this project` }
      : source === "supaterm.json"
        ? { state: "inherited", summary: gt`Inherited from the repository's supaterm.json` }
        : source === "environment" && scopedKeys.length > 0
          ? {
              state: "inherited",
              summary:
                inheritedFrom === null
                  ? gt`Inherited from environment`
                  : gt`Inherited from ${{ environment: inheritedFrom }}`,
            }
          : customized
            ? { state: "environment", summary: gt`Set on the environment` }
            : { state: "default", summary: gt`Built-in default` };
  const renderedInheritance =
    context && serverScoped && settingKeys.length > 0 ? (
      <SettingInheritance
        state={inheritance.state}
        summary={inheritance.summary}
        targets={context.targets}
        environments={context.connectedEnvironments}
        keys={settingKeys}
        field={settingField}
        // Actions save together with their shortcuts, on their own page.
        canApplyToAll={reason === undefined && !settingKeys.includes("defaultProjectScripts")}
        overridingProjects={overridingProjects}
        {...(canWriteSettings
          ? {
              onClearOverrides: (entries: readonly ProjectOverrideEntry[]) =>
                clearProjectOverrides(entries, scopedKeys, settingField),
            }
          : {})}
      />
    ) : null;

  return (
    <div
      {...rowProps}
      ref={targetRef}
      tabIndex={rowProps.tabIndex ?? -1}
      data-slot="settings-row"
      className={cn(
        "group/settings-row @container/settings-row rounded-xl px-3 sm:px-4 aria-disabled:opacity-64 aria-disabled:[&_*]:text-muted-foreground",
        children || field ? "pt-3 pb-1" : titleAs === "note" ? "py-1.5" : "py-3",
        className,
      )}
    >
      <div className="flex min-h-8 flex-wrap items-center gap-x-3 gap-y-2 sm:min-h-7 @min-[32rem]/settings-row:grid @min-[32rem]/settings-row:grid-cols-[minmax(0,1fr)_auto] @min-[32rem]/settings-row:gap-x-6">
        <div
          className={cn(
            "min-w-0 space-y-0.5",
            description || status ? "flex-[1_1_10rem]" : "flex-[1_1_8rem]",
          )}
        >
          <div className="flex min-h-5 min-w-0 items-center gap-1.5">
            {titleAs === "note" ? (
              <p id={titleId} className={cn("min-w-0", SETTINGS_NOTE_TEXT_CLASS)}>
                {title}
              </p>
            ) : (
              <h3 id={titleId} className={SETTINGS_ROW_TITLE_CLASS}>
                {title}
              </h3>
            )}
            {renderedReset ? (
              <span className="flex size-5 shrink-0 items-center justify-center">
                {renderedReset}
              </span>
            ) : null}
            {renderedInheritance ? (
              <span
                className={cn(
                  "flex size-5 shrink-0 items-center justify-center",
                  inheritance.state === "default" &&
                    overridingProjects.length === 0 &&
                    "opacity-0 transition-opacity duration-150 group-hover/settings-row:opacity-100 group-focus-within/settings-row:opacity-100 has-data-popup-open:opacity-100 pointer-coarse:opacity-100 motion-reduce:transition-none",
                )}
              >
                {renderedInheritance}
              </span>
            ) : null}
          </div>
          {description ? <p className={SETTINGS_ROW_DESCRIPTION_CLASS}>{description}</p> : null}
          {status ? (
            <div className="pt-0.5 text-sm text-muted-foreground wrap-anywhere empty:hidden sm:text-xs">
              {status}
            </div>
          ) : null}
        </div>
        {renderedControl ? (
          <div className="ms-auto flex min-w-0 max-w-full items-center justify-end gap-2 @max-[32rem]/settings-row:has-[input:not([type=hidden],[type=checkbox],[type=radio])]:basis-full @min-[32rem]/settings-row:[&_[data-slot=select-trigger]:not([data-settings-value])]:min-w-40">
            {renderedControl}
          </div>
        ) : null}
      </div>
      {renderedField ? <div className="py-2">{renderedField}</div> : null}
      {unavailable && children ? (
        <div inert className="opacity-50">
          {children}
        </div>
      ) : (
        children
      )}
    </div>
  );
}

export function useSettingsControlLock({
  serverScoped = false,
  devicePreference = false,
  settingKeys = EMPTY_SETTING_KEYS,
  managedPaths = EMPTY_MANAGED_PATHS,
  managed,
}: {
  serverScoped?: boolean | undefined;
  devicePreference?: boolean | undefined;
  settingKeys?: readonly (keyof ServerSettings)[] | undefined;
  managedPaths?: readonly string[] | undefined;
  managed?: string | undefined;
}) {
  const gt = useGT();
  const messages = useMessages();
  const primarySettingsAvailable = usePrimarySettingsAvailable();
  const context = useOptionalSettingsScope();
  const primaryEnvironmentId = usePrimaryEnvironmentId();
  const primaryEnvironment = usePrimaryEnvironment();
  const primaryCanWrite = useEnvironmentScope(primaryEnvironmentId, AuthSettingsWriteScope);
  const writableIds = useEnvironmentsWithScope(
    context?.connectedEnvironments ?? [],
    AuthSettingsWriteScope,
  );
  // The host runs project actions, so changing or resetting them takes more than other settings.
  const operableIds = useEnvironmentsWithScope(
    settingKeys.includes("defaultProjectScripts") ? (context?.connectedEnvironments ?? []) : [],
    AuthOrchestrationOperateScope,
  );
  const canWriteTo = ({ environmentId }: { readonly environmentId: EnvironmentId }) =>
    writableIds.has(environmentId) &&
    (!settingKeys.includes("defaultProjectScripts") || operableIds.has(environmentId));
  const canWriteSettings = context
    ? context.connectedEnvironments.length > 0 && context.connectedEnvironments.every(canWriteTo)
    : primaryCanWrite;
  const scopedManagedReason = useManagedSettingDenial([...settingKeys, ...managedPaths]);
  const managedReason = managed ?? scopedManagedReason;
  const isProjectScope =
    context !== null && (context.scope.kind === "project" || context.scope.kind === "checkout");
  const scopedKeys = settingKeys.filter(isProjectScopedSettingKey);
  const environmentWide = isProjectScope && serverScoped && scopedKeys.length === 0;
  const deviceReadOnly = isProjectScope && devicePreference && !context.deviceOnly;
  const unavailable =
    serverScoped &&
    (!canWriteSettings ||
      !(context ? context.connectedEnvironments.length > 0 : primarySettingsAvailable));
  const lackingPermissionMessage = () => {
    const environments = context
      ? context.connectedEnvironments
          .filter((target) => !canWriteTo(target))
          .map((target) => target.label)
          .join(", ")
      : primaryEnvironment?.label;
    return environments
      ? gt`This connection lacks permission to change settings on ${{ environments }}.`
      : context
        ? gt`This connection lacks permission to change settings on the selected environment.`
        : gt`This connection lacks permission to change settings on the primary environment.`;
  };
  const unavailableReason = () => {
    if (!canWriteSettings) return lackingPermissionMessage();
    return context
      ? gt`Reconnect the selected environment to change this setting.`
      : messages(PRIMARY_SETTINGS_UNAVAILABLE_MESSAGE);
  };
  const lockedReason = () => {
    if (managedReason !== undefined) return managedReason;
    if (unavailable) return unavailableReason();
    if (environmentWide) return gt`Environment-wide setting. Select an environment to change it.`;
    if (deviceReadOnly) return gt`Saved on this device. Select All projects to change it.`;
    return undefined;
  };
  return {
    reason: lockedReason(),
    managedReason,
    unavailable,
    context,
    canWriteSettings,
    isProjectScope,
    scopedKeys,
  };
}

export function SettingsInertControl({
  reason,
  labelledBy,
  className,
  children,
}: {
  reason: string | undefined;
  labelledBy?: string;
  className?: string;
  children: ReactNode;
}) {
  if (reason === undefined) return children;
  return (
    <SharedTooltipTrigger
      render={
        <span
          tabIndex={0}
          role="group"
          aria-disabled="true"
          aria-labelledby={labelledBy}
          aria-description={reason}
          className={cn(
            "flex cursor-not-allowed items-center rounded-md outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring",
            className,
          )}
        />
      }
      label={reason}
    >
      <div inert className={cn("flex items-center gap-2 opacity-50", className)}>
        {children}
      </div>
    </SharedTooltipTrigger>
  );
}

export function SettingResetButton({
  label,
  tooltip,
  confirmTooltip,
  disabled = false,
  onClick,
}: {
  label: string;
  tooltip?: string;
  confirmTooltip?: string;
  disabled?: boolean;
  onClick: () => void;
}) {
  const gt = useGT();
  if (confirmTooltip !== undefined) {
    return (
      <InlineConfirmButton
        size="icon-micro"
        variant="ghost-muted"
        disabled={disabled}
        icon={<UndoIcon className="size-3" />}
        label={gt`Reset ${{ title: label }} to default`}
        confirmLabel={gt`Confirm reset ${{ title: label }}`}
        tooltip={tooltip ?? gt`Reset to default`}
        confirmTooltip={confirmTooltip}
        onConfirm={onClick}
      />
    );
  }
  return (
    <Tooltip>
      <TooltipTrigger
        render={
          <Button
            size="icon-micro"
            variant="ghost-muted"
            aria-label={gt`Reset ${{ title: label }} to default`}
            disabled={disabled}
            onClick={(event) => {
              event.stopPropagation();
              // A reset usually unmounts this button. Keep focus beside the setting, or focus
              // recovery sends it to the area's default control and scrolls that into view.
              event.currentTarget.parentElement
                ?.closest<HTMLElement>("[tabindex]")
                ?.focus({ preventScroll: true });
              onClick();
            }}
          >
            <UndoIcon className="size-3" />
          </Button>
        }
      />
      <TooltipPopup side="top">{tooltip ?? gt`Reset to default`}</TooltipPopup>
    </Tooltip>
  );
}

/** Shown while the selected environment is connecting or its server config is still arriving. */
export function SettingsLoadingNotice() {
  return (
    <p role="status" className="inline-flex items-center gap-2 text-sm text-muted-foreground">
      <Spinner size="sm" tone="muted" aria-hidden />
      <T>Loading…</T>
    </p>
  );
}

export function SettingsPageContainer({
  children,
  className,
  width = "narrow",
  searchTargetFallbacks,
}: {
  children: ReactNode;
  className?: string;
  width?: WorkspacePageWidth;
  searchTargetFallbacks?: Readonly<Record<string, string | undefined>>;
}) {
  const navigate = useNavigate();
  const hash = useLocation({ select: (location) => location.hash });
  const targetId = hash.replace(/^#/, "") || null;
  const clearTargetHash = () => {
    void navigate({
      hash: "",
      replace: true,
      resetScroll: false,
      hashScrollIntoView: false,
      state: true,
    });
  };

  return (
    <SettingsSearchTargetProvider
      targetId={targetId === null ? null : (searchTargetFallbacks?.[targetId] ?? targetId)}
      onTargetHandled={clearTargetHash}
    >
      <div
        className="topbar-scroll-fade scrollbar-gutter-both flex-1 overflow-y-auto"
        data-settings-page-scroll
      >
        <WorkspacePageContainer
          width={width}
          className={cn("gap-6 pt-5 sm:gap-7 sm:pt-6", className)}
        >
          <SettingsScopeSentence />
          {children}
        </WorkspacePageContainer>
      </div>
    </SettingsSearchTargetProvider>
  );
}

export function scrollToSettingsTarget(targetId: string): boolean {
  const target = document.getElementById(targetId);
  if (!target) return false;
  scrollAndFocusSettingsTarget(target);
  return true;
}
