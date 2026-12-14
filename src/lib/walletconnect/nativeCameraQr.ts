/**
 * Native (Capacitor) WalletConnect QR capture via the system camera / gallery.
 * Uses @capacitor/camera to launch the device camera app (not an in-WebView scanner),
 * then decodes the photo with jsQR / BarcodeDetector.
 */

import { Camera, CameraResultType, CameraSource, type Photo } from '@capacitor/camera';
import {
  WC_QR_MESSAGES,
  walletConnectUriFromImageDataAsync,
  type WcQrDecodeResult,
} from './qr';
import {
  imageDataFromDataUrl,
  imageDataFromBlob,
  type WcQrScanResult,
} from './qrCapture';

function isUserCancelled(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const message = 'message' in err ? String((err as { message?: string }).message) : '';
  const code = 'code' in err ? String((err as { code?: string }).code) : '';
  return (
    /cancel/i.test(message) ||
    code === 'User cancelled photos app' ||
    code === 'ERROR_USER_CANCELLED' ||
    message.includes('User cancelled')
  );
}

function isPermissionDenied(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const message = 'message' in err ? String((err as { message?: string }).message) : '';
  const code = 'code' in err ? String((err as { code?: string }).code) : '';
  return (
    /permission|denied|restricted/i.test(message) ||
    /permission/i.test(code) ||
    code === 'Camera access denied' ||
    code === 'Photos access denied'
  );
}

async function imageDataFromPhoto(photo: Photo): Promise<ImageData> {
  if (photo.dataUrl) {
    return imageDataFromDataUrl(photo.dataUrl);
  }
  if (photo.base64String) {
    const mime = photo.format === 'png' ? 'image/png' : 'image/jpeg';
    return imageDataFromDataUrl(`data:${mime};base64,${photo.base64String}`);
  }
  if (photo.webPath) {
    const res = await fetch(photo.webPath);
    if (!res.ok) throw new Error(WC_QR_MESSAGES.image_load_failed);
    const blob = await res.blob();
    return imageDataFromBlob(blob);
  }
  throw new Error(WC_QR_MESSAGES.image_load_failed);
}

async function decodePhoto(photo: Photo): Promise<WcQrDecodeResult> {
  const imageData = await imageDataFromPhoto(photo);
  return walletConnectUriFromImageDataAsync(imageData);
}

async function captureAndDecode(source: CameraSource): Promise<WcQrScanResult> {
  try {
    // Request permission up-front for clearer denial messaging.
    if (source === CameraSource.Camera) {
      const perm = await Camera.checkPermissions();
      if (perm.camera !== 'granted' && perm.camera !== 'limited') {
        const req = await Camera.requestPermissions({ permissions: ['camera'] });
        if (req.camera !== 'granted' && req.camera !== 'limited') {
          return {
            ok: false,
            reason: 'permission',
            message: WC_QR_MESSAGES.camera_denied,
          };
        }
      }
    } else {
      const perm = await Camera.checkPermissions();
      if (perm.photos !== 'granted' && perm.photos !== 'limited') {
        const req = await Camera.requestPermissions({ permissions: ['photos'] });
        if (req.photos !== 'granted' && req.photos !== 'limited') {
          return {
            ok: false,
            reason: 'permission',
            message: 'Photo library access was blocked. You can still paste a wc: URI.',
          };
        }
      }
    }

    const photo = await Camera.getPhoto({
      quality: 90,
      allowEditing: false,
      resultType: CameraResultType.DataUrl,
      source,
      // Cap resolution so EXIF-rotated multi-megapixel shots stay decodeable.
      width: 1600,
      correctOrientation: true,
      saveToGallery: false,
      promptLabelHeader: 'WalletConnect QR',
      promptLabelPhoto: 'From gallery',
      promptLabelPicture: 'Take photo',
      promptLabelCancel: 'Cancel',
    });

    return await decodePhoto(photo);
  } catch (err) {
    if (isUserCancelled(err)) {
      return {
        ok: false,
        reason: 'capture',
        message: WC_QR_MESSAGES.camera_cancelled,
      };
    }
    if (isPermissionDenied(err)) {
      return {
        ok: false,
        reason: 'permission',
        message: WC_QR_MESSAGES.camera_denied,
      };
    }
    return {
      ok: false,
      reason: 'capture',
      message: err instanceof Error ? err.message : WC_QR_MESSAGES.capture_failed,
    };
  }
}

/** Launch the native camera app, photograph a QR, decode to wc: URI. */
export async function scanWalletConnectQrFromNativeCamera(): Promise<WcQrScanResult> {
  return captureAndDecode(CameraSource.Camera);
}

/** Pick an existing photo from the gallery and decode a WC QR. */
export async function scanWalletConnectQrFromNativeGallery(): Promise<WcQrScanResult> {
  return captureAndDecode(CameraSource.Photos);
}
