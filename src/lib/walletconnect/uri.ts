/**
 * WalletConnect URI helpers (wc: pairing strings).
 */

const WC_URI_PREFIX = /^wc:/i;

/**
 * Normalize pasted text: trim whitespace and surrounding quotes.
 */
export function normalizeWalletConnectUri(input: string): string {
  return input.trim().replace(/^['"]|['"]$/g, '');
}

/**
 * Basic structural validation for a WalletConnect v2 URI.
 * Does not hit the network — only checks shape before pair().
 */
export function isValidWalletConnectUri(input: string): boolean {
  const uri = normalizeWalletConnectUri(input);
  if (!WC_URI_PREFIX.test(uri)) return false;
  // v2 URIs include @2 and a relay-protocol / symKey query segment
  if (!uri.includes('@2')) return false;
  if (!uri.includes('relay-protocol=') && !uri.includes('symKey=')) {
    // Some valid URIs encode params differently; require at least one query param
    if (!uri.includes('?')) return false;
  }
  return uri.length > 20;
}

export function describeInvalidWalletConnectUri(input: string): string {
  const uri = normalizeWalletConnectUri(input);
  if (!uri) return 'Paste a WalletConnect URI from the dApp (starts with wc:).';
  if (!WC_URI_PREFIX.test(uri)) return 'URI must start with wc:';
  if (!uri.includes('@2')) return 'Only WalletConnect v2 URIs (@2) are supported.';
  return 'URI does not look like a valid WalletConnect pairing link.';
}
