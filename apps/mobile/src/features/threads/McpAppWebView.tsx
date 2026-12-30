import { Button } from "../../components/ui/Button";
import { AppActivityIndicator } from "../../components/ui/AppActivityIndicator";
import * as Dialog from "../../components/ui/Dialog";
import { makeMcpAppRequests } from "@supaterm/client-runtime/mcp-apps/requests";
import {
  type EnvironmentId,
  type ThreadId,
  type TurnItemId,
  CommandId,
  MessageId,
} from "@supaterm/contracts/baseSchemas";
import {
  makeMcpAppHost,
  McpAppHostRefusal,
  mcpAppStyleVariables,
  type McpAppCallToolResult,
  type McpAppHost,
  type McpAppHostContext,
} from "@supaterm/client-runtime/mcp-apps";
import { scopeThreadRef } from "@supaterm/client-runtime/environment";
import {
  mcpAppAllowAttribute,
  mcpAppFileName,
  mcpAppReferencesEqual,
  type McpAppReference,
} from "@supaterm/shared/mcpApp";
import { parseThreadLinkHref } from "@supaterm/shared/threadLinks";
import * as Predicate from "effect/Predicate";
import Constants from "expo-constants";
import { useNavigation } from "@react-navigation/native";
import { useEffect, useMemo, useRef, useState } from "react";
import { Platform, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { WebView, type WebViewMessageEvent } from "react-native-webview";

import { AppText as Text } from "../../components/ui/AppText";
import { shareGeneratedAttachment } from "../../lib/attachmentDownload";
import { mobileHtmlRenderTheme } from "../../lib/htmlRenderTheme";
import { tryOpenExternalUrl } from "../../lib/openExternalUrl";
import { uuidv4 } from "../../lib/uuid";
import { webViewDecelerationRate } from "../../lib/webViewDecelerationRate";
import { useAssetUrlState } from "../../state/assets";
import { appAtomRegistry } from "../../state/atom-registry";
import {
  resolveThreadLink,
  useEnvironmentPreviewTunnelOff,
  useQuietThreadShell,
} from "../../state/entities";
import { mcpAppEnvironment } from "../../state/mcpApps";
import { orchestrationEnvironment } from "../../state/orchestration";
import { useEnvironmentQuery } from "../../state/query";
import { enqueueThreadOutboxMessage } from "../../state/thread-outbox";
import { useAtomCommand } from "../../state/use-atom-command";
import { loopbackUrlForDevice } from "../browser/browserTabs";
import { useOpenLocalPreview } from "../browser/useOpenLocalPreview";
import { useAppearancePreferences } from "../settings/appearance/AppearancePreferencesProvider";
import { mcpAppRelayDocument } from "./mcpAppRelayDocument";
import { useOpenLinkedThread } from "./useOpenLinkedThread";
import { MCP_APP_INLINE_MAX_HEIGHT, mcpAppInlineHeight } from "./mcpAppSizing";
import { msg, T, useGT, Var, type M, useMessages } from "gt-react-native";

const ROW_BOTTOM_MARGIN = 8;
const PRODUCT_NAME = "Supaterm";

const confirm = (title: string, message: string, action: string, m: M) =>
  new Promise<boolean>((resolve) => {
    Dialog.alert(
      title,
      message,
      [
        { text: m(msg("Cancel")), style: "cancel", onPress: () => resolve(false) },
        { text: action, onPress: () => resolve(true) },
      ],

      { cancelable: true, onDismiss: () => resolve(false) },
    );
  });

export function ThreadMcpApp(props: {
  readonly environmentId: EnvironmentId;

  readonly threadId: ThreadId;

  readonly conversationThreadId: ThreadId;
  readonly itemId: TurnItemId;
  readonly revision: string;
  readonly app: McpAppReference;
  readonly width: number;

  readonly displayMode?: "inline" | "fullscreen";

  readonly onExitFullscreen?: () => void;

  readonly height?: number;
}) {
  const m = useMessages();
  const gt = useGT();
  const [height, setHeight] = useState(MCP_APP_INLINE_MAX_HEIGHT);
  const [documentIdentity, setDocumentIdentity] = useState(() => ({
    id: uuidv4(),
    relaySecret: uuidv4(),
  }));
  const [appDocument, setAppDocument] = useState<{ uri: string; proof: string } | null>(null);
  const [loaded, setLoaded] = useState(false);
  const [navigatedAway, setNavigatedAway] = useState(false);
  const [generation, setGeneration] = useState(0);
  const [crashed, setCrashed] = useState(false);
  const [bridgeMissing, setBridgeMissing] = useState(false);
  // A different app needs a new document even when its asset URL is unchanged,
  // so the WebView key moves on with the document key, not only the URL.
  const [app, setApp] = useState(props.app);
  if (!mcpAppReferencesEqual(app, props.app)) {
    setApp(props.app);
    setHeight(MCP_APP_INLINE_MAX_HEIGHT);
    setAppDocument(null);
    setLoaded(false);
    setNavigatedAway(false);
    setGeneration(0);
    setCrashed(false);
    setBridgeMissing(false);
    setDocumentIdentity({ id: uuidv4(), relaySecret: uuidv4() });
  }
  const fullscreen = props.displayMode === "fullscreen";
  const navigation = useNavigation();
  const openThread = useOpenLinkedThread();
  const openLocalPreview = useOpenLocalPreview();
  const previewTunnelOff = useEnvironmentPreviewTunnelOff(props.environmentId);
  const insets = useSafeAreaInsets();

  const [closed, setClosed] = useState(false);

  const [presentedFullscreen, setPresentedFullscreen] = useState(false);

  const { themeId, customThemes, themeAppearance, themeVariables, systemColorsActive } =
    useAppearancePreferences();
  const theme = mobileHtmlRenderTheme({
    themeId,
    customThemes,
    appearance: themeAppearance,
    variables: themeVariables,
    systemColors: systemColorsActive,
    platform: Platform.OS,
  });
  const resource = {
    _tag: "attachment" as const,
    attachmentId: app.attachmentId,
    fileName: mcpAppFileName(app),
    mimeType: "text/html",
    disposition: "inline" as const,
    renderIntent: "mcp-app" as const,
    mcpAppDocumentId: documentIdentity.id,
  };
  const asset = useAssetUrlState(props.environmentId, resource);

  if (appDocument === null && asset._tag === "Success" && asset.mcpAppDocumentProof !== undefined) {
    setAppDocument({ uri: asset.url, proof: asset.mcpAppDocumentProof });
  }
  const unsupported =
    bridgeMissing ||
    (appDocument === null && asset._tag === "Success" && asset.mcpAppDocumentProof === undefined);

  const reopenDocument = () => {
    setLoaded(false);
    setHeight(MCP_APP_INLINE_MAX_HEIGHT);
    setNavigatedAway(false);
    setAppDocument(null);
    setBridgeMissing(false);
    setDocumentIdentity({ id: uuidv4(), relaySecret: uuidv4() });
  };
  const restart = () => {
    if (generation > 0) {
      setCrashed(true);
      return;
    }
    reopenDocument();
    setGeneration(1);
  };

  const openNewDocument = useRef(reopenDocument);
  // oxlint-disable-next-line supaterm/no-unreasoned-state-sync -- publishes the committed document reset to a ref read by the focus listener and MCP host callbacks
  useEffect(() => {
    openNewDocument.current = reopenDocument;
  });
  // oxlint-disable-next-line supaterm/no-unreasoned-state-sync -- listens for navigation focus while the app is presented full screen to reopen the inline document
  useEffect(() => {
    if (!presentedFullscreen) return;
    return navigation.addListener("focus", () => {
      openNewDocument.current();
      setPresentedFullscreen(false);
    });
  }, [navigation, presentedFullscreen]);

  const detail = useEnvironmentQuery(
    orchestrationEnvironment.turnItem({
      environmentId: props.environmentId,
      input: { threadId: props.threadId, itemId: props.itemId, revision: props.revision },
    }),
  );
  const storedItem = detail.data?.item;
  const toolCall = useMemo(() => {
    if (storedItem?.type !== "dynamic_tool") return undefined;
    const output = storedItem.output as { readonly result?: unknown } | undefined;
    return {
      arguments: storedItem.input,
      result: output?.result as McpAppCallToolResult | undefined,
    };
  }, [storedItem]);

  const callTool = useAtomCommand(mcpAppEnvironment.callTool, { reportFailure: false });
  const toolInfo = useAtomCommand(mcpAppEnvironment.toolInfo, { reportFailure: false });
  const readResource = useAtomCommand(mcpAppEnvironment.readResource, { reportFailure: false });
  const updateModelContext = useAtomCommand(mcpAppEnvironment.updateModelContext, {
    reportFailure: false,
  });

  const [toolDefinition, setToolDefinition] = useState<unknown>(undefined);

  const conversation = useQuietThreadShell(
    scopeThreadRef(props.environmentId, props.conversationThreadId),
  );
  const awaitingUser =
    conversation?.hasPendingApprovals === true || conversation?.hasPendingUserInput === true;
  const live = {
    m,
    awaitingUser,
    theme,
    props,
    callTool,
    toolInfo,
    readResource,
    updateModelContext,
    insets,
    toolDefinition,
    navigation,
    openThread,
    openLocalPreview,
    previewTunnelOff,
  };
  const latest = useRef(live);
  // oxlint-disable-next-line supaterm/no-unreasoned-state-sync -- publishes the committed props, theme and commands to a ref read by the MCP app host callbacks
  useEffect(() => {
    latest.current = live;
  });
  // oxlint-disable-next-line supaterm/no-unreasoned-state-sync -- requests the tool definition from the server for the MCP host context and drops stale replies
  useEffect(() => {
    let cancelled = false;
    void latest.current
      .toolInfo({
        environmentId: props.environmentId,
        input: { threadId: props.threadId, itemId: props.itemId, name: app.tool },
      })
      .then((info) => {
        if (!cancelled && info._tag === "Success" && info.value.tool !== undefined) {
          setToolDefinition(info.value.tool);
        }
      });
    return () => {
      cancelled = true;
    };
  }, [props.environmentId, props.threadId, props.itemId, app.tool]);
  const webView = useRef<WebView<object>>(null);
  // Teardown completions check this so a replaced document's late callback is ignored.
  const currentHost = useRef<{ id: string; host: McpAppHost } | null>(null);
  const userActive = useRef(false);

  // oxlint-disable-next-line supaterm/no-unreasoned-state-sync -- creates the MCP app host bridged to the WebView for each document and tears it down on cleanup
  useEffect(() => {
    if (appDocument === null) return;
    const requireCurrentDocument = () => {
      if (currentHost.current?.host !== next) {
        throw new McpAppHostRefusal({ message: "The app document was closed." });
      }
    };
    const hostContext = (): McpAppHostContext => {
      const current = latest.current;
      const isFullscreen = current.props.displayMode === "fullscreen";
      return {
        theme: current.theme.appearance,
        styles: { variables: mcpAppStyleVariables(current.theme.variables) },
        displayMode: isFullscreen ? "fullscreen" : "inline",
        availableDisplayModes: ["inline", "fullscreen"],
        containerDimensions: isFullscreen
          ? {
              width: current.props.width,
              height: current.props.height ?? MCP_APP_INLINE_MAX_HEIGHT,
            }
          : {
              // A framed row's border sits inside its width.
              width: Math.max(
                0,
                current.props.width - (current.props.app.prefersBorder === true ? 2 : 0),
              ),
              maxHeight: MCP_APP_INLINE_MAX_HEIGHT,
            },
        platform: "mobile",
        locale: Intl.DateTimeFormat().resolvedOptions().locale,
        timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
        userAgent: `supaterm/${Constants.expoConfig?.version ?? "0.0.0"}`,
        deviceCapabilities: { touch: true, hover: false },

        safeAreaInsets: isFullscreen
          ? { top: 0, right: current.insets.right, bottom: 0, left: current.insets.left }
          : { top: 0, right: 0, bottom: 0, left: 0 },
        ...(current.toolDefinition === undefined
          ? {}
          : { toolInfo: { tool: current.toolDefinition } }),
      };
    };
    const requests = makeMcpAppRequests({
      target: () => latest.current.props,
      commands: () => {
        requireCurrentDocument();
        return latest.current;
      },
      confirmTool: ({ name, title, arguments: args }) => {
        requireCurrentDocument();
        const { m } = latest.current;
        return confirm(
          m(msg`Allow ${{ server: app.server }} to run ${{ tool: title ?? name }}?`),
          JSON.stringify(args, null, 2),
          m(msg({ context: "verb, confirm button" })`Allow`),
          m,
        );
      },
      confirmDownload: (files) => {
        const { m } = latest.current;
        return confirm(
          m(msg`Save a file from ${{ server: app.server }}?`),
          files.map((file) => file.name).join(", "),
          m(msg({ context: "verb, confirm button" })`Save`),
          m,
        );
      },
      saveFile: async ({ name, mimeType, bytes }) => {
        requireCurrentDocument();
        const shared = await shareGeneratedAttachment({
          bytes,
          attachment: { name, mimeType },
          signal: new AbortController().signal,
        });
        if (!shared)
          throw new McpAppHostRefusal({ message: "Sharing is not available on this device." });
      },
    });
    const next = makeMcpAppHost({
      app,
      hostVersion: Constants.expoConfig?.version ?? "0.0.0",
      post: (message) =>
        webView.current?.injectJavaScript(
          `window.__supatermMcpAppReceive&&window.__supatermMcpAppReceive(${JSON.stringify(message)});true;`,
        ),
      hostContext,
      ...requests,
      openLink: async (url) => {
        const { m, previewTunnelOff } = latest.current;
        const loopback = previewTunnelOff ? null : loopbackUrlForDevice(url);
        const tappedPreview = loopback !== null && userActive.current;
        if (
          !tappedPreview &&
          !(await confirm(
            m(msg`Open a link from ${{ server: app.server }}?`),
            url,
            m(msg({ context: "verb, opens a link" })`Open`),
            m,
          ))
        ) {
          throw new McpAppHostRefusal({ message: "Declined by the user." });
        }
        requireCurrentDocument();
        const { environmentId, conversationThreadId } = latest.current.props;
        const link = parseThreadLinkHref(url);
        if (link !== null && (link.environmentId ?? environmentId) === environmentId) {
          const ref =
            resolveThreadLink((atom) => appAtomRegistry.get(atom), link, environmentId) ??
            scopeThreadRef(environmentId, link.threadId);
          latest.current.openThread({
            environmentId: String(ref.environmentId),
            threadId: String(ref.threadId),
          });
          return;
        }
        if (loopback !== null) {
          latest.current.openLocalPreview(
            { environmentId: String(environmentId), threadId: String(conversationThreadId) },
            loopback,
          );
          return;
        }
        if (!(await tryOpenExternalUrl(url, "mcp-app"))) {
          throw new McpAppHostRefusal({ message: "The link could not be opened." });
        }
      },
      sendMessage: async (text) => {
        const { m } = latest.current;
        if (
          !(await confirm(
            m(msg`Send this message from ${{ server: app.server }}?`),
            text,
            m(msg({ context: "verb, sends the message" })`Send`),
            m,
          ))
        ) {
          throw new McpAppHostRefusal({ message: "Declined by the user." });
        }
        requireCurrentDocument();
        await enqueueThreadOutboxMessage({
          environmentId: latest.current.props.environmentId,
          threadId: latest.current.props.conversationThreadId,
          messageId: MessageId.make(uuidv4()),
          commandId: CommandId.make(uuidv4()),
          text,
          attachments: [],
          dispatchMode: "queue",
          createdAt: new Date().toISOString(),
        });
      },
      requestDisplayMode: async (mode) => {
        const current = latest.current.props;

        if (
          mode === "fullscreen" &&
          (!userActive.current ||
            latest.current.awaitingUser ||
            !latest.current.navigation.isFocused())
        ) {
          return current.displayMode ?? "inline";
        }
        if (mode === "fullscreen" && current.displayMode !== "fullscreen") {
          await next.teardown();
          // A crash restart or reload during the wait already replaced this document.
          if (currentHost.current?.host !== next) return "inline";

          if (latest.current.awaitingUser || !latest.current.navigation.isFocused()) {
            openNewDocument.current();
            return "inline";
          }
          setPresentedFullscreen(true);
          latest.current.navigation.navigate("ThreadMcpApp", {
            environmentId: String(current.environmentId),
            threadId: String(current.threadId),
            conversationThreadId: String(current.conversationThreadId),
            itemId: String(current.itemId),
            revision: current.revision,
          });
          return "fullscreen";
        }
        if (mode === "inline" && current.displayMode === "fullscreen") {
          await next.teardown();
          if (currentHost.current?.host === next) current.onExitFullscreen?.();
          return "inline";
        }
        return current.displayMode ?? "inline";
      },
      onRequestTeardown: () => {
        const current = latest.current.props;
        void next.teardown().then(() => {
          if (currentHost.current?.host !== next) return;
          if (current.displayMode === "fullscreen") current.onExitFullscreen?.();
          else setClosed(true);
        });
      },
      onSizeChanged: (size) => {
        if (latest.current.props.displayMode === "fullscreen") return;
        const nextHeight = mcpAppInlineHeight(size.height);
        if (nextHeight !== undefined) setHeight(nextHeight);
      },
    });
    currentHost.current = { id: documentIdentity.id, host: next };
    return () => {
      if (currentHost.current?.host === next) currentHost.current = null;
      void next.teardown();
      next.dispose();
    };
  }, [appDocument, app, documentIdentity.id]);

  // oxlint-disable-next-line supaterm/no-unreasoned-state-sync -- resends host context to the MCP app host after commits that change theme, insets, tool or size
  useEffect(() => {
    currentHost.current?.host.updateHostContext();
    // oxlint-disable-next-line react/exhaustive-effect-dependencies -- Context changes trigger a resend.
  }, [theme, props.width, props.height, insets, toolDefinition]);

  // oxlint-disable-next-line supaterm/no-unreasoned-state-sync -- pushes the stored tool call to the MCP app host for each new call or document
  useEffect(() => {
    if (toolCall !== undefined) currentHost.current?.host.setToolCall(toolCall);
    // oxlint-disable-next-line react/exhaustive-effect-dependencies -- Each new document needs the call.
  }, [toolCall, appDocument, documentIdentity.id]);

  const source =
    appDocument === null
      ? null
      : {
          html: mcpAppRelayDocument(
            appDocument.uri,
            mcpAppAllowAttribute(app.permissions),
            documentIdentity.relaySecret,
            appDocument.proof,
          ),
        };

  // React Native draws the border inside the height, so a framed row adds it back.
  const framedHeight = app.prefersBorder === true ? height + 2 : height;

  if (presentedFullscreen) {
    return (
      <View
        style={{ height: framedHeight, marginBottom: ROW_BOTTOM_MARGIN }}
        className="items-center justify-center rounded-lg border border-border"
      >
        <Text className="text-sm text-foreground-muted">
          <T>
            The <Var>{app.server}</Var> app is open full screen
          </T>
        </Text>
      </View>
    );
  }

  if (closed) {
    return (
      <View
        style={{ height: framedHeight, marginBottom: ROW_BOTTOM_MARGIN }}
        className="items-center justify-center gap-2 rounded-lg border border-border"
      >
        <Text className="text-sm text-foreground-muted">
          <T>
            The <Var>{app.server}</Var> app was closed
          </T>
        </Text>
        <View className="items-center">
          <Button
            label={gt`Show app`}
            tone="secondary"
            onPress={() => {
              reopenDocument();
              setClosed(false);
            }}
          />
        </View>
      </View>
    );
  }

  const framed = app.prefersBorder === true && !fullscreen && !unsupported;
  return (
    <View
      style={fullscreen ? { flex: 1 } : { height: framedHeight, marginBottom: ROW_BOTTOM_MARGIN }}
      className={framed ? "overflow-hidden rounded-lg border border-border" : undefined}
    >
      {unsupported ? (
        // Only a server that binds the app to its document gets a bridge; without one the app cannot run.
        <View className="flex-1 items-center justify-center rounded-lg border border-border px-4">
          <Text className="text-center text-sm text-foreground-muted">
            <T>
              The <Var>{app.server}</Var> app needs a newer <Var>{PRODUCT_NAME}</Var> server on this
              environment. Update the server to use it.
            </T>
          </Text>
        </View>
      ) : navigatedAway ? (
        <View className="flex-1 items-center justify-center">
          <Text className="text-sm text-foreground-muted">
            <T>
              The <Var>{app.server}</Var> app left its page and was stopped
            </T>
          </Text>
        </View>
      ) : source !== null && !crashed ? (
        <WebView<object>
          key={documentIdentity.id}
          ref={webView}
          onContentProcessDidTerminate={restart}
          onRenderProcessGone={restart}
          source={source}
          accessibilityLabel={gt`${{ server: app.server }} app`}
          style={{ flex: 1, backgroundColor: "transparent" }}
          nestedScrollEnabled
          decelerationRate={webViewDecelerationRate}
          originWhitelist={["*"]}

          onShouldStartLoadWithRequest={(request) =>
            Platform.OS === "android" ||
            request.isTopFrame === false ||
            request.url === "about:blank"
          }
          setSupportMultipleWindows={false}
          onLoadEnd={() => setLoaded(true)}

          onError={() => setCrashed(true)}
          onHttpError={() => setCrashed(true)}
          onMessage={(event: WebViewMessageEvent) => {
            let envelope: unknown;
            try {
              envelope = JSON.parse(event.nativeEvent.data);
            } catch {
              return;
            }
            if (!Predicate.isObject(envelope) || envelope.secret !== documentIdentity.relaySecret) {
              return;
            }
            const current = currentHost.current;
            if (current?.id !== documentIdentity.id) return;
            const documentHost = current.host;
            const message = envelope.message;
            if (
              Predicate.isObject(message) &&
              (message.supaterm === "navigated" || message.supaterm === "unlinked")
            ) {
              currentHost.current = null;
              documentHost.dispose();
              if (message.supaterm === "navigated") setNavigatedAway(true);
              else setBridgeMissing(true);
              return;
            }
            userActive.current = envelope.active === true;
            documentHost.receive(message);
            userActive.current = false;
          }}
        />
      ) : asset._tag === "Failure" || crashed ? (
        <View className="flex-1 items-center justify-center">
          <Text className="text-sm text-foreground-muted">
            <T>
              Unable to load the <Var>{app.server}</Var> app
            </T>
          </Text>
        </View>
      ) : null}
      {source !== null && !loaded && !crashed && !navigatedAway && !unsupported ? (
        <View pointerEvents="none" className="absolute inset-0 items-center justify-center">
          <AppActivityIndicator />
        </View>
      ) : null}
    </View>
  );
}
