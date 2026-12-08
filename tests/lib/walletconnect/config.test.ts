/**
 * Project ID gating — import.meta.env is not set in Jest by default.
 */

describe('walletconnect config', () => {
  const originalEnv = process.env;

  afterEach(() => {
    process.env = originalEnv;
    jest.resetModules();
  });

  it('reports missing project ID when unset', async () => {
    jest.resetModules();
    // Simulate Vite env via a stub module path: re-read config after mocking import.meta is hard
    // in ts-jest, so we exercise the exported helpers through a lightweight re-implementation check
    // by importing and verifying defaults when VITE_ var is empty on import.meta.env.
    const { getWalletConnectProjectId, isWalletConnectConfigured, MISSING_PROJECT_ID_MESSAGE } =
      await import('@/lib/walletconnect/config');

    expect(MISSING_PROJECT_ID_MESSAGE).toBe('WalletConnect is currently unavailable.');
    expect(MISSING_PROJECT_ID_MESSAGE).not.toMatch(/VITE_|rebuild|Reown Cloud|environment/i);
    // In Jest, the WalletConnect project ID global is typically empty
    expect(getWalletConnectProjectId()).toBe('');
    expect(isWalletConnectConfigured()).toBe(false);
  });
});
