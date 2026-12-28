import React, { useMemo } from 'react';
import Svg, { Path, Rect } from 'react-native-svg';
import { joinQr } from '@workspace/card-draw-setup';

type Props = {
  /** The link the code opens. */
  url: string;
  /** Width and height on screen. */
  size: number;
  /** What the code is, for people who cannot see it. */
  label: string;
};

/**
 * A QR code for a join link, worked out on the device. The link — and the
 * room code in it — is never sent anywhere to be drawn.
 */
export function JoinQr({ url, size, label }: Props) {
  const qr = useMemo(() => joinQr(url), [url]);
  return (
    <Svg
      accessible
      accessibilityRole="image"
      accessibilityLabel={label}
      viewBox={`0 0 ${qr.size} ${qr.size}`}
      width={size}
      height={size}
    >
      <Rect width={qr.size} height={qr.size} fill="#ffffff" />
      <Path d={qr.path} fill="#000000" />
    </Svg>
  );
}
