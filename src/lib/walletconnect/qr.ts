/**
 * Decode WalletConnect pairing URIs from QR image payloads (jsQR + optional BarcodeDetector).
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
  camera_cancelled: 'Camera capture was cancelled.',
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
 * Locate and decode a QR code from raw image pixels (single attempt at current size).
 */
export function decodeQrTextFromImageData(imageData: ImageData): string | null {
  const result = jsQR(imageData.data, imageData.width, imageData.height, {
    inversionAttempts: 'attemptBoth',
  });
  return result?.data ?? null;
}

function scaleImageData(imageData: ImageData, maxEdge: number): ImageData {
  const { width, height } = imageData;
  const longest = Math.max(width, height);
  if (longest <= maxEdge) return imageData;

  const scale = maxEdge / longest;
  const tw = Math.max(1, Math.round(width * scale));
  const th = Math.max(1, Math.round(height * scale));
  const src = document.createElement('canvas');
  src.width = width;
  src.height = height;
  const sctx = src.getContext('2d', { willReadFrequently: true });
  if (!sctx) return imageData;
  sctx.putImageData(imageData, 0, 0);

  const dst = document.createElement('canvas');
  dst.width = tw;
  dst.height = th;
  const dctx = dst.getContext('2d', { willReadFrequently: true });
  if (!dctx) return imageData;
  dctx.imageSmoothingEnabled = true;
  dctx.imageSmoothingQuality = 'high';
  dctx.drawImage(src, 0, 0, tw, th);
  return dctx.getImageData(0, 0, tw, th);
}

/**
 * Try BarcodeDetector when available (Chromium / Android WebView), then jsQR
 * at several downscaled sizes for large camera photos.
 */
export async function decodeQrTextFromImageDataWithRetries(
  imageData: ImageData
): Promise<string | null> {
  // Prefer platform BarcodeDetector when present (handles EXIF-oriented bitmaps better
  // when fed via createImageBitmap, but we only have ImageData here — still try).
  try {
    const Detector = (
      globalThis as {
        BarcodeDetector?: new (opts?: { formats?: string[] }) => {
          detect: (source: ImageBitmapSource) => Promise<Array<{ rawValue?: string }>>;
        };
      }
    ).BarcodeDetector;
    if (typeof Detector === 'function') {
      const detector = new Detector({ formats: ['qr_code'] });
      const canvas = document.createElement('canvas');
      canvas.width = imageData.width;
      canvas.height = imageData.height;
      const ctx = canvas.getContext('2d', { willReadFrequently: true });
      if (ctx) {
        ctx.putImageData(imageData, 0, 0);
        const codes = await detector.detect(canvas);
        const raw = codes?.[0]?.rawValue;
        if (raw) return raw;
      }
    }
  } catch {
    // Fall through to jsQR.
  }

  const maxEdges = [1600, 1200, 800, 600, 400];
  const seen = new Set<string>();
  for (const edge of maxEdges) {
    const scaled = scaleImageData(imageData, edge);
    const key = `${scaled.width}x${scaled.height}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const text = decodeQrTextFromImageData(scaled);
    if (text) return text;
  }

  // Final attempt at original size (small images skip scale loop early).
  return decodeQrTextFromImageData(imageData);
}

/**
 * Decode image pixels and validate as a WalletConnect pairing URI.
 */
export function walletConnectUriFromImageData(imageData: ImageData): WcQrDecodeResult {
  return walletConnectUriFromDecodedText(decodeQrTextFromImageData(imageData));
}

/**
 * Async decode with downscaling / BarcodeDetector retries (preferred for camera photos).
 */
export async function walletConnectUriFromImageDataAsync(
  imageData: ImageData
): Promise<WcQrDecodeResult> {
  const text = await decodeQrTextFromImageDataWithRetries(imageData);
  return walletConnectUriFromDecodedText(text);
}

/**
 * Decode → validate → pair. Used by Settings QR flows and unit-tested end-to-end
 * with a mocked pair function.
 */
export async function pairWalletConnectFromImageData(
  imageData: ImageData,
  pair: (uri: string) => Promise<void>
): Promise<WcQrDecodeResult> {
  const decoded = await walletConnectUriFromImageDataAsync(imageData);
  if (!decoded.ok) return decoded;
  await pair(decoded.uri);
  return decoded;
}
