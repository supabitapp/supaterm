import { useState } from "react";

import { lazyPanel } from "~/lib/lazyPanel";
import { FileSurfaceLoading } from "./fileSurfaceChrome";

const BinaryViewer = lazyPanel(() => import("./BinaryViewer"), <FileSurfaceLoading />);

export function BinaryFilePreview(props: {
  readonly src: string;
  readonly name: string;
  readonly kind: "archive" | "sqlite";
  readonly onRetry?: () => void;
  readonly onLoad?: () => void;
}) {
  const [loadAnyway, setLoadAnyway] = useState(false);
  return (
    <BinaryViewer
      key={JSON.stringify([props.src, loadAnyway])}
      {...props}
      allowLargeFile={loadAnyway}
      onLoadAnyway={() => setLoadAnyway(true)}
    />
  );
}
