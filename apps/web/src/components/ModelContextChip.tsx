import type { ModelContextRecord } from "@supaterm/contracts";
import { useGT } from "gt-react";

import { ProviderInstanceIcon } from "./chat/ProviderInstanceIcon";
import { ContextChipShell } from "./contextChipParts";

export function ModelProviderIcon(props: {
  record: Pick<ModelContextRecord, "instanceId" | "driver" | "providerName">;
}) {
  return (
    <ProviderInstanceIcon
      instanceId={props.record.instanceId}
      driverKind={props.record.driver}
      displayName={props.record.providerName}
      className="z-auto"
      monochrome
    />
  );
}

export function ModelContextChip(props: {
  record: Pick<ModelContextRecord, "instanceId" | "label" | "providerName" | "model" | "driver">;
  copyMarkdown?: string | undefined;
}) {
  const gt = useGT();
  const { label, providerName, model } = props.record;
  return (
    <ContextChipShell
      kind="model"
      icon={<ModelProviderIcon record={props.record} />}
      label={label}
      aria-label={gt`Model, ${{ label }}`}
      data-markdown-copy={props.copyMarkdown}
      tooltip={`${providerName} · ${model}`}
    />
  );
}
