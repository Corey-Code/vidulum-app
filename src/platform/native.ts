/**
 * Capacitor / native-shell helpers.
 * Safe to import from web + extension builds: Capacitor APIs no-op / return false off-native.
 */

import { Capacitor } from '@capacitor/core';

/** True when running inside the Capacitor Android/iOS shell (not browser or extension). */
export function isNativePlatform(): boolean {
  try {
    return Capacitor.isNativePlatform();
  } catch {
    return false;
  }
}

export function getNativePlatform(): string {
  try {
    return Capacitor.getPlatform();
  } catch {
    return 'web';
  }
}

export function isNativeAndroid(): boolean {
  return isNativePlatform() && getNativePlatform() === 'android';
}
