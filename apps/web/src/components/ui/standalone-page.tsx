import type { ReactNode } from "react";

import { APP_DISPLAY_NAME } from "../../branding";
import { AppIcon } from "../BootCard";

export function StandalonePage({ children }: { readonly children: ReactNode }) {
  return (
    // The page owns scrolling because root cannot scroll; safe centering keeps oversized cards top-aligned.
    <div className="flex h-full items-center-safe justify-center overflow-y-auto scrollbar-gutter-both bg-background px-4 py-10 text-foreground sm:px-6">
      <section className="w-full max-w-xl rounded-2xl border border-border/60 bg-card p-6 shadow-xs/5 dark:border-white/8 dark:bg-white/[0.035]">
        {children}
      </section>
    </div>
  );
}

export function StandalonePageHeader({
  context,
  title,
  description,
}: {
  readonly context?: ReactNode;
  readonly title: ReactNode;
  readonly description: ReactNode;
}) {
  return (
    <>
      <div className="flex items-center justify-between gap-3 text-muted-foreground">
        <span className="flex items-center gap-2 text-lg font-medium tracking-tight text-foreground">
          <AppIcon className="size-6 rounded-md" />
          {APP_DISPLAY_NAME}
        </span>
        {context ? <span className="text-sm">{context}</span> : null}
      </div>
      <h1 className="mt-6 text-xl leading-tight font-semibold">{title}</h1>
      <p className="mt-2 text-sm text-muted-foreground">{description}</p>
    </>
  );
}
