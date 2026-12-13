import { memo } from "react";
import { QrCode } from "@supaterm/shared/qrCode";

type QrCodeData = ReturnType<typeof QrCode.encodeText>;

type QRCodeSvgProps = {
  value: string;
  size?: number;
  marginSize?: number;
  title?: string;
  className?: string;
  foregroundColor?: string;
  backgroundColor?: string;
} & ({ variant?: "plain"; level?: "L" | "M" | "Q" | "H" } | { variant: "brand" });

const ERROR_CORRECTION_LEVELS = {
  L: QrCode.Ecc.LOW,
  M: QrCode.Ecc.MEDIUM,
  Q: QrCode.Ecc.QUARTILE,
  H: QrCode.Ecc.HIGH,
} as const;

const APP_ICON_URL = `${import.meta.env.BASE_URL}icon-192x192.png`;
const FINDER_SPAN = 7;
const BRAND_BADGE_RATIO = 0.3;

function buildQrPathData(qrCode: QrCodeData, marginSize: number): string {
  const commands: Array<string> = [];

  for (let y = 0; y < qrCode.size; y += 1) {
    let runStart = -1;

    for (let x = 0; x <= qrCode.size; x += 1) {
      const isDark = x < qrCode.size && qrCode.getModule(x, y);

      if (isDark) {
        if (runStart === -1) {
          runStart = x;
        }
        continue;
      }

      if (runStart === -1) {
        continue;
      }

      commands.push(
        `M${runStart + marginSize} ${y + marginSize}h${x - runStart}v1H${runStart + marginSize}z`,
      );
      runStart = -1;
    }
  }

  return commands.join("");
}

function finderOrigins(qrSize: number): ReadonlyArray<readonly [number, number]> {
  const far = qrSize - FINDER_SPAN;
  return [
    [0, 0],
    [far, 0],
    [0, far],
  ];
}

function isFinderModule(qrSize: number, x: number, y: number): boolean {
  const far = qrSize - FINDER_SPAN;
  return (
    (x < FINDER_SPAN && y < FINDER_SPAN) ||
    (x >= far && y < FINDER_SPAN) ||
    (x < FINDER_SPAN && y >= far)
  );
}

function brandBadgeBounds(qrSize: number) {
  const span = Math.round(qrSize * BRAND_BADGE_RATIO) | 1;
  const start = (qrSize - span) / 2;
  return { start, end: start + span, span };
}

function buildBrandModulePathData(
  qrCode: QrCodeData,
  marginSize: number,
  badge: ReturnType<typeof brandBadgeBounds>,
): string {
  const commands: Array<string> = [];

  for (let y = 0; y < qrCode.size; y += 1) {
    const inBadgeRow = y >= badge.start && y < badge.end;
    for (let x = 0; x < qrCode.size; x += 1) {
      if (
        !qrCode.getModule(x, y) ||
        isFinderModule(qrCode.size, x, y) ||
        (inBadgeRow && x >= badge.start && x < badge.end)
      ) {
        continue;
      }
      commands.push(`M${x + marginSize} ${y + marginSize}m.28 .28h.44v.44h-.44z`);
    }
  }

  return commands.join("");
}

export const QRCodeSvg = memo(function QRCodeSvg(props: QRCodeSvgProps) {
  const {
    value,
    size = 128,
    marginSize = 0,
    title,
    className,
    foregroundColor = "#000",
    backgroundColor = "#fff",
  } = props;
  const brand = props.variant === "brand";
  const qrCode = QrCode.encodeText(
    value,
    brand ? QrCode.Ecc.HIGH : ERROR_CORRECTION_LEVELS[props.level ?? "L"],
  );
  const viewBoxSize = qrCode.size + marginSize * 2;
  const badge = brandBadgeBounds(qrCode.size);
  const iconInset = 0.9;

  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      viewBox={`0 0 ${viewBoxSize} ${viewBoxSize}`}
      width={size}
      height={size}
      shapeRendering={brand ? undefined : "crispEdges"}
      role={title ? "img" : undefined}
      aria-label={title}
      className={className}
    >
      {title ? <title>{title}</title> : null}
      {brand ? (
        <>
          <rect
            width={viewBoxSize}
            height={viewBoxSize}
            rx={marginSize * 0.8}
            fill={backgroundColor}
          />
          <path
            d={buildBrandModulePathData(qrCode, marginSize, badge)}
            fill={foregroundColor}
            stroke={foregroundColor}
            strokeWidth={0.44}
            strokeLinejoin="round"
          />
          {finderOrigins(qrCode.size).map(([x, y]) => (
            <g key={`${x}:${y}`}>
              <rect
                x={x + marginSize + 0.5}
                y={y + marginSize + 0.5}
                width={6}
                height={6}
                rx={1.8}
                fill="none"
                stroke={foregroundColor}
                strokeWidth={1}
              />
              <rect
                x={x + marginSize + 2}
                y={y + marginSize + 2}
                width={3}
                height={3}
                rx={0.9}
                fill={foregroundColor}
              />
            </g>
          ))}
          <image
            href={APP_ICON_URL}
            x={badge.start + marginSize + iconInset}
            y={badge.start + marginSize + iconInset}
            width={badge.span - iconInset * 2}
            height={badge.span - iconInset * 2}
          />
        </>
      ) : (
        <>
          <rect width={viewBoxSize} height={viewBoxSize} fill={backgroundColor} />
          <path d={buildQrPathData(qrCode, marginSize)} fill={foregroundColor} />
        </>
      )}
    </svg>
  );
});
