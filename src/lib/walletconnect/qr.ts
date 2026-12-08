/**
 * Decode WalletConnect pairing URIs from QR image payloads (jsQR).
 */

import jsQR from 'jsqr';
import {
  describeInvalidWalletConnectUri,
  isValidWalletConnectUri,
  normalizeWalletConnectUri,
} from './uri';

export type WcQrDecodeFailureReason = 'no_qr' | 'not_wc' | 'invalid_wc';

export type WcQrDecodeResult =
  | { ok: true; uri: string }
  | { ok: false; reason: WcQrDecodeFailureReason; message: string };

export const WC_QR_MESSAGES = {
  no_qr: 'No QR code found in the image.',
  not_wc: 'QR code found, but it is not a WalletConnect URI.',
  screen_denied: 'Screen capture was blocked or unavailable.',
  camera_denied: 'Camera access was blocked or unavailable.',
  capture_failed: 'Could not capture an image to scan.',
  image_load_failed: 'Could not read that image.',
} as const;

/**
 * Map a raw QR payload string to a validated WalletConnect v2 URI.
 */
export function walletConnectUriFromDecodedText(
  decodedText: string | null | undefined
): WcQrDecodeResult {
  if (decodedText == null || !String(decodedText).trim()) {
    return { ok: false, reason: 'no_qr', message: WC_QR_MESSAGES.no_qr };
  }

  const normalized = normalizeWalletConnectUri(String(decodedText));
  if (!/^wc:/i.test(normalized)) {
    return { ok: false, reason: 'not_wc', message: WC_QR_MESSAGES.not_wc };
  }

  if (!isValidWalletConnectUri(normalized)) {
    return {
      ok: false,
      reason: 'invalid_wc',
      message: describeInvalidWalletConnectUri(normalized),
    };
  }

  return { ok: true, uri: normalized };
}

/**
 * Locate and decode a QR code from raw image pixels.
 */
export function decodeQrTextFromImageData(imageData: ImageData): string | null {
  const result = jsQR(imageData.data, imageData.width, imageData.height, {
    inversionAttempts: 'attemptBoth',
  });
  return result?.data ?? null;
}

/**
 * Decode image pixels and validate as a WalletConnect pairing URI.
 */
export function walletConnectUriFromImageData(imageData: ImageData): WcQrDecodeResult {
  return walletConnectUriFromDecodedText(decodeQrTextFromImageData(imageData));
}

/**
 * Decode → validate → pair. Used by Settings QR flows and unit-tested end-to-end
 * with a mocked pair function.
 */
export async function pairWalletConnectFromImageData(
  imageData: ImageData,
  pair: (uri: string) => Promise<void>
): Promise<WcQrDecodeResult> {
  const decoded = walletConnectUriFromImageData(imageData);
  if (!decoded.ok) return decoded;
  await pair(decoded.uri);
  return decoded;
}
