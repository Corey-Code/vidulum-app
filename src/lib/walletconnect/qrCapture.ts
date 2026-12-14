/**
 * Capture helpers for WalletConnect QR pairing (screen / camera / image files).
 */

import {
  WC_QR_MESSAGES,
  walletConnectUriFromImageData,
  walletConnectUriFromImageDataAsync,
  type WcQrDecodeResult,
} from './qr';

export type WcQrCaptureError = {
  ok: false;
  reason: 'capture' | 'permission' | 'image';
  message: string;
};

export type WcQrScanResult = WcQrDecodeResult | WcQrCaptureError;

function isPermissionDenied(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const name = 'name' in err ? String((err as { name?: string }).name) : '';
  return (
    name === 'NotAllowedError' ||
    name === 'PermissionDeniedError' ||
    name === 'SecurityError'
  );
}

function createCanvas(width: number, height: number): HTMLCanvasElement {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  return canvas;
}

function canvasToImageData(canvas: HTMLCanvasElement): ImageData {
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) {
    throw new Error(WC_QR_MESSAGES.capture_failed);
  }
  return ctx.getImageData(0, 0, canvas.width, canvas.height);
}

/**
 * Draw an HTMLImageElement / video frame onto a canvas and read pixels.
 */
export function imageDataFromDrawable(
  source: CanvasImageSource,
  width: number,
  height: number
): ImageData {
  if (width <= 0 || height <= 0) {
    throw new Error(WC_QR_MESSAGES.capture_failed);
  }
  const canvas = createCanvas(width, height);
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) {
    throw new Error(WC_QR_MESSAGES.capture_failed);
  }
  ctx.drawImage(source, 0, 0, width, height);
  return canvasToImageData(canvas);
}

export function imageDataFromVideoFrame(video: HTMLVideoElement): ImageData {
  const width = video.videoWidth || video.clientWidth;
  const height = video.videoHeight || video.clientHeight;
  return imageDataFromDrawable(video, width, height);
}

async function loadImageElement(src: string): Promise<HTMLImageElement> {
  const image = new Image();
  image.decoding = 'async';
  // Object URLs / data URLs are same-origin; avoid anonymous CORS unless needed.
  await new Promise<void>((resolve, reject) => {
    image.onload = () => resolve();
    image.onerror = () => reject(new Error(WC_QR_MESSAGES.image_load_failed));
    image.src = src;
  });
  return image;
}

