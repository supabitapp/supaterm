import { useAtomValue } from "@effect/atom-react";
import { appLinkIcon } from "@supaterm/client-runtime/app-links";
import { useMemo } from "react";
import { Image } from "react-native";
import type { LinkPillContent, MarkdownStyle } from "react-native-enriched-markdown";
import { changeRequestReferenceLabel } from "@supaterm/client-runtime/change-request-links";
import type { ComposerContextRecord } from "@supaterm/contracts/composerContext";
import type { MessageResolver } from "../i18n/messages";
import {
  contextChipAccent,
  contextChipPresentation,
  inlineLinkIcon,
} from "../lib/composerChipPresentation";
import { CONTEXT_CHIP_ICON_SOURCES } from "../lib/contextChipIcons.generated";
import { useAppearancePreferences } from "../features/settings/appearance/AppearancePreferencesProvider";
import { contextChipIconSource } from "../lib/contextChipIconSource";
import { markdownFileIconSource } from "../lib/markdownFileIcons";
import { markdownLinkIcon } from "../lib/markdownLinkIcons";
import { assetEnvironment } from "../state/assets";
import { useInlineLinkStates } from "../state/inline-link-states";
import { useUniwindTheme } from "../lib/useUniwindTheme";
import { resolveMarkdownFileIcon, resolveMarkdownLinkPresentation } from "../lib/markdownLinks";
import type {
  MarkdownLinkCustomization,
  SelectableMarkdownTextProps,
} from "./SelectableMarkdownText.types";
import {
  enrichedContextLinkPresentation,
  enrichedLinkVariantPattern,
  enrichedSkillReference,
  enrichedThreadLinkPresentation,
} from "../lib/enrichedLinkPresentation";
import { formatProviderSkillDisplayName } from "@supaterm/shared/inlineSkills";

function chipCustomization(
  chip: ReturnType<typeof enrichedContextLinkPresentation>,
): MarkdownLinkCustomization | undefined {
  if (!chip) return undefined;
  return {
    label: chip.label,
    pullRequestUrl: chip.pullRequestUrl,
    icon: contextChipIconSource(chip.icon),
    chip: { accent: chip.accent, tintsIcon: chip.icon.kind === "chip" },
  };
}

export function enrichedContextLinkCustomization(
  href: string,
  records?: ReadonlyArray<ComposerContextRecord>,
  resolve?: MessageResolver,
  locale?: string,
) {
  return chipCustomization(enrichedContextLinkPresentation(href, records, resolve, locale));
}

export function enrichedThreadLinkCustomization(href: string) {
  return chipCustomization(enrichedThreadLinkPresentation(href));
}

export function withChipIcon(
  customization: MarkdownLinkCustomization | undefined,
  iconUri: string | undefined,
): MarkdownLinkCustomization | undefined {
  return iconUri && customization?.chip
    ? {
        ...customization,
        icon: { uri: iconUri },
        chip: { ...customization.chip, tintsIcon: false },
      }
    : customization;
}

function presentation(
  url: string,
  bare: boolean,
  appIcon: string | undefined,
  props: Pick<
    SelectableMarkdownTextProps,
    "linkCustomization" | "repositoryIdentity" | "skills" | "textStyle" | "localFileLinks"
  >,
): MarkdownLinkCustomization | undefined {
  const custom = props.linkCustomization?.(url);
  if (custom) return custom;
  const context = enrichedContextLinkCustomization(url);
  if (context) return context;
  const skill = enrichedSkillReference(url, props.skills);
  if (skill)
    return {
      label: formatProviderSkillDisplayName(skill),
      icon: CONTEXT_CHIP_ICON_SOURCES.skill,
      chip: { accent: contextChipPresentation("skill").accent, tintsIcon: true },
    };
  const link = resolveMarkdownLinkPresentation(url);
  if (link.kind === "file" && props.localFileLinks !== false) {
    if (appLinkIcon(link.path)) {
      return {
        color: props.textStyle.fileTextColor,
        icon: appIcon ? { uri: appIcon } : CONTEXT_CHIP_ICON_SOURCES["app-window"],
        ...(appIcon ? {} : { iconTintColor: props.textStyle.fileTextColor }),
      };
    }
    return {
      label: link.label,
      icon: markdownFileIconSource(link.icon),
      chip: { accent: contextChipPresentation("mention").accent, tintsIcon: false },
    };
  }
  if (link.kind !== "external") return undefined;
  const icon = markdownLinkIcon(link.host);
  const label = bare ? changeRequestReferenceLabel(url, props.repositoryIdentity) : null;
  if (!icon && !label) return undefined;
  return {
    color: props.textStyle.linkColor,
    ...(label ? { label } : {}),
    ...(icon ? { icon: icon.source } : {}),
    ...(icon?.tints ? { iconTintColor: props.textStyle.linkColor } : {}),
  };
}

