/**
 * UTXO Network Configurations
 *
 * All UTXO-based network definitions (Bitcoin, Zcash, Flux, Ravencoin, etc.).
 * Endpoints are listed in order of preference for failover.
 */

import { BitcoinNetworkConfig } from './types';

// ============================================================================
// Bitcoin
// ============================================================================

// Bitcoin Mainnet
export const BITCOIN_MAINNET: BitcoinNetworkConfig = {
  id: 'bitcoin-mainnet',
  name: 'Bitcoin',
  type: 'bitcoin',
  enabled: true,
  symbol: 'BTC',
  decimals: 8,
  coinType: 0, // BIP44 coin type for Bitcoin
  network: 'mainnet',
  apiUrls: [
    'https://blockstream.info/api',
    'https://mempool.space/api',
  ],
  addressType: 'p2wpkh', // Native SegWit (bc1...)
  addressPrefix: {
    pubKeyHash: 0x00,
    scriptHash: 0x05,
    bech32: 'bc',
  },
  explorerUrl: 'https://blockstream.info',
  explorerAccountPath: '/address/{address}',
  explorerTxPath: '/tx/{txHash}',
};

// Bitcoin Testnet
export const BITCOIN_TESTNET: BitcoinNetworkConfig = {
  id: 'bitcoin-testnet',
  name: 'Bitcoin Testnet',
  type: 'bitcoin',
  enabled: false, // Testnets disabled by default
  symbol: 'tBTC',
  decimals: 8,
  coinType: 1, // BIP44 coin type for Bitcoin testnet
  network: 'testnet',
  apiUrls: [
    'https://blockstream.info/testnet/api',
    'https://mempool.space/testnet/api',
  ],
  addressType: 'p2wpkh',
  addressPrefix: {
    pubKeyHash: 0x6f,
    scriptHash: 0xc4,
    bech32: 'tb',
  },
  explorerUrl: 'https://blockstream.info/testnet',
  explorerAccountPath: '/address/{address}',
  explorerTxPath: '/tx/{txHash}',
};

// ============================================================================
// Zcash
// ============================================================================

// Zcash Mainnet
export const ZCASH_MAINNET: BitcoinNetworkConfig = {
  id: 'zcash-mainnet',
  name: 'Zcash',
  type: 'bitcoin',
  enabled: true,
  symbol: 'ZEC',
  decimals: 8,
  coinType: 133, // BIP44 coin type for Zcash
  network: 'mainnet',
  // No public Esplora API remains after zcha.in retired. CipherScan is live
  // for explorers but uses a different JSON shape than BitcoinClient.
  apiUrls: [],
  addressType: 'transparent', // t1... transparent addresses
  addressPrefix: {
    pubKeyHash: 0x1cb8, // t1 addresses (two bytes: 0x1c, 0xb8)
    scriptHash: 0x1cbd, // t3 addresses
  },
  explorerUrl: 'https://cipherscan.app',
  explorerAccountPath: '/address/{address}',
  explorerTxPath: '/tx/{txHash}',
};

// ============================================================================
// Flux (formerly ZelCash)
// ============================================================================

// Flux Mainnet
export const FLUX_MAINNET: BitcoinNetworkConfig = {
  id: 'flux-mainnet',
  name: 'Flux',
  type: 'bitcoin',
  enabled: true,
  symbol: 'FLUX',
  decimals: 8,
  coinType: 19167, // BIP44 coin type for Flux
  network: 'mainnet',
  // Insight explorer is live; it is not Esplora-compatible.
  apiUrls: [],
  addressType: 'transparent', // t1... transparent addresses (Zcash-derived)
  addressPrefix: {
    pubKeyHash: 0x1cb8, // t1 addresses (same as Zcash)
    scriptHash: 0x1cbd, // t3 addresses
  },
  // explorer.runonflux.io homepage is live, but /address and /tx 404
  // (SPA without path fallback). Trezor Blockbook serves those paths.
  explorerUrl: 'https://blockbook.runonflux.io',
  explorerAccountPath: '/address/{address}',
  explorerTxPath: '/tx/{txHash}',
};

// ============================================================================
// Ravencoin
// ============================================================================

