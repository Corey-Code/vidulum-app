/**
 * Ed25519-family network configurations
 *
 * Account + nonce + Ed25519 chains (not UTXO / EVM / CosmWasm).
 * First network: Vyrion (VYRN).
 */

import type { Ed25519NetworkConfig } from './types';

/**
 * Provisional BIP44 coin type for Vyrion.
 * Official Vyrion node wallets use a non-BIP39 32-byte seed (see docs/ADDING_ED25519_CHAIN.md).
 * Vidulum uses SLIP-0010 Ed25519 with coin type = mainnet chain_id (VYR1 / 1448694321)
 * until Vyrion publishes a SLIP-44 registration.
 */
export const VYRION_PROVISIONAL_COIN_TYPE = 1448694321;

/** Mainnet network id embedded in every signed transfer (ASCII "VYR1" as LE u32). */
export const VYRION_MAINNET_NETWORK_ID = 1448694321;

/** Base58Check version byte → addresses start with `V`. */
export const VYRION_ADDR_VERSION = 70;

export const VYRION_MAINNET: Ed25519NetworkConfig = {
  id: 'vyrion-mainnet',
  name: 'Vyrion',
  type: 'ed25519',
  enabled: true,
  symbol: 'VYRN',
  decimals: 8,
  coinType: VYRION_PROVISIONAL_COIN_TYPE,
  networkId: VYRION_MAINNET_NETWORK_ID,
  addrVersion: VYRION_ADDR_VERSION,
  apiUrls: ['https://vyrionnet.com/api/v1'],
  isMainnet: true,
  logoUrl:
    'https://raw.githubusercontent.com/polymathdanny/Vyrion/main/Releases/assets/vyrion-icon-128.png',
  explorerUrl: 'https://vyrionnet.com',
  explorerAccountPath: '/#explorer/address/{address}',
  explorerTxPath: '/#explorer/tx/{txHash}',
};

export const ED25519_NETWORKS: Ed25519NetworkConfig[] = [VYRION_MAINNET];

export function getEd25519NetworkById(id: string): Ed25519NetworkConfig | undefined {
  return ED25519_NETWORKS.find((n) => n.id === id);
}

export function getEnabledEd25519Networks(): Ed25519NetworkConfig[] {
  return ED25519_NETWORKS.filter((n) => n.enabled);
}