export function useEnrichedLinkVariants(
  urls: ReadonlyArray<string>,
  bareUrls: ReadonlyArray<string>,
  props: SelectableMarkdownTextProps,
  fileHrefs: ReadonlySet<string>,
) {
  const {
    linkCustomization,
    repositoryIdentity,
    skills,
    textStyle,
    fileEmbedLabel,
    localFileLinks = true,
  } = props;
  const appIcons = useAtomValue(
    assetEnvironment.appLinkIcons(localFileLinks ? props.appLinkContext : undefined, urls),
  );
  const theme = useUniwindTheme();
  const { fontFamilies } = useAppearancePreferences();
  const baseLinks = useMemo(() => {
    const byUrl = new Map<string, MarkdownLinkCustomization>();
    for (const url of urls) {
      if (byUrl.has(url)) continue;
      const label = fileHrefs.has(url) ? fileEmbedLabel?.(url, false) : null;
      const link = label ? resolveMarkdownLinkPresentation(url) : null;
      const value = label
        ? {
            label,
            color: textStyle.fileTextColor,
            icon: markdownFileIconSource(
              link?.kind === "file" ? link.icon : resolveMarkdownFileIcon(label),
            ),
          }
        : presentation(url, bareUrls.includes(url), appIcons.get(url), {
            linkCustomization,
            repositoryIdentity,
            skills,
            textStyle,
            localFileLinks,
          });
      if (value) byUrl.set(url, value);
    }
    return byUrl;
  }, [
    urls,
    bareUrls,
    appIcons,
    linkCustomization,
    repositoryIdentity,
    skills,
    textStyle,
    fileHrefs,
    fileEmbedLabel,
    localFileLinks,
  ]);
  const states = useInlineLinkStates(props.environmentId, urls, baseLinks);
  const links = useMemo(() => {
    if (states.size === 0) return baseLinks;
    const result = new Map(baseLinks);
    for (const [url, state] of states) {
      const link = baseLinks.get(url);
      const { icon, accent } = inlineLinkIcon(state);
      result.set(url, {
        ...link,
        color: link?.color ?? textStyle.linkColor,
        icon: CONTEXT_CHIP_ICON_SOURCES[icon],
        ...(link?.chip
          ? { chip: { accent, tintsIcon: true } }
          : {
              iconTintColor:
                contextChipAccent(accent, theme, textStyle.color) ?? textStyle.mutedColor,
            }),
      });
    }
    return result;
  }, [baseLinks, states, theme, textStyle]);
  const chipForegrounds = useMemo(
    () =>
      new Map(
        [...links].map(([url, link]) => [
          url,
          link.chip
            ? (contextChipAccent(link.chip.accent, theme, textStyle.color) ?? textStyle.color)
            : undefined,
        ]),
      ),
    [links, textStyle, theme],
  );
  const icons = useMemo(
    () =>
      new Map(
        [...links].map(([url, link]) => [
          url,
          {
            iconUri: link.icon ? Image.resolveAssetSource(link.icon)?.uri : undefined,
            iconTintColor: link.chip?.tintsIcon ? chipForegrounds.get(url) : link.iconTintColor,
          },
        ]),
      ),
    [chipForegrounds, links],
  );
  // A link that shows its own text wraps with its icon in front; a pill is one unbreakable box,
  // so only links that swap in a short label become pills.
  const linkVariants = useMemo<MarkdownStyle["linkVariants"]>(
    () =>
      Object.fromEntries(
        [...links].map(([url, link]) => {
          const chipForeground = chipForegrounds.get(url);
          const icon = icons.get(url);
          const inlineIconUri = link.label === undefined && icon?.iconUri;
          return [
            enrichedLinkVariantPattern(url),
            {
              ...(inlineIconUri
                ? { inlineIcon: { iconUri: inlineIconUri, iconTintColor: icon.iconTintColor } }
                : {
                    pill: {
                      borderColor: "transparent",
                      borderWidth: 0,
                      borderRadius: 6,
                      paddingHorizontal: 5,
                      paddingVertical: 2,
                    },
                  }),
              fontFamily: chipForeground ? fontFamilies.medium : textStyle.fontFamily,
              color: chipForeground ?? link.color ?? textStyle.fileTextColor,
              underline: resolveMarkdownLinkPresentation(url).kind === "external",
              backgroundColor: "transparent",
            },
          ];
        }),
      ),
    [chipForegrounds, fontFamilies, icons, links, textStyle],
  );
  const linkPillContent = useMemo<Record<string, LinkPillContent>>(
    () =>
      Object.fromEntries(
        [...links].map(([url, link]) => [url, { label: link.label, ...icons.get(url) }]),
      ),
    [icons, links],
  );
  return { linkVariants, linkPillContent };
}
