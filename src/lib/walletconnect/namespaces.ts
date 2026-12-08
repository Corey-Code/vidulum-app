import type { ProposalTypes, SessionTypes } from '@walletconnect/types';
import { buildApprovedNamespaces } from '@walletconnect/utils';
import {
  COSMOS_WC_METHODS,
  EIP155_WC_METHODS,
  SOLANA_MAINNET_CAIP2,
  SOLANA_WC_METHODS,
  WC_AUTO_APPROVE_METHODS,
  WC_NAMESPACE_EVENTS,
} from './config';
import type { BuildNamespacesInput, WcSessionSummary } from './types';

export type SupportedNamespacesConfig = Parameters<
  typeof buildApprovedNamespaces
>[0]['supportedNamespaces'];

/**
 * Build the wallet's supportedNamespaces object for buildApprovedNamespaces.
 * Only includes namespaces that have at least one chain + account.
 */
export function buildSupportedNamespaces(
  input: BuildNamespacesInput
): SupportedNamespacesConfig {
  const supported: SupportedNamespacesConfig = {};

  if (input.enabledCosmosChainIds.length > 0) {
    // Only advertise chains we can actually account for — buildApprovedNamespaces
    // throws "No accounts provided for chain …" when chains[] is a superset of accounts[].
    const accounted = input.enabledCosmosChainIds.filter(
      (id) => Boolean(input.accounts.cosmosAddressByChainId[id])
    );
    const chains = accounted.map((id) => `cosmos:${id}`);
    const accounts = accounted.map(
      (id) => `cosmos:${id}:${input.accounts.cosmosAddressByChainId[id]}`
    );

    if (accounts.length > 0) {
      supported.cosmos = {
        chains,
        methods: [...COSMOS_WC_METHODS],
        events: [...WC_NAMESPACE_EVENTS],
        accounts,
      };
    }
  }

  if (input.enabledEvmChainIds.length > 0) {
    const accounted = input.enabledEvmChainIds.filter(
      (id) => Boolean(input.accounts.evmAddressByChainId[id])
    );
    const chains = accounted.map((id) => `eip155:${id}`);
    const accounts = accounted.map(
      (id) => `eip155:${id}:${input.accounts.evmAddressByChainId[id]}`
    );

    if (accounts.length > 0) {
      supported.eip155 = {
        chains,
        methods: [...EIP155_WC_METHODS],
        events: [...WC_NAMESPACE_EVENTS],
        accounts,
      };
    }
  }

  if (input.includeSolana && input.accounts.solanaAddress) {
    supported.solana = {
      chains: [SOLANA_MAINNET_CAIP2],
      methods: [...SOLANA_WC_METHODS],
      events: [...WC_NAMESPACE_EVENTS],
      accounts: [`${SOLANA_MAINNET_CAIP2}:${input.accounts.solanaAddress}`],
    };
  }

  return supported;
}

/**
 * Approve namespaces for a session proposal, or throw if none can be satisfied.
 */
export function approveNamespacesForProposal(
  proposal: ProposalTypes.Struct,
  input: BuildNamespacesInput
): SessionTypes.Namespaces {
  const supportedNamespaces = buildSupportedNamespaces(input);
  if (Object.keys(supportedNamespaces).length === 0) {
    throw new Error('No WalletConnect namespaces available — enable Cosmos, EVM, or Solana networks and unlock the wallet.');
  }
  return buildApprovedNamespaces({
    proposal,
    supportedNamespaces,
  });
}

export function summarizeSession(session: {
  topic: string;
  expiry?: number;
  namespaces?: SessionTypes.Namespaces;
  peer?: { metadata?: { name?: string; url?: string; icons?: string[] } };
}): WcSessionSummary {
  const namespaces = Object.keys(session.namespaces ?? {});
  const chains: string[] = [];
  for (const ns of Object.values(session.namespaces ?? {})) {
    if (Array.isArray(ns.chains)) {
      chains.push(...ns.chains);
    } else if (Array.isArray(ns.accounts)) {
      for (const account of ns.accounts) {
        const parts = account.split(':');
        if (parts.length >= 2) {
          chains.push(`${parts[0]}:${parts[1]}`);
        }
      }
    }
  }
  return {
    topic: session.topic,
    peerName: session.peer?.metadata?.name || 'Unknown dApp',
    peerUrl: session.peer?.metadata?.url || '',
    peerIcon: session.peer?.metadata?.icons?.[0],
    expiry: session.expiry ?? 0,
    namespaces,
    chains: [...new Set(chains)],
  };
}

/** True when method is in our supported set for the given CAIP-2 chain prefix. */
export function isSupportedWcMethod(chainId: string, method: string): boolean {
  if (chainId.startsWith('cosmos:')) {
    return (COSMOS_WC_METHODS as readonly string[]).includes(method);
  }
  if (chainId.startsWith('eip155:')) {
    return (EIP155_WC_METHODS as readonly string[]).includes(method);
  }
  if (chainId.startsWith('solana:')) {
    return (SOLANA_WC_METHODS as readonly string[]).includes(method);
  }
  return false;
}

/** True when the wallet should answer without showing a Sign modal. */
export function isAutoApprovableWcMethod(method: string): boolean {
  return (WC_AUTO_APPROVE_METHODS as readonly string[]).includes(method);
}
