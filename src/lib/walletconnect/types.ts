import type { SessionTypes, ProposalTypes } from '@walletconnect/types';

export type WcProposalPayload = {
  id: number;
  params: ProposalTypes.Struct;
};

export type WcRequestPayload = {
  topic: string;
  id: number;
  params: {
    request: {
      method: string;
      params: unknown;
    };
    chainId: string;
  };
  peerName?: string;
  peerUrl?: string;
};

export type WcSessionSummary = {
  topic: string;
  peerName: string;
  peerUrl: string;
  peerIcon?: string;
  expiry: number;
  namespaces: string[];
  chains: string[];
};

export type WcUiListener = (event: WcUiEvent) => void;

export type WcUiEvent =
  | { type: 'session_proposal'; proposal: WcProposalPayload }
  | { type: 'session_request'; request: WcRequestPayload }
  | { type: 'sessions_changed'; sessions: WcSessionSummary[] }
  | { type: 'error'; message: string };

export type SupportedNamespaceAccounts = {
  cosmosAddressByChainId: Record<string, string>;
  evmAddressByChainId: Record<number, string>;
  solanaAddress?: string;
};

export type BuildNamespacesInput = {
  enabledCosmosChainIds: string[];
  enabledEvmChainIds: number[];
  includeSolana: boolean;
  accounts: SupportedNamespaceAccounts;
};

/** Minimal session shape for listing (compatible with SessionTypes.Struct). */
export type ActiveSessionMap = Record<string, SessionTypes.Struct>;
