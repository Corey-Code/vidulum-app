/**
 * Collect CAIP accounts for WalletConnect namespaces from the live wallet + network stores.
 */

import type { ProposalTypes } from '@walletconnect/types';
import { Keyring } from '@/lib/crypto/keyring';
import {
  networkRegistry,
  type CosmosNetworkConfig,
  type EvmNetworkConfig,
} from '@/lib/networks';
import type { BuildNamespacesInput } from './types';

/** Resolve a CAIP cosmos address for a registry chain, or null if we cannot map it. */
export function resolveCosmosWcAddress(
  keyring: Keyring,
  network: CosmosNetworkConfig,
  accountIndex: number
): string | null {
  const accounts = keyring.getAccounts();
  const base = accounts.find((a) => a.accountIndex === accountIndex) || accounts[0];
  if (!base) return null;
  try {
    const ethSecp = keyring.getEthSecpAddress(network.bech32Prefix, accountIndex);
    return ethSecp || Keyring.convertAddress(base.address, network.bech32Prefix);
  } catch {
    return null;
  }
}

/**
 * Collect chain references from a WC session proposal (required + optional).
 */
export function proposedChainsFromProposal(proposal: ProposalTypes.Struct): {
  cosmosChainIds: string[];
  evmChainIds: number[];
  includeSolana: boolean;
} {
  const cosmos = new Set<string>();
  const evm = new Set<number>();
  let includeSolana = false;

  for (const group of [proposal.requiredNamespaces, proposal.optionalNamespaces]) {
    if (!group) continue;
    for (const value of Object.values(group)) {
      for (const chain of value.chains || []) {
        if (chain.startsWith('cosmos:')) {
          cosmos.add(chain.slice('cosmos:'.length));
        } else if (chain.startsWith('eip155:')) {
          const n = Number(chain.slice('eip155:'.length));
          if (Number.isFinite(n)) evm.add(n);
        } else if (chain.startsWith('solana:')) {
          includeSolana = true;
        }
      }
    }
  }

  return {
    cosmosChainIds: [...cosmos],
    evmChainIds: [...evm],
    includeSolana,
  };
}

/**
 * Expand namespace input so we can satisfy dApp requiredNamespaces that list
 * registry chains the user has not toggled on (BeeZee DEX proposes many cosmos
 * IBC peers as required). Only adds chains Vidulum can actually address.
 */
export function expandNamespacesInputForProposal(
  input: BuildNamespacesInput,
  proposal: ProposalTypes.Struct,
  keyring: Keyring,
  accountIndex: number
): BuildNamespacesInput {
  const proposed = proposedChainsFromProposal(proposal);
  const cosmosIds = new Set(input.enabledCosmosChainIds);
  const cosmosAddressByChainId = { ...input.accounts.cosmosAddressByChainId };

  for (const chainId of proposed.cosmosChainIds) {
    if (cosmosIds.has(chainId) && cosmosAddressByChainId[chainId]) continue;
    const network = networkRegistry.get(chainId) as CosmosNetworkConfig | undefined;
    if (!network || network.type !== 'cosmos') continue;
    const addr = resolveCosmosWcAddress(keyring, network, accountIndex);
    if (!addr) continue;
    cosmosIds.add(chainId);
    cosmosAddressByChainId[chainId] = addr;
  }

  const evmIds = new Set(input.enabledEvmChainIds);
  const evmAddressByChainId = { ...input.accounts.evmAddressByChainId };
  for (const chainId of proposed.evmChainIds) {
    if (evmIds.has(chainId) && evmAddressByChainId[chainId]) continue;
    const network = networkRegistry
      .getByType('evm')
      .find((n) => n.chainId === chainId) as EvmNetworkConfig | undefined;
    if (!network) continue;
    const addr = keyring.getEvmAddress(network.id, accountIndex);
    if (!addr) continue;
    evmIds.add(chainId);
    evmAddressByChainId[chainId] = addr;
  }

  let solanaAddress = input.accounts.solanaAddress;
  let includeSolana = input.includeSolana;
  if (proposed.includeSolana && !solanaAddress) {
    const svm =
      networkRegistry.getSvm('solana-mainnet') ||
      networkRegistry.getByType('svm').find((n) => n.cluster === 'mainnet-beta');
    if (svm) {
      solanaAddress = keyring.getSvmAddress(svm.id, accountIndex);
      includeSolana = Boolean(solanaAddress);
    }
  }

  // Drop chain ids that still have no address after expansion.
  const cosmosAccounted = [...cosmosIds].filter((id) => cosmosAddressByChainId[id]);
  const evmAccounted = [...evmIds].filter((id) => evmAddressByChainId[id]);

  return {
    enabledCosmosChainIds: cosmosAccounted,
    enabledEvmChainIds: evmAccounted,
    includeSolana: includeSolana && Boolean(solanaAddress),
    accounts: {
      cosmosAddressByChainId,
      evmAddressByChainId,
      solanaAddress,
    },
  };
}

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

  const cosmosAddressByChainId: Record<string, string> = {};
  for (const network of cosmosNetworks) {
    const addr = resolveCosmosWcAddress(keyring, network, accountIndex);
    if (addr) cosmosAddressByChainId[network.id] = addr;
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
    // Keep chain id lists aligned with accounts — orphan chain ids make
    // buildApprovedNamespaces reject the session (No accounts provided for chain …).
    enabledCosmosChainIds: Object.keys(cosmosAddressByChainId),
    enabledEvmChainIds: Object.keys(evmAddressByChainId).map(Number),
    includeSolana: Boolean(solanaAddress),
    accounts: {
      cosmosAddressByChainId,
      evmAddressByChainId,
      solanaAddress,
    },
  };
}
