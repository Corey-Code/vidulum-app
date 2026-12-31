/**
 * Network Type Definitions
 *
 * Shared types and interfaces for all network configurations.
 */

import type { EndpointHealthPhase } from '@/types/network-phase';

// Network types supported by the wallet
export type NetworkType = 'cosmos' | 'bitcoin' | 'evm' | 'svm' | 'tm2' | 'ed25519';

export type { EndpointHealthPhase };

// Endpoint health status tracking
export interface EndpointHealth {
  url: string;
  lastSuccess?: number; // Timestamp of last successful request
  lastFailure?: number; // Timestamp of last failed request
  consecutiveFailures: number; // Count of consecutive failures
  /** Explicit health phase (replaces isHealthy boolean product). */
  phase: EndpointHealthPhase;
  /**
   * @deprecated Prefer `phase === 'healthy' | 'degraded'`. Kept in sync for callers.
   */
  isHealthy: boolean;
}

// Base network configuration shared by all networks
export interface BaseNetworkConfig {
  id: string; // Unique identifier (e.g., 'beezee-1', 'bitcoin-mainnet')
  name: string; // Display name
  type: NetworkType; // Network type
  enabled: boolean; // Whether this network is currently enabled
  symbol: string; // Primary asset symbol (e.g., 'BZE', 'BTC')
  decimals: number; // Primary asset decimals
  coinType: number; // BIP44 coin type
  logoUrl?: string; // Optional logo URL
  explorerUrl?: string; // Block explorer base URL
  explorerAccountPath?: string; // Path template for account pages (use {address})
  explorerTxPath?: string; // Path template for transaction pages (use {txHash})
}

// Cosmos-specific network configuration
export interface CosmosNetworkConfig extends BaseNetworkConfig {
  type: 'cosmos';
  rpc: string[]; // Array of RPC endpoints (failover order)
  rest: string[]; // Array of REST/LCD endpoints (failover order)
  bech32Prefix: string;
  feeDenom: string;
  gasPrice: string; // Default gas price (e.g., '0.01')
  features: string[]; // Cosmos features (e.g., 'stargate', 'ibc-transfer')
}

// Bitcoin/UTXO-specific network configuration
// Used for Bitcoin and UTXO-based altcoins (Zcash, Flux, Ravencoin, etc.)
export interface BitcoinNetworkConfig extends BaseNetworkConfig {
  type: 'bitcoin';
  network: 'mainnet' | 'testnet';
  rpcUrls?: string[]; // Optional RPC endpoints for direct node access
  apiUrls: string[]; // Esplora (Blockstream/Mempool) bases only; empty if none remain
  addressType: 'p2wpkh' | 'p2sh-p2wpkh' | 'p2pkh' | 'transparent'; // Default address type
  /**
   * When true, legacy (non-SegWit) signing uses BIP143-style sighash with
   * SIGHASH_FORKID (SIGHASH_ALL|FORKID = 0x41). Required for BSV (and BCH).
   */
  usesForkIdSighash?: boolean;
  // Chain-specific address configuration
  addressPrefix?: {
    pubKeyHash?: number | number[] | Uint8Array; // P2PKH address version byte/prefix
    scriptHash?: number | number[] | Uint8Array; // P2SH address version byte/prefix
    bech32?: string; // Bech32 HRP (human-readable part)
  };
}

// EVM-specific network configuration
export interface EvmNetworkConfig extends BaseNetworkConfig {
  type: 'evm';
  chainId: number;
  rpcUrls: string[]; // Array of RPC endpoints (failover order)
  nativeCurrency: {
    name: string;
    symbol: string;
    decimals: number;
  };
}

// SVM (Solana Virtual Machine) network configuration
// Used for Solana and SVM-compatible chains (Eclipse, Sonic, etc.)
export interface SvmNetworkConfig extends BaseNetworkConfig {
  type: 'svm';
  rpcUrls: string[]; // Array of RPC endpoints (failover order)
  cluster: 'mainnet-beta' | 'testnet' | 'devnet' | 'mainnet';
  isMainnet?: boolean; // Explicitly mark if this is a mainnet (for non-Solana SVM chains)
}

// Tendermint2 (tm2) network configuration — Gno.land and other tm2 chains.
// Not Cosmos SDK: no LCD; balances/queries go through Tendermint ABCI over RPC.
export interface Tm2NetworkConfig extends BaseNetworkConfig {
  type: 'tm2';
  rpcUrls: string[]; // Array of Tendermint RPC endpoints (failover order)
  bech32Prefix: string;
  feeDenom: string;
  isMainnet?: boolean;
}

// Ed25519 account+nonce family (Vyrion and similar). Not UTXO / EVM / CosmWasm.
export interface Ed25519NetworkConfig extends BaseNetworkConfig {
  type: 'ed25519';
  /** Consensus / replay-protection network id (embedded in every signed tx). */
  networkId: number;
  /** Base58Check address version byte (Vyrion mainnet: 70 → `V…`). */
  addrVersion: number;
  /** Public REST API bases (failover order), e.g. https://vyrionnet.com/api/v1 */
  apiUrls: string[];
  isMainnet?: boolean;
}

// Union type for all network configs
export type NetworkConfig =
  | CosmosNetworkConfig
  | BitcoinNetworkConfig
  | EvmNetworkConfig
  | SvmNetworkConfig
  | Tm2NetworkConfig
  | Ed25519NetworkConfig;
