import type { OfficePreviewKind } from "@supaterm/shared/filePreview";
import { lazy, Suspense, useState } from "react";

import { FileSurfaceLoading } from "./fileSurfaceChrome";

const OfficeViewer = lazy(() => import("./OfficeViewer"));

export function OfficeFilePreview(props: {
  readonly src: string;
  readonly name: string;
  readonly kind: OfficePreviewKind;
  readonly sizeBytes?: number;
  readonly onLoad?: () => void;
}) {
  const [loadAnyway, setLoadAnyway] = useState(false);
  return (
    <Suspense fallback={<FileSurfaceLoading />}>
      <OfficeViewer
        key={JSON.stringify([props.src, props.kind, props.sizeBytes, loadAnyway])}
        {...props}
        allowLargeFile={loadAnyway}
        onLoadAnyway={() => setLoadAnyway(true)}
      />
    </Suspense>
  );
}
