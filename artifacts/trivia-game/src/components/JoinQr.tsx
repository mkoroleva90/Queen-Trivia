import { useMemo } from "react";
import { joinQr } from "@workspace/card-draw-setup";

type Props = {
  /** The link the code opens. */
  url: string;
  /** Width and height on screen, in pixels. */
  size: number;
  /** What the code is, for people who cannot see it. */
  label: string;
};

/**
 * A QR code for a join link, worked out in the browser. The link — and the
 * room code in it — is never sent anywhere to be drawn.
 */
export function JoinQr({ url, size, label }: Props) {
  const qr = useMemo(() => joinQr(url), [url]);
  return (
    <svg
      role="img"
      aria-label={label}
      viewBox={`0 0 ${qr.size} ${qr.size}`}
      width={size}
      height={size}
      shapeRendering="crispEdges"
    >
      <rect width={qr.size} height={qr.size} fill="#ffffff" />
      <path d={qr.path} fill="#000000" />
    </svg>
  );
}
