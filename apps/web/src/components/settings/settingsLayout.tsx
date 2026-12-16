import { SettingsGroup } from "./SettingsGroup";
import { textDirection } from "../../textDirection";
import { AuthSettingsWriteScope } from "@supaterm/contracts";
import type { ServerSettings } from "@supaterm/contracts";
import { usePrimaryEnvironmentId, usePrimaryEnvironment } from "../../state/environments";
import { useEnvironmentScope, useEnvironmentsWithScope } from "../../state/session";
import { BuildingIcon, InfoIcon, UndoIcon } from "@supaterm/icons";
import { useLocation, useNavigate } from "@tanstack/react-router";
import {
  createContext,
  type ComponentPropsWithoutRef,
  isValidElement,
  type ReactNode,
  use,
  useContext,
} from "react";

import {
  PRIMARY_SETTINGS_UNAVAILABLE_MESSAGE,
  usePrimarySettingsAvailable,
} from "../../hooks/useSettings";
import { cn } from "../../lib/utils";
import { InlineConfirmButton } from "../InlineConfirm";
import { WorkspacePageContainer, type WorkspacePageWidth } from "../WorkspacePageContainer";
import { Button } from "../ui/button";
import { Tooltip, TooltipPopup, TooltipTrigger } from "../ui/tooltip";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";
import { SettingsSwitch } from "./SettingsSwitch";
import { ScopedSwitch } from "./ScopedSwitch";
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

declare module "@tanstack/react-router" {
  interface HistoryState {
    settingsTargetHighlight?: boolean;
  }
}

interface SettingsSearchTargetContextValue {
  readonly targetId: string | null;
  readonly highlightTarget: boolean;
  readonly onTargetHandled: () => void;
}

const noop = () => undefined;
const SettingsSearchTargetContext = createContext<SettingsSearchTargetContextValue>({
  targetId: null,
  highlightTarget: true,
  onTargetHandled: noop,
});

function SettingsSearchTargetProvider({
  targetId,
  highlightTarget = true,
  onTargetHandled = noop,
  children,
}: {
  targetId: string | null;
  highlightTarget?: boolean;
  onTargetHandled?: () => void;
  children: ReactNode;
}) {
  const value = { targetId, highlightTarget, onTargetHandled };
  return <SettingsSearchTargetContext value={value}>{children}</SettingsSearchTargetContext>;
}

let pendingTargetScroll: AbortController | undefined;

function scrollAndFocusSettingsTarget(target: HTMLElement, highlight = true): void {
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
  if (!highlight || prefersReducedMotion) return;
  void target.offsetWidth;
  target.classList.add("settings-search-target-pulse");
  target.addEventListener("blur", () => target.classList.remove("settings-search-target-pulse"), {
    once: true,
  });
}

export function useSettingsSearchTargetId(): string | null {
  return useContext(SettingsSearchTargetContext).targetId;
}

