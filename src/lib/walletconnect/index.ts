export {
  getWalletConnectProjectId,
  isWalletConnectConfigured,
  MISSING_PROJECT_ID_MESSAGE,
  WALLETCONNECT_METADATA,
  SOLANA_MAINNET_CAIP2,
  COSMOS_WC_METHODS,
  EIP155_WC_METHODS,
  SOLANA_WC_METHODS,
} from './config';

export {
  normalizeWalletConnectUri,
  isValidWalletConnectUri,
  describeInvalidWalletConnectUri,
} from './uri';

export {
  buildSupportedNamespaces,
  approveNamespacesForProposal,
  summarizeSession,
  isSupportedWcMethod,
} from './namespaces';

export { buildNamespacesInputFromWallet } from './accounts';

export { executeWcRequest, previewRequestAddress, type SignerContext } from './signers';

export {
  initWalletKit,
  getWalletKitOrNull,
  subscribeWalletConnectUi,
  setWalletConnectProviders,
  getPendingProposal,
  getPendingRequest,
  pairWithUri,
  approvePendingProposal,
  rejectPendingProposal,
  approvePendingRequest,
  rejectPendingRequest,
  listActiveSessions,
  disconnectSession,
  ensureWalletKitStarted,
} from './client';

export type {
  WcProposalPayload,
  WcRequestPayload,
  WcSessionSummary,
  WcUiEvent,
  BuildNamespacesInput,
} from './types';
