/**
 * WalletConnect / Reown WalletKit configuration.
 *
 * Project ID comes from VITE_WALLETCONNECT_PROJECT_ID (see .env.example / README).
 * WalletKit is only the pairing/session/request layer — keys stay in Vidulum's keyring.
 */

export const WALLETCONNECT_METADATA = {
  name: 'Vidulum Wallet',
  description: 'Non-custodial multi-chain wallet for Cosmos, EVM, and Solana',
  url: 'https://vidulum.app',
  icons: ['https://vidulum.app/apple-touch-icon.png'],
} as const;

/** Solana mainnet CAIP-2 chain reference used by WalletConnect. */
export const SOLANA_MAINNET_CAIP2 = 'solana:5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp';

export const COSMOS_WC_METHODS = [
  'cosmos_getAccounts',
  'cosmos_signAmino',
  'cosmos_signDirect',
] as const;

export const EIP155_WC_METHODS = [
  'personal_sign',
  'eth_sign',
  'eth_signTypedData',
  'eth_signTypedData_v4',
  'eth_sendTransaction',
  'eth_accounts',
  'eth_chainId',
  'eth_requestAccounts',
] as const;

export const SOLANA_WC_METHODS = ['solana_signMessage', 'solana_signTransaction'] as const;

export const WC_NAMESPACE_EVENTS = ['chainChanged', 'accountsChanged'] as const;

/**
 * Session request methods that must be answered without a user prompt.
 * dApps (e.g. interchain-kit WCCosmosWallet) call cosmos_getAccounts immediately
 * after session settle; gating them behind a Sign modal drops the connection when
 * the user has already switched back to the dApp tab.
 */
export const WC_AUTO_APPROVE_METHODS = [
  'cosmos_getAccounts',
  'eth_accounts',
  'eth_requestAccounts',
  'eth_chainId',
] as const;

/** Neutral user-facing copy when project ID is unset. Env/setup docs stay in README/.env.example. */
export const MISSING_PROJECT_ID_MESSAGE = 'WalletConnect is currently unavailable.';

/**
 * Read the Reown/WalletConnect Cloud project ID.
 * Injected at build time via Vite `define` (`__VITE_WALLETCONNECT_PROJECT_ID__`);
 * Jest sets the same global to '' in tests/setup.ts.
 */
export function getWalletConnectProjectId(): string {
  try {
    const injected =
      typeof __VITE_WALLETCONNECT_PROJECT_ID__ !== 'undefined'
        ? __VITE_WALLETCONNECT_PROJECT_ID__
        : '';
    if (typeof injected === 'string' && injected.trim()) return injected.trim();
  } catch {
    // ignore
  }
  if (typeof process !== 'undefined' && typeof process.env?.VITE_WALLETCONNECT_PROJECT_ID === 'string') {
    return process.env.VITE_WALLETCONNECT_PROJECT_ID.trim();
  }
  return '';
}

export function isWalletConnectConfigured(): boolean {
  return getWalletConnectProjectId().length > 0;
}