export async function imageDataFromBlob(blob: Blob): Promise<ImageData> {
  const objectUrl = URL.createObjectURL(blob);
  try {
    const image = await loadImageElement(objectUrl);
    return imageDataFromDrawable(image, image.naturalWidth, image.naturalHeight);
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}

export async function imageDataFromDataUrl(dataUrl: string): Promise<ImageData> {
  const image = await loadImageElement(dataUrl);
  return imageDataFromDrawable(image, image.naturalWidth, image.naturalHeight);
}

export async function imageDataFromFile(file: File): Promise<ImageData> {
  return imageDataFromBlob(file);
}

type CaptureVisibleTabFn = (
  windowId: number | undefined,
  options: { format: string },
  callback?: (dataUrl: string) => void
) => Promise<string> | void;

/**
 * Extension-friendly capture of the active browser tab (popup-safe).
 * Returns null when the tabs API is unavailable or capture fails.
 */
export async function tryCaptureActiveTabImageData(): Promise<ImageData | null> {
  try {
    const chromeApi = (globalThis as { chrome?: { tabs?: { captureVisibleTab?: CaptureVisibleTabFn }; runtime?: { lastError?: { message?: string } } } }).chrome;
    const captureVisibleTab = chromeApi?.tabs?.captureVisibleTab;
    if (!captureVisibleTab) return null;

    const dataUrl = await new Promise<string>((resolve, reject) => {
      let settled = false;
      const finish = (value: string) => {
        if (settled) return;
        settled = true;
        resolve(value);
      };
      const fail = (err: unknown) => {
        if (settled) return;
        settled = true;
        reject(err);
      };

      try {
        const maybePromise = captureVisibleTab(undefined, { format: 'png' }, (result) => {
          const lastError = chromeApi?.runtime?.lastError;
          if (lastError) {
            fail(new Error(lastError.message || WC_QR_MESSAGES.capture_failed));
            return;
          }
          finish(result);
        });

        if (maybePromise && typeof (maybePromise as Promise<string>).then === 'function') {
          void (maybePromise as Promise<string>).then(finish, fail);
        }
      } catch (err) {
        fail(err);
      }
    });

    if (!dataUrl || typeof dataUrl !== 'string') return null;
    return await imageDataFromDataUrl(dataUrl);
  } catch {
    return null;
  }
}

function waitForVideoFrame(video: HTMLVideoElement): Promise<void> {
  if (video.videoWidth > 0 && video.videoHeight > 0) {
    return Promise.resolve();
  }
  return new Promise((resolve, reject) => {
    const onReady = () => {
      cleanup();
      resolve();
    };
    const onError = () => {
      cleanup();
      reject(new Error(WC_QR_MESSAGES.capture_failed));
    };
    const cleanup = () => {
      video.removeEventListener('loadeddata', onReady);
      video.removeEventListener('error', onError);
    };
    video.addEventListener('loadeddata', onReady);
    video.addEventListener('error', onError);
  });
}

/**
 * Capture one frame via getDisplayMedia (web app / fallback when tab capture is unavailable).
 */
export async function captureDisplayMediaImageData(): Promise<ImageData> {
  if (!navigator.mediaDevices?.getDisplayMedia) {
    throw new Error(WC_QR_MESSAGES.screen_denied);
  }

  const stream = await navigator.mediaDevices.getDisplayMedia({
    video: true,
    audio: false,
  });

  const video = document.createElement('video');
  video.muted = true;
  video.playsInline = true;
  video.srcObject = stream;

  try {
    await video.play();
    await waitForVideoFrame(video);
    // Allow the first frame to paint
    await new Promise((r) => requestAnimationFrame(() => r(undefined)));
    return imageDataFromVideoFrame(video);
  } finally {
    stream.getTracks().forEach((track) => track.stop());
    video.srcObject = null;
  }
}

/**
 * Scan the screen for a WalletConnect QR: prefer active-tab capture in the
 * extension popup, otherwise use getDisplayMedia.
 */
export async function scanWalletConnectQrFromScreen(): Promise<WcQrScanResult> {
  try {
    const fromTab = await tryCaptureActiveTabImageData();
    if (fromTab) {
      return walletConnectUriFromImageData(fromTab);
    }
    const fromDisplay = await captureDisplayMediaImageData();
    return walletConnectUriFromImageData(fromDisplay);
  } catch (err) {
    if (isPermissionDenied(err)) {
      return { ok: false, reason: 'permission', message: WC_QR_MESSAGES.screen_denied };
    }
    return {
      ok: false,
      reason: 'capture',
      message: err instanceof Error ? err.message : WC_QR_MESSAGES.capture_failed,
    };
  }
}

export async function scanWalletConnectQrFromFile(file: File): Promise<WcQrScanResult> {
  try {
    const imageData = await imageDataFromFile(file);
    return walletConnectUriFromImageDataAsync(imageData);
  } catch (err) {
    return {
      ok: false,
      reason: 'image',
      message: err instanceof Error ? err.message : WC_QR_MESSAGES.image_load_failed,
    };
  }
}

export async function scanWalletConnectQrFromClipboardImage(
  clipboardData: DataTransfer | null
): Promise<WcQrScanResult | null> {
  if (!clipboardData) return null;
  const items = Array.from(clipboardData.items || []);
  const imageItem = items.find((item) => item.type.startsWith('image/'));
  if (!imageItem) return null;
  const file = imageItem.getAsFile();
  if (!file) {
    return { ok: false, reason: 'image', message: WC_QR_MESSAGES.image_load_failed };
  }
  return scanWalletConnectQrFromFile(file);
}

export async function startCameraStream(): Promise<MediaStream> {
  if (!navigator.mediaDevices?.getUserMedia) {
    throw Object.assign(new Error(WC_QR_MESSAGES.camera_denied), { name: 'NotAllowedError' });
  }
  try {
    return await navigator.mediaDevices.getUserMedia({
      audio: false,
      video: {
        facingMode: { ideal: 'environment' },
        width: { ideal: 1280 },
        height: { ideal: 720 },
      },
    });
  } catch (err) {
    if (isPermissionDenied(err)) {
      throw Object.assign(new Error(WC_QR_MESSAGES.camera_denied), {
        name: 'NotAllowedError',
      });
    }
    throw err instanceof Error ? err : new Error(WC_QR_MESSAGES.camera_denied);
  }
}

export function stopMediaStream(stream: MediaStream | null | undefined): void {
  if (!stream) return;
  stream.getTracks().forEach((track) => track.stop());
}

export function scanWalletConnectQrFromVideo(video: HTMLVideoElement): WcQrDecodeResult {
  return walletConnectUriFromImageData(imageDataFromVideoFrame(video));
}

export function describeCameraError(err: unknown): string {
  if (isPermissionDenied(err)) return WC_QR_MESSAGES.camera_denied;
  if (err instanceof Error && err.message) return err.message;
  return WC_QR_MESSAGES.camera_denied;
}
