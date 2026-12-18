import { StackActions, type StaticScreenProps, useNavigation } from "@react-navigation/native";
import { useGT, useMessages } from "gt-react-native";
import { Fragment } from "react";
import { View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { ListRow } from "../../components/ui/ListRow";
import { ListRowSeparator } from "../../components/ui/ListSection";
import { ScreenScrollView } from "../../components/ui/ScreenScrollView";
import {
  LegalHeader,
  SettingsLegalDocumentRouteScreen,
} from "./components/SettingsLegalDocumentRouteScreen";
import { SettingsSection } from "./components/SettingsSection";
import { LEGAL_DOCUMENTS, LEGAL_URL } from "./lib/legal-document-url";

export function SettingsLegalRouteScreen({
  route,
}: StaticScreenProps<{ document: string } | undefined>) {
  const gt = useGT();
  const m = useMessages();
  const navigation = useNavigation();
  const insets = useSafeAreaInsets();
  const selected = LEGAL_DOCUMENTS.find(({ url }) => url === route.params?.document);
  if (selected) {
    return (
      <SettingsLegalDocumentRouteScreen
        documentName={m(selected.title)}
        documentUrl={selected.url}
      />
    );
  }

  return (
    <View className="flex-1 bg-sheet">
      <LegalHeader title={gt({ context: "legal documents page title" })`Legal`} url={LEGAL_URL} />
      <ScreenScrollView
        contentInsetAdjustmentBehavior="automatic"
        className="flex-1"
        contentContainerClassName="px-5 pt-4"
        contentContainerStyle={{ paddingBottom: Math.max(insets.bottom, 18) + 18 }}
      >
        <SettingsSection>
          {LEGAL_DOCUMENTS.map(({ title, description, url }, index) => (
            <Fragment key={url}>
              {index > 0 ? <ListRowSeparator /> : null}
              <ListRow
                label={m(title)}
                description={m(description)}
                onPress={() =>
                  navigation.dispatch(StackActions.push("SettingsLegal", { document: url }))
                }
              />
            </Fragment>
          ))}
        </SettingsSection>
      </ScreenScrollView>
    </View>
  );
}