export function useSettingsSearchTarget<T extends HTMLElement>(id: string | undefined) {
  const { targetId, highlightTarget, onTargetHandled } = useContext(SettingsSearchTargetContext);
  const isSearchTarget = id !== undefined && id === targetId;
  const targetRef = (target: T | null) => {
    if (target && isSearchTarget) {
      scrollAndFocusSettingsTarget(target, highlightTarget);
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

export const SETTINGS_PICKER_TRIGGER_CLASSNAME = "min-w-0 max-w-none shrink-0";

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

/** Sections stacked under a page section's own heading title themselves one level down. */
export const SettingsHeadingLevelContext = createContext<"h2" | "h3">("h2");

function SectionHeading(props: { readonly className: string; readonly children: ReactNode }) {
  return use(SettingsHeadingLevelContext) === "h3" ? <h3 {...props} /> : <h2 {...props} />;
}

export function SettingsSection({
  title,
  hideTitle = false,
  icon,
  titleAction,
  headerAction,
  description,
  variant = "grouped",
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
  children: ReactNode;
}) {
  const targetRef = useSettingsSearchTarget<HTMLElement>(sectionProps.id);

  return (
    <section
      {...sectionProps}
      ref={targetRef}
      tabIndex={sectionProps.id ? -1 : sectionProps.tabIndex}
      className={cn(!hideTitle && "space-y-2", className)}
    >
      {hideTitle ? (
        <SectionHeading className="sr-only">{title}</SectionHeading>
      ) : (
        <div
          data-settings-scroll-target
          data-slot="settings-section-header"
          className="flex min-h-7 flex-wrap items-center justify-between gap-x-4 gap-y-1"
        >
          <div className="flex min-w-0 items-center gap-1">
            <SectionHeading className="flex min-h-7 items-center gap-2 text-base font-semibold text-foreground wrap-anywhere">
              {icon}
              <span dir={typeof title === "string" ? textDirection(title) : undefined}>
                {title}
              </span>
            </SectionHeading>
            {titleAction}
          </div>
          {headerAction ? (
            <div className="flex min-h-7 min-w-7 items-center justify-end">{headerAction}</div>
          ) : null}
          {description ? (
            <p className="w-full text-xs text-muted-foreground">{description}</p>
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
    <div className="border-border/60 bg-muted/20 py-1.5">
      <div className="flex items-start gap-2 px-3 py-2 text-xs leading-relaxed text-muted-foreground sm:px-4">
        <InfoIcon className="mt-0.5 size-3.5 shrink-0 text-warning" />
        <p>{message}</p>
      </div>
      <div className="[&_h3]:opacity-64 [&_p]:opacity-64">{children}</div>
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
  description,
  status,
  resetAction,
  onResetOverride,
  control,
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
  description?: ReactNode;
  status?: ReactNode;
  resetAction?: ReactNode;
  onResetOverride?: () => void;
  control?: ReactNode;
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
  const isStandaloneSwitch =
    isValidElement(control) && (control.type === SettingsSwitch || control.type === ScopedSwitch);
  const renderedControl =
    reason !== undefined && control ? (
      <SettingsInertControl reason={reason} className="w-full @min-[32rem]/settings-row:w-auto">
        {control}
      </SettingsInertControl>
    ) : (
      control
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
        overridingProjects={overridingProjects}
        {...(canWriteSettings
          ? {
              onClearOverrides: (entries: readonly ProjectOverrideEntry[]) =>
                clearProjectOverrides(entries, scopedKeys, settingField),
            }
          : {})}
      />
    ) : null;
  const renderedStatus = status;

  return (
    <div
      {...rowProps}
      ref={targetRef}
      tabIndex={rowProps.tabIndex ?? -1}
      data-slot="settings-row"
      className={cn(
        "@container/settings-row rounded-xl px-3 sm:px-4 aria-disabled:opacity-64 aria-disabled:[&_*]:text-muted-foreground",
        children ? "pt-3 pb-1" : "py-3",
        className,
      )}
    >
      <div className="flex flex-wrap items-center gap-x-6 gap-y-2.5 @min-[32rem]/settings-row:grid @min-[32rem]/settings-row:grid-cols-[minmax(0,1fr)_auto]">
        <div className="min-w-0 flex-1 space-y-0.5">
          <div className="flex min-h-5 items-center gap-1.5">
            <h3 className="min-w-0 text-sm font-medium text-foreground wrap-anywhere">{title}</h3>
            {renderedReset ? (
              <span className="inline-flex h-5 w-5 shrink-0 items-center justify-center">
                {renderedReset}
              </span>
            ) : null}
            {renderedInheritance ? (
              <span className="inline-flex h-5 w-5 shrink-0 items-center justify-center">
                {renderedInheritance}
              </span>
            ) : null}
          </div>
          {description ? (
            <p className="max-w-prose text-pretty text-xs leading-normal text-muted-foreground wrap-break-word">
              {description}
            </p>
          ) : null}
          {renderedStatus ? (
            <div className="pt-0.5 text-xs text-muted-foreground wrap-anywhere">
              {renderedStatus}
            </div>
          ) : null}
        </div>
        {renderedControl ? (
          <div
            className={cn(
              "flex min-w-0 shrink-0 items-center gap-2 @min-[32rem]/settings-row:justify-end @min-[32rem]/settings-row:[&_[data-slot=select-trigger]]:min-w-40",
              !isStandaloneSwitch && "w-full @min-[32rem]/settings-row:w-auto",
            )}
          >
            {renderedControl}
          </div>
        ) : null}
      </div>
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
  const canWriteSettings = context
    ? context.connectedEnvironments.length > 0 &&
      context.connectedEnvironments.every((target) => writableIds.has(target.environmentId))
    : primaryCanWrite;
  const scopedManagedReason = useManagedSettingDenial([...settingKeys, ...managedPaths]);
  const managedReason = managed ?? scopedManagedReason;
  const isProjectScope =
    context !== null && (context.scope.kind === "project" || context.scope.kind === "checkout");
  const scopedKeys = settingKeys.filter(isProjectScopedSettingKey);
  const environmentWide = isProjectScope && serverScoped && scopedKeys.length === 0;
  const deviceReadOnly = isProjectScope && devicePreference;
  const unavailable =
    serverScoped &&
    (!canWriteSettings ||
      !(context ? context.connectedEnvironments.length > 0 : primarySettingsAvailable));
  const lackingPermissionMessage = () => {
    const environments = context
      ? context.connectedEnvironments
          .filter((target) => !writableIds.has(target.environmentId))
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
  className,
  children,
}: {
  reason: string;
  className?: string;
  children: ReactNode;
}) {
  return (
    <SharedTooltipTrigger
      render={
        <span
          tabIndex={0}
          className={cn(
            "flex items-center rounded-md outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring",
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

interface SettingsPageContainerProps {
  children: ReactNode;
  className?: string;
  width?: WorkspacePageWidth;
  searchTargetFallbacks?: Readonly<Record<string, string | undefined>>;
}

const SettingsPageNestingContext = createContext(false);

/** A page that stacks several sections owns the scroll area; each section's container joins it. */
export function SettingsPageContainer(props: SettingsPageContainerProps) {
  return useContext(SettingsPageNestingContext) ? (
    <NestedSettingsPage {...props} />
  ) : (
    <RootSettingsPage {...props} />
  );
}

function NestedSettingsPage({ children, searchTargetFallbacks }: SettingsPageContainerProps) {
  const parent = useContext(SettingsSearchTargetContext);
  const fallback = parent.targetId === null ? undefined : searchTargetFallbacks?.[parent.targetId];
  if (fallback === undefined) return children;
  return (
    <SettingsSearchTargetContext value={{ ...parent, targetId: fallback }}>
      {children}
    </SettingsSearchTargetContext>
  );
}

function RootSettingsPage({
  children,
  className,
  width = "readable",
  searchTargetFallbacks,
}: SettingsPageContainerProps) {
  const navigate = useNavigate();
  const hash = useLocation({ select: (location) => location.hash });
  const highlightTarget = useLocation({
    select: (location) => location.state.settingsTargetHighlight !== false,
  });
  const targetId = hash.replace(/^#/, "") || null;
  const clearTargetHash = () => {
    void navigate({
      hash: "",
      replace: true,
      resetScroll: false,
      hashScrollIntoView: false,
      state: { settingsTargetHighlight: true },
    });
  };

  return (
    <SettingsSearchTargetProvider
      targetId={targetId === null ? null : (searchTargetFallbacks?.[targetId] ?? targetId)}
      highlightTarget={highlightTarget}
      onTargetHandled={clearTargetHash}
    >
      <div
        className="topbar-scroll-fade scrollbar-gutter-both flex-1 overflow-y-auto"
        data-settings-page-scroll
      >
        <WorkspacePageContainer width={width} className={className}>
          <SettingsScopeSentence />
          <SettingsPageNestingContext value>{children}</SettingsPageNestingContext>
        </WorkspacePageContainer>
      </div>
    </SettingsSearchTargetProvider>
  );
}

export function scrollToSettingsTarget(
  targetId: string,
  { highlight = true }: { readonly highlight?: boolean } = {},
): boolean {
  const target = document.getElementById(targetId);
  if (!target) return false;
  scrollAndFocusSettingsTarget(target, highlight);
  return true;
}
