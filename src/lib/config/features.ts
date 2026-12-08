/**
 * Feature Flags Configuration
 *
 * Control which features are enabled in the extension.
 * This allows for gradual rollout and easy feature toggling.
 */

import browser from 'webextension-polyfill';

export const FEATURES = {
  /**
   * @deprecated Stub removed — real WalletConnect uses VITE_WALLETCONNECT_PROJECT_ID
   * and Settings → WalletConnect (URI pairing). Kept false for inject defaults.
   */
  WALLET_CONNECT: false,

  /**
   * Auto-open popup on approval requests
   * When enabled, the extension popup opens automatically when approval is needed
   */
  AUTO_OPEN_POPUP: true,

  /**
   * Human-readable transaction display
   * Parse and show transaction summaries instead of raw data
   */
  TX_TRANSLATION: true,

  /**
   * Developer mode logging
   * Enables console output for debugging; disabled by default.
   */
  DEVELOPER_MODE: false,
};

/**
 * Check if a feature is enabled
 */
export function isFeatureEnabled(feature: keyof typeof FEATURES): boolean {
  return FEATURES[feature] ?? false;
}

/**
 * Check if a feature is enabled based on user settings
 * Falls back to default FEATURES value if not configured
 */
export async function isFeatureEnabledWithSettings(
  feature: keyof typeof FEATURES
): Promise<boolean> {
  try {
    const result = await browser.storage.local.get('vidulum_settings');
    const settings = result.vidulum_settings || {};
    const featureSettings = settings.features || {};

    // Return user setting if exists, otherwise default
    return featureSettings[feature] ?? FEATURES[feature] ?? false;
  } catch {
    // If storage access fails, use default
    return FEATURES[feature] ?? false;
  }
}

/**
 * Get all enabled features
 */
export function getEnabledFeatures(): string[] {
  return Object.entries(FEATURES)
    .filter(([, enabled]) => enabled)
    .map(([name]) => name);
}
