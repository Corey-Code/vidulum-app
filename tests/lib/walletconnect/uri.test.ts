import {
  describeInvalidWalletConnectUri,
  isValidWalletConnectUri,
  normalizeWalletConnectUri,
} from '@/lib/walletconnect/uri';

describe('walletconnect uri', () => {
  it('normalizes whitespace and quotes', () => {
    expect(normalizeWalletConnectUri('  "wc:abc"  ')).toBe('wc:abc');
    expect(normalizeWalletConnectUri("'wc:xyz'")).toBe('wc:xyz');
  });

  it('accepts a typical WalletConnect v2 URI shape', () => {
    const uri =
      'wc:1234567890abcdef@2?relay-protocol=irn&symKey=0123456789abcdef0123456789abcdef';
    expect(isValidWalletConnectUri(uri)).toBe(true);
  });

  it('rejects empty, v1, and non-wc strings', () => {
    expect(isValidWalletConnectUri('')).toBe(false);
    expect(isValidWalletConnectUri('https://example.com')).toBe(false);
    expect(isValidWalletConnectUri('wc:legacy@1?bridge=https://bridge.walletconnect.org')).toBe(
      false
    );
  });

  it('describes invalid URIs', () => {
    expect(describeInvalidWalletConnectUri('')).toMatch(/Paste/);
    expect(describeInvalidWalletConnectUri('http://x')).toMatch(/wc:/);
    expect(describeInvalidWalletConnectUri('wc:short@1')).toMatch(/v2/);
  });
});
