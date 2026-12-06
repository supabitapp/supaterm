import { Link } from "@tanstack/react-router";
import { T } from "gt-react";
import type { ComponentProps } from "react";

import {
  readUsagePagePreferences,
  saveUsagePagePreferences,
  type UsagePagePreferences,
} from "../usage/usagePagePreferences";
import { Button } from "../ui/button";

/** A link to the Usage page that opens it on `metric`, as choosing that tab there would. */
export function HomeUsageLink({
  metric,
  ...props
}: Omit<ComponentProps<typeof Link>, "to" | "onClick"> & {
  readonly metric: UsagePagePreferences["metric"];
}) {
  return (
    <Link
      to="/usage"
      onClick={() => saveUsagePagePreferences({ ...readUsagePagePreferences(), metric })}
      {...props}
    />
  );
}

export function OpenUsageButton({ metric }: { readonly metric: UsagePagePreferences["metric"] }) {
  return (
    <Button size="xs" variant="outline" render={<HomeUsageLink metric={metric} />}>
      <T>Open Usage</T>
    </Button>
  );
}
