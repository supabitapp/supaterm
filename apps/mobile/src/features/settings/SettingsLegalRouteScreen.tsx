import { type StaticScreenProps, useNavigation } from "@react-navigation/native";
import { useGT, useMessages } from "gt-react-native";
import { Fragment } from "react";
import { View } from "react-native";
import { useUnadjustedBottomInset } from "../../components/ui/useBarInset";

import { ListRow } from "../../components/ui/ListRow";
import { ListRowSeparator } from "../../components/ui/ListSection";
import { ScreenScrollView } from "../../components/ui/ScreenScrollView";
import {
  LegalHeader,
  SettingsLegalDocumentRouteScreen,
} from "./components/SettingsLegalDocumentRouteScreen";
import { SettingsSection } from "./components/SettingsSection";
import { LEGAL_DOCUMENTS, LEGAL_URL } from "./lib/legal-document-url";

export function SettingsLegalRouteScreen() {
  const gt = useGT();
  const m = useMessages();
  const navigation = useNavigation();
  const bottomInset = useUnadjustedBottomInset();
  return (
    <View className="flex-1 bg-sheet">
      <LegalHeader title={gt({ context: "legal documents page title" })`Legal`} url={LEGAL_URL} />
      <ScreenScrollView
        contentInsetAdjustmentBehavior="automatic"
        className="flex-1"
        contentContainerClassName="px-5 pt-4"
        contentContainerStyle={{ paddingBottom: bottomInset + 18 }}
      >
        <SettingsSection>
          {LEGAL_DOCUMENTS.map(({ title, description, slug }, index) => (
            <Fragment key={slug}>
              {index > 0 ? <ListRowSeparator /> : null}
              <ListRow
                label={m(title)}
                description={m(description)}
                onPress={() => navigation.navigate("LegalDocument", { slug })}
              />
            </Fragment>
          ))}
        </SettingsSection>
      </ScreenScrollView>
    </View>
  );
}

export function LegalDocumentRouteScreen({
  route,
}: StaticScreenProps<{ slug: (typeof LEGAL_DOCUMENTS)[number]["slug"] }>) {
  const document = LEGAL_DOCUMENTS.find(({ slug }) => slug === route.params.slug);
  if (!document) return <SettingsLegalRouteScreen />;
  return <SettingsLegalDocumentRouteScreen document={document} />;
}
