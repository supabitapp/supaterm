import { T, useGT, useMessages } from "gt-react-native";
import { SheetHeader } from "../../../components/ui/SheetHeader";
import { useNavigation } from "@react-navigation/native";
import { useState } from "react";
import { Pressable, View } from "react-native";
import { tryOpenExternalUrl } from "../../../lib/openExternalUrl";
import { WebView } from "react-native-webview";

import { Button } from "../../../components/ui/Button";
import { AppActivityIndicator } from "../../../components/ui/AppActivityIndicator";
import { AppText as Text } from "../../../components/ui/AppText";
import { LoadingStrip } from "../../../components/ui/LoadingStrip";
import { SymbolView } from "../../../components/ui/AppSymbol";
import {
  isLegalDocumentUrl,
  isLegalIndexUrl,
  legalDocumentForUrl,
  type LEGAL_DOCUMENTS,
} from "../lib/legal-document-url";
import { webViewDecelerationRate } from "../../../lib/webViewDecelerationRate";

export function SettingsLegalDocumentRouteScreen({
  document,
}: {
  readonly document: (typeof LEGAL_DOCUMENTS)[number];
}) {
  const m = useMessages();
  const documentUrl = document.url;
  const gt = useGT();
  const navigation = useNavigation();
  const [reloadKey, setReloadKey] = useState(0);
  const [loadProgress, setLoadProgress] = useState(0);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [externalUrl, setExternalUrl] = useState(documentUrl);
  const documentName = m((legalDocumentForUrl(externalUrl) ?? document).title);
  const headerOptions = <LegalHeader title={documentName} url={externalUrl} />;

  const openExternalUrl = (url: string) => {
    void tryOpenExternalUrl(url);
  };
  if (loadError) {
    return (
      <View className="flex-1 bg-sheet">
        {headerOptions}
        <View className="flex-1 items-center justify-center gap-4 px-8">
          <SymbolView
            name="exclamationmark.triangle"
            size={32}
            tintColorClassName={"accent-icon"}
            type="monochrome"
            weight="regular"
          />
          <View className="items-center gap-2">
            <Text className="text-center font-supaterm-bold text-lg text-foreground">
              {gt`Couldn't load the ${{ document: documentName.toLowerCase() }}`}
            </Text>
            <Text selectable className="text-center text-sm leading-normal text-foreground-muted">
              {loadError}
            </Text>
          </View>
          <View className="w-full max-w-[320px] gap-2">
            <Button
              label={gt`Try Again`}
              tone="contrast"
              fullWidth
              onPress={() => {
                setLoadError(null);
                setReloadKey((value) => value + 1);
              }}
            />
            <Pressable
              accessibilityRole="link"
              onPress={() => openExternalUrl(documentUrl)}
              className="items-center rounded-xl px-4 py-3 active:bg-foreground/5"
            >
              <Text className="font-supaterm-medium text-base text-foreground-muted">
                <T>Open in Browser</T>
              </Text>
            </Pressable>
          </View>
        </View>
      </View>
    );
  }

  return (
    <View className="relative flex-1 bg-sheet">
      {headerOptions}
      {loadProgress > 0 && loadProgress < 1 ? <LoadingStrip progress={loadProgress} /> : null}
      <WebView
        key={reloadKey}
        source={{ uri: documentUrl }}
        contentInsetAdjustmentBehavior="automatic"
        originWhitelist={["http://*", "https://*", "mailto:*"]}
        cacheEnabled={false}
        cacheMode="LOAD_NO_CACHE"
        allowsBackForwardNavigationGestures
        decelerationRate={webViewDecelerationRate}
        domStorageEnabled={false}
        incognito
        javaScriptEnabled={false}
        setSupportMultipleWindows={false}
        sharedCookiesEnabled={false}
        thirdPartyCookiesEnabled={false}
        startInLoadingState
        onShouldStartLoadWithRequest={(request) => {
          if (isLegalIndexUrl(request.url)) {
            navigation.goBack();
            return false;
          }
          if (isLegalDocumentUrl(request.url)) return true;

          openExternalUrl(request.url);
          return false;
        }}
        onLoadProgress={(event) => {
          setLoadProgress(event.nativeEvent.progress);
        }}
        onLoadStart={() => {
          setLoadProgress(0.05);
          setLoadError(null);
        }}
        onLoadEnd={(event) => {
          if (legalDocumentForUrl(event.nativeEvent.url)) {
            setExternalUrl(event.nativeEvent.url);
          }
          setLoadProgress(0);
        }}
        onError={(event) => {
          setLoadProgress(0);
          setLoadError(event.nativeEvent.description || gt`The page could not be loaded.`);
        }}
        onHttpError={(event) => {
          if (!isLegalDocumentUrl(event.nativeEvent.url)) return;
          setLoadProgress(0);
          setLoadError(gt`The server returned status ${{ status: event.nativeEvent.statusCode }}.`);
        }}
        renderLoading={() => (
          <View className="absolute inset-0 items-center justify-center bg-sheet">
            <AppActivityIndicator />
          </View>
        )}
        style={{ flex: 1, backgroundColor: "transparent" }}
      />
    </View>
  );
}

export function LegalHeader({ title, url }: { readonly title: string; readonly url: string }) {
  const gt = useGT();
  const navigation = useNavigation();
  return (
    <SheetHeader
      title={title}
      accessibilityLabel={gt`Close legal document`}
      onClose={() => navigation.goBack()}
      actions={[
        {
          accessibilityLabel: gt`Open legal documents in external browser`,
          icon: "safari",
          onPress: () => void tryOpenExternalUrl(url),
        },
      ]}
    />
  );
}
