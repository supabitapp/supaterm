import type { AuthEnvironmentScope } from "@supaterm/contracts/auth";
import { AUTH_SCOPE_OPTIONS } from "@supaterm/shared/authScopeOptions";
import { T, useGT, useMessages } from "gt-react-native";
import { type ReactNode, useState } from "react";
import { View } from "react-native";

import type { AppSymbolName } from "../../../components/ui/AppSymbol";
import { AppText as Text } from "../../../components/ui/AppText";
import { ListActionRow } from "../../../components/ui/ListActionRow";
import { ListRowLayout } from "../../../components/ui/ListRowLayout";

/** A pairing link or client that opens to what it was granted and the action that ends it. */
export function AccessRow(props: {
  readonly icon: AppSymbolName;
  readonly label: string;
  readonly badge?: string;
  readonly description: string;
  readonly status: string;
  readonly scopes: ReadonlyArray<AuthEnvironmentScope>;
  readonly onOpenChange?: (open: boolean) => void;
  /** Takes the place of `revoke` once there is nothing left to revoke. */
  readonly ended?: string;
  readonly revoke?: {
    readonly busy: boolean;
    readonly disabled: boolean;
    readonly onPress: () => void;
  };
}) {
  const gt = useGT();
  const messages = useMessages();
  const [open, setOpen] = useState(false);
  let action: ReactNode = null;
  if (props.ended !== undefined) {
    action = <ListRowLayout icon="info.circle" label={props.ended} disabled />;
  } else if (props.revoke) {
    action = (
      <ListActionRow
        icon="xmark.circle"
        tone="danger"
        label={props.revoke.busy ? gt`Revoking…` : gt`Revoke`}
        loading={props.revoke.busy}
        disabled={props.revoke.disabled}
        onPress={props.revoke.onPress}
      />
    );
  }
  return (
    <View>
      <ListActionRow
        icon={props.icon}
        label={props.label}
        description={props.description}
        detail={props.badge}
        accessibilityLabel={[props.label, props.badge, props.description]
          .filter(Boolean)
          .join(", ")}
        accessibilityHint=""
        expanded={open}
        onPress={() => {
          setOpen(!open);
          props.onOpenChange?.(!open);
        }}
      />
      {open ? (
        <>
          <View className="gap-1 pr-4 pb-3 pl-13">
            <Text textRole="footnote" className="text-foreground-muted">
              {props.status}
            </Text>
            <Text textRole="footnote" className="pt-2 font-supaterm-medium text-foreground">
              <T>Granted scopes</T>
            </Text>
            {props.scopes.map((scope) => {
              const title = AUTH_SCOPE_OPTIONS.find((option) => option.scope === scope)?.title;
              return (
                <Text key={scope} textRole="footnote" className="text-foreground-muted">
                  {title === undefined ? scope : messages(title)}
                </Text>
              );
            })}
          </View>
          {action}
        </>
      ) : null}
    </View>
  );
}