// Ravencoin Mainnet
export const RAVENCOIN_MAINNET: BitcoinNetworkConfig = {
  id: 'ravencoin-mainnet',
  name: 'Ravencoin',
  type: 'bitcoin',
  enabled: true,
  symbol: 'RVN',
  decimals: 8,
  coinType: 175, // BIP44 coin type for Ravencoin
  network: 'mainnet',
  // Public Insight hosts timed out or returned 520 after the lull.
  apiUrls: [],
  addressType: 'p2pkh', // R... addresses (legacy P2PKH)
  addressPrefix: {
    pubKeyHash: 0x3c, // R addresses (60 in decimal)
    scriptHash: 0x7a, // r addresses (122 in decimal)
  },
  // ravencoin.network now returns 401. Ravencoin Explorer is live and uses
  // the same /address/{address} and /tx/{txHash} paths.
  explorerUrl: 'https://ravencoinexplorer.com',
  explorerAccountPath: '/address/{address}',
  explorerTxPath: '/tx/{txHash}',
};

// ============================================================================
// Litecoin
// ============================================================================

// Litecoin Mainnet
export const LITECOIN_MAINNET: BitcoinNetworkConfig = {
  id: 'litecoin-mainnet',
  name: 'Litecoin',
  type: 'bitcoin',
  enabled: true,
  symbol: 'LTC',
  decimals: 8,
  coinType: 2, // BIP44 coin type for Litecoin
  network: 'mainnet',
  apiUrls: ['https://litecoinspace.org/api'],
  addressType: 'p2wpkh', // Native SegWit (ltc1...)
  addressPrefix: {
    pubKeyHash: 0x30, // L addresses (48 in decimal)
    scriptHash: 0x32, // M addresses (50 in decimal)
    bech32: 'ltc',
  },
  explorerUrl: 'https://litecoinspace.org',
  explorerAccountPath: '/address/{address}',
  explorerTxPath: '/tx/{txHash}',
};

// ============================================================================
// BitcoinZ
// ============================================================================

// BitcoinZ Mainnet
export const BITCOINZ_MAINNET: BitcoinNetworkConfig = {
  id: 'bitcoinz-mainnet',
  name: 'BitcoinZ',
  type: 'bitcoin',
  enabled: true,
  symbol: 'BTCZ',
  decimals: 8,
  coinType: 177, // BIP44 coin type for BitcoinZ
  network: 'mainnet',
  // Explorer site is live; /api is not Esplora.
  apiUrls: [],
  addressType: 'transparent', // t1... transparent addresses (Zcash-derived)
  addressPrefix: {
    pubKeyHash: 0x1cb8, // t1 addresses (same as Zcash)
    scriptHash: 0x1cbd, // t3 addresses
  },
  explorerUrl: 'https://explorer.btcz.rocks',
  explorerAccountPath: '/address/{address}',
  explorerTxPath: '/tx/{txHash}',
};

// ============================================================================
// Dogecoin
// ============================================================================

// Dogecoin Mainnet
export const DOGECOIN_MAINNET: BitcoinNetworkConfig = {
  id: 'dogecoin-mainnet',
  name: 'Dogecoin',
  type: 'bitcoin',
  enabled: true,
  symbol: 'DOGE',
  decimals: 8,
  coinType: 3, // BIP44 coin type for Dogecoin
  network: 'mainnet',
  // dogechain.info is Cloudflare-blocked (403 interstitial). BlockCypher
  // is not Esplora. OKLink serves live address and transaction pages.
  apiUrls: [],
  addressType: 'p2pkh', // D... addresses (no SegWit support)
  addressPrefix: {
    pubKeyHash: 0x1e, // D addresses (30)
    scriptHash: 0x16, // 9 or A addresses (22)
  },
  explorerUrl: 'https://www.oklink.com/dogecoin',
  explorerAccountPath: '/address/{address}',
  explorerTxPath: '/tx/{txHash}',
};

// ============================================================================
// Ritocoin (Ravencoin fork)
// ============================================================================

