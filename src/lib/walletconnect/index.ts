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
  WC_QR_MESSAGES,
  walletConnectUriFromDecodedText,
  decodeQrTextFromImageData,
  decodeQrTextFromImageDataWithRetries,
  walletConnectUriFromImageData,
  walletConnectUriFromImageDataAsync,
  pairWalletConnectFromImageData,
  type WcQrDecodeResult,
  type WcQrDecodeFailureReason,
} from './qr';

export {
  scanWalletConnectQrFromScreen,
  scanWalletConnectQrFromFile,
  scanWalletConnectQrFromClipboardImage,
  startCameraStream,
  stopMediaStream,
  scanWalletConnectQrFromVideo,
  describeCameraError,
  type WcQrScanResult,
  type WcQrCaptureError,
} from './qrCapture';

export {
  scanWalletConnectQrFromNativeCamera,
  scanWalletConnectQrFromNativeGallery,
} from './nativeCameraQr';

export {
  buildSupportedNamespaces,
  approveNamespacesForProposal,
  summarizeSession,
  isSupportedWcMethod,
  isAutoApprovableWcMethod,
} from './namespaces';

export {
  buildNamespacesInputFromWallet,
  expandNamespacesInputForProposal,
  proposedChainsFromProposal,
  resolveCosmosWcAddress,
} from './accounts';

export { WC_AUTO_APPROVE_METHODS } from './config';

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
  ensureWalletConnectRelayOpen,
  keepWalletConnectHotAfterApprove,
} from './client';

export {
  formatCosmosGetAccountsResult,
  isCompressedSecp256k1PubkeyBase64,
  jsonSafeWcResult,
  type CosmosWcAccount,
} from './cosmosAccounts';

export type {
  WcProposalPayload,
  WcRequestPayload,
  WcSessionSummary,
  WcUiEvent,
  BuildNamespacesInput,
} from './types';
