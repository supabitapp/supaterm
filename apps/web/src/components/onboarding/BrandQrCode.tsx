import { QrCode } from "@supaterm/shared/qrCode";

const SIZE = 116;
const MARGIN = 4;
const FINDER_SPAN = 7;
const BADGE_RATIO = 0.3;
const ICON_INSET = 0.9;
const APP_ICON_URL = `${import.meta.env.BASE_URL.replace(/\/$/, "")}/icon-192x192.png`;

function buildModulePathData(qrCode: QrCode, badgeStart: number, badgeEnd: number): string {
  const far = qrCode.size - FINDER_SPAN;
  const commands: Array<string> = [];

  for (let y = 0; y < qrCode.size; y += 1) {
    for (let x = 0; x < qrCode.size; x += 1) {
      const inFinder =
        (x < FINDER_SPAN && (y < FINDER_SPAN || y >= far)) || (x >= far && y < FINDER_SPAN);
      const inBadge = x >= badgeStart && x < badgeEnd && y >= badgeStart && y < badgeEnd;
      if (qrCode.getModule(x, y) && !inFinder && !inBadge) {
        commands.push(`M${x} ${y}m.28 .28h.44v.44h-.44z`);
      }
    }
  }

  return commands.join("");
}

export function BrandQrCode({ value, title }: { value: string; title: string }) {
  const qrCode = QrCode.encodeText(value, QrCode.Ecc.HIGH);
  const viewBoxSize = qrCode.size + MARGIN * 2;
  const finderFar = qrCode.size - FINDER_SPAN;
  const badgeSpan = Math.round(qrCode.size * BADGE_RATIO) | 1;
  const badgeStart = (qrCode.size - badgeSpan) / 2;

  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      viewBox={`0 0 ${viewBoxSize} ${viewBoxSize}`}
      width={SIZE}
      height={SIZE}
      role="img"
      aria-label={title}
      className="text-black"
    >
      <title>{title}</title>
      <rect width={viewBoxSize} height={viewBoxSize} rx={MARGIN * 0.8} className="fill-white" />
      <g transform={`translate(${MARGIN} ${MARGIN})`} fill="currentColor">
        <path
          d={buildModulePathData(qrCode, badgeStart, badgeStart + badgeSpan)}
          stroke="currentColor"
          strokeWidth={0.44}
          strokeLinejoin="round"
        />
        {(
          [
            [0, 0],
            [finderFar, 0],
            [0, finderFar],
          ] as const
        ).map(([x, y]) => (
          <g key={`${x}:${y}`}>
            <rect
              x={x + 0.5}
              y={y + 0.5}
              width={6}
              height={6}
              rx={1.8}
              fill="none"
              stroke="currentColor"
              strokeWidth={1}
            />
            <rect x={x + 2} y={y + 2} width={3} height={3} rx={0.9} />
          </g>
        ))}
        <image
          href={APP_ICON_URL}
          x={badgeStart + ICON_INSET}
          y={badgeStart + ICON_INSET}
          width={badgeSpan - ICON_INSET * 2}
          height={badgeSpan - ICON_INSET * 2}
        />
      </g>
    </svg>
  );
}