// Ritocoin Mainnet
export const RITOCOIN_MAINNET: BitcoinNetworkConfig = {
  id: 'ritocoin-mainnet',
  name: 'Ritocoin',
  type: 'bitcoin',
  enabled: true,
  symbol: 'RITO',
  decimals: 8,
  coinType: 175, // Uses Ravencoin's coin type (fork)
  network: 'mainnet',
  // No public Esplora API remains. explorer.ritocoin.org fails TLS, and
  // blockbook.ritocoin.org / ritocoin.org no longer resolve or handshake.
  apiUrls: [],
  addressType: 'p2pkh', // R... addresses (like Ravencoin)
  addressPrefix: {
    pubKeyHash: 0x19, // R addresses (25 in decimal)
    scriptHash: 0x69, // r addresses (105 in decimal)
  },
};

// ============================================================================
// NOSO (Dash fork)
// ============================================================================

// NOSO Mainnet
export const NOSO_MAINNET: BitcoinNetworkConfig = {
  id: 'noso-mainnet',
  name: 'NOSO',
  type: 'bitcoin',
  enabled: true,
  symbol: 'NOSO',
  decimals: 8,
  coinType: 5, // Uses Dash's coin type (fork)
  network: 'mainnet',
  // explorer.nosocoin.com is now a V1 archive page without /address or
  // /tx deep links (GitHub Pages 404). No public address explorer remains.
  apiUrls: [],
  addressType: 'p2pkh', // X... addresses (like Dash)
  addressPrefix: {
    pubKeyHash: 0x4c, // X addresses (76 in decimal, like Dash)
    scriptHash: 0x10, // 7 addresses (16 in decimal, like Dash)
  },
};

// ============================================================================
// Help The Homeless Coin (HTH) — Dash lineage
// ============================================================================

/**
 * HTH mainnet.
 *
 * Derivation default: BIP44 coin type **231** (`m/44'/231'/0'/0/0`).
 * Sources: `nExtCoinType = 231` in HTHcoin/helpthehomelesscoin `chainparams.cpp`,
 * and SLIP-0044. The WATTx Mining Game HD wallet instead uses Dash's
 * `m/44'/5'/0'/0/0` for HTH payouts — same seed yields a different address.
 * This app has no cheap UI toggle for alternate coin types (only the
 * vidulum/standard address-style switch for SegWit vs legacy indexing);
 * changing to coin type 5 would be a one-line `coinType` edit if Mining Game
 * interoperability is required.
 *
 * Data API: wattxchange indexer (not Esplora). Leave `apiUrls` empty and use
 * `HthClient` in `src/lib/bitcoin/hth-client.ts` for balance/history.
 * Tip may be stale. **Sending is not enabled**: no public UTXO / fee /
 * broadcast API survived live probes (see `hth-client.ts` header). Wire a
 * trusted indexer or RPC when Corey provides one — do not invent UTXOs.
 */
export const HTH_MAINNET: BitcoinNetworkConfig = {
  id: 'hth-mainnet',
  name: 'Help The Homeless',
  type: 'bitcoin',
  enabled: true,
  symbol: 'HTH',
  decimals: 8,
  coinType: 231, // SLIP-0044 + HTH chainparams nExtCoinType (not Mining Game's 5)
  network: 'mainnet',
  // Wattxchange indexer is not Esplora — BitcoinClient must not call it directly.
  apiUrls: [],
  addressType: 'p2pkh', // h... addresses
  addressPrefix: {
    pubKeyHash: 0x64, // 100 — addresses start with h
    scriptHash: 0x28, // 40
  },
  logoUrl: 'https://hth-exp.wattxchange.app/hth-logo.png',
  // SPA uses hash routes (path /address and /tx 404 without #/).
  explorerUrl: 'https://hth-exp.wattxchange.app',
  explorerAccountPath: '/#/address/{address}',
  explorerTxPath: '/#/tx/{txHash}',
};

// ============================================================================
// All UTXO networks for registration
// ============================================================================

export const BITCOIN_NETWORKS: BitcoinNetworkConfig[] = [
  BITCOIN_MAINNET,
  BITCOIN_TESTNET,
  LITECOIN_MAINNET,
  ZCASH_MAINNET,
  FLUX_MAINNET,
  RAVENCOIN_MAINNET,
  RITOCOIN_MAINNET,
  BITCOINZ_MAINNET,
  DOGECOIN_MAINNET,
  NOSO_MAINNET,
  HTH_MAINNET,
];
