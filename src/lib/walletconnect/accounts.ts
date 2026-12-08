/**
 * Collect CAIP accounts for WalletConnect namespaces from the live wallet + network stores.
 */

import { Keyring } from '@/lib/crypto/keyring';
import {
  networkRegistry,
  type CosmosNetworkConfig,
  type EvmNetworkConfig,
} from '@/lib/networks';
import type { BuildNamespacesInput } from './types';

export function buildNamespacesInputFromWallet(opts: {
  keyring: Keyring;
  accountIndex: number;
  enabledNetworkIds: string[];
}): BuildNamespacesInput {
  const { keyring, accountIndex, enabledNetworkIds } = opts;
  const enabledSet = new Set(enabledNetworkIds);

  const cosmosNetworks = networkRegistry
    .getByType('cosmos')
    .filter((n) => enabledSet.has(n.id)) as CosmosNetworkConfig[];
  const evmNetworks = networkRegistry
    .getByType('evm')
    .filter((n) => enabledSet.has(n.id)) as EvmNetworkConfig[];
  const svmEnabled = networkRegistry
    .getByType('svm')
    .some((n) => enabledSet.has(n.id) && (n.id === 'solana-mainnet' || n.cluster === 'mainnet-beta'));

  const accounts = keyring.getAccounts();
  const base =
    accounts.find((a) => a.accountIndex === accountIndex) || accounts[0];

  const cosmosAddressByChainId: Record<string, string> = {};
  if (base) {
    for (const network of cosmosNetworks) {
      try {
        const ethSecp = keyring.getEthSecpAddress(network.bech32Prefix, accountIndex);
        cosmosAddressByChainId[network.id] =
          ethSecp || Keyring.convertAddress(base.address, network.bech32Prefix);
      } catch {
        // Skip chains we cannot map
      }
    }
  }

  const evmAddressByChainId: Record<number, string> = {};
  for (const network of evmNetworks) {
    const addr = keyring.getEvmAddress(network.id, accountIndex);
    if (addr) {
      evmAddressByChainId[network.chainId] = addr;
    }
  }

  let solanaAddress: string | undefined;
  if (svmEnabled) {
    const svm =
      networkRegistry.getSvm('solana-mainnet') ||
      networkRegistry.getByType('svm').find((n) => n.cluster === 'mainnet-beta');
    if (svm) {
      solanaAddress = keyring.getSvmAddress(svm.id, accountIndex);
    }
  }

  return {
    enabledCosmosChainIds: cosmosNetworks.map((n) => n.id),
    enabledEvmChainIds: evmNetworks.map((n) => n.chainId),
    includeSolana: Boolean(solanaAddress),
    accounts: {
      cosmosAddressByChainId,
      evmAddressByChainId,
      solanaAddress,
    },
  };
}
