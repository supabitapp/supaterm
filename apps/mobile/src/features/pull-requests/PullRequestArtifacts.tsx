import type {
  PullRequestArtifactPage,
  PullRequestArtifactSelection,
} from "@supaterm/client-runtime/state/pull-requests";
import { pullRequestArtifactDocument } from "@supaterm/shared/pullRequestArtifact";
import { useGT, useMessages } from "gt-react-native";
import { useState } from "react";
import { Platform, Pressable, View } from "react-native";
import { WebView } from "react-native-webview";

import { AppActivityIndicator } from "../../components/ui/AppActivityIndicator";
import { SymbolView } from "../../components/ui/AppSymbol";
import { AppText as Text } from "../../components/ui/AppText";
import { Button } from "../../components/ui/Button";
import { SegmentedControl } from "../../components/ui/SegmentedControl";
import { tryOpenExternalUrl } from "../../lib/openExternalUrl";
import { composerPullRequests } from "../../state/pull-requests";
import { useEnvironmentQuery } from "../../state/query";
import { openOnProviderLabel } from "./pullRequestActions";
import { PullRequestCardGroup } from "./PullRequestControls";
import { PullRequestMarkdown } from "./PullRequestMarkdown";
import { PullRequestTabLoading, PullRequestTabMessage } from "./PullRequestTabStatus";

function HtmlArtifact({
  target,
  number,
  updatedAt,
}: {
  target: PullRequestArtifactPage["target"];
  number: number;
  updatedAt: string;
}) {
  const gt = useGT();
  const [approved, setApproved] = useState<string | null>(null);
  const { data, error, refresh } = useEnvironmentQuery(
    composerPullRequests.artifacts({
      ...target,
      input: { ...target.input, html: { number, updatedAt } },
    }),
  );
  const html = data?.html;
  if (html === undefined) {
    return error || data ? (
      <PullRequestTabMessage
        icon="doc.text"
        title={gt`Preview unavailable`}
        {...(error ? { error, onRetry: refresh } : {})}
      />
    ) : (
      <AppActivityIndicator />
    );
  }
  const preview = approved === html;
  return (
    <>
      <SegmentedControl
        options={[
          { value: "source", label: gt({ context: "file view mode, raw source text" })`Source` },
          { value: "preview", label: gt({ context: "file view mode" })`Preview` },
        ]}
        size="comfortable"
        selected={preview ? "preview" : "source"}
        onSelect={(mode) => setApproved(mode === "preview" ? html : null)}
      />
      <View className="h-96 overflow-hidden rounded-xl">
        <WebView
          key={preview ? "preview" : "source"}
          source={{ html: pullRequestArtifactDocument(html, preview) }}
          javaScriptEnabled={preview}
          allowFileAccess={false}
          incognito={Platform.OS === "ios"}
          cacheEnabled={false}
          nestedScrollEnabled
          originWhitelist={["*"]}
          onShouldStartLoadWithRequest={({ url }) =>
            url === "about:blank" || url === "about:srcdoc"
          }
        />
      </View>
    </>
  );
}

export function PullRequestArtifacts({
  view,
  onSelect,
}: {
  readonly view: PullRequestArtifactPage;
  readonly onSelect: (selection: PullRequestArtifactSelection) => void;
}) {
  const gt = useGT();
  const messages = useMessages();
  const { url, revision, expanded, target } = view;
  const { page } = target.input;
  const select = (page: number, expanded: number | null) => onSelect({ revision, page, expanded });
  const { data, error, refresh, isPending } = useEnvironmentQuery(
    composerPullRequests.artifacts(target),
  );
  return (
    <View className="gap-3">
      {error ? (
        <PullRequestTabMessage
          icon="archivebox"
          title={gt`Could not load artifacts`}
          error={error}
          {...(isPending ? {} : { onRetry: refresh })}
        />
      ) : !data ? (
        <PullRequestTabLoading label={gt`Loading artifacts`} />
      ) : !data.items.length ? (
        <PullRequestTabMessage icon="archivebox" title={gt`No artifacts for this revision`} />
      ) : null}
      {data?.items.length ? (
        <PullRequestCardGroup>
          {data.items.map((item, index) => {
            const expandable = item.markdown !== null || item.htmlUpdatedAt !== undefined;
            const open = expandable && expanded === item.number;
            const artifactUrl = `${url}/${item.number}`;
            const openLink = () => void tryOpenExternalUrl(artifactUrl, "pull-request");
            const metadata = [item.author && `@${item.author}`, item.commitSha?.slice(0, 7)]
              .filter(Boolean)
              .join(" · ");
            return (
              <View
                key={item.number}
                className={index ? "border-t border-border-subtle" : undefined}
              >
                <Pressable
                  accessibilityRole={expandable ? "button" : "link"}
                  accessibilityLabel={[item.name, metadata].filter(Boolean).join(", ")}
                  accessibilityState={expandable ? { expanded: open } : undefined}
                  onPress={expandable ? () => select(page, open ? null : item.number) : openLink}
                  className="min-h-[52px] flex-row items-center gap-3 px-3.5 py-3 active:opacity-60"
                >
                  <View className="size-9 items-center justify-center rounded-xl bg-subtle">
                    <SymbolView
                      name={
                        item.htmlUpdatedAt !== undefined
                          ? "chevron.left.forwardslash.chevron.right"
                          : expandable
                            ? "doc.text"
                            : "archivebox"
                      }
                      size={18}
                      tintColorClassName="accent-icon"
                    />
                  </View>
                  <View className="min-w-0 flex-1 gap-1">
                    <Text textRole="footnote" className="font-supaterm-medium">
                      {item.name}
                    </Text>
                    {metadata ? (
                      <Text textRole="caption" className="text-foreground-muted">
                        {metadata}
                      </Text>
                    ) : null}
                  </View>
                  <SymbolView
                    name={expandable ? (open ? "chevron.up" : "chevron.down") : "arrow.up.right"}
                    size={14}
                    tintColorClassName="accent-icon-muted"
                  />
                </Pressable>
                {open ? (
                  <View className="gap-3 border-t border-border-subtle bg-subtle px-3.5 pt-3 pb-1">
                    {item.htmlUpdatedAt !== undefined ? (
                      <HtmlArtifact
                        key={item.htmlUpdatedAt}
                        target={target}
                        number={item.number}
                        updatedAt={item.htmlUpdatedAt}
                      />
                    ) : item.markdown !== null ? (
                      <PullRequestMarkdown markdown={item.markdown} artifactUrl={artifactUrl} />
                    ) : null}
                    <Button
                      label={openOnProviderLabel(view.provider, messages)}
                      tone="text"
                      icon="arrow.up.right"
                      onPress={openLink}
                    />
                  </View>
                ) : null}
              </View>
            );
          })}
        </PullRequestCardGroup>
      ) : null}
      {page > 1 || data?.hasNextPage ? (
        <View className="flex-row justify-between">
          <Button
            label={gt`Previous`}
            disabled={page === 1}
            onPress={() => select(page - 1, null)}
          />
          <Button
            label={gt({ context: "pagination" })`Next`}
            disabled={!data?.hasNextPage}
            onPress={() => select(page + 1, null)}
          />
        </View>
      ) : null}
    </View>
  );
}
