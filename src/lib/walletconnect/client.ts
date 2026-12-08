/**
 * WalletKit singleton — pairing, sessions, and request event fan-out.
 *
 * Hosted in the popup / side panel (and web app page), not the service worker:
 * MV3 workers cannot hold the relay WebSocket reliably, Firefox has no offscreen
 * documents, and every WC action already needs the UI for approval.
 */

import { Core } from '@walletconnect/core';
import { WalletKit, type WalletKitTypes } from '@reown/walletkit';
import { getSdkError } from '@walletconnect/utils';
import {
  getWalletConnectProjectId,
  isWalletConnectConfigured,
  MISSING_PROJECT_ID_MESSAGE,
  WALLETCONNECT_METADATA,
} from './config';
import { approveNamespacesForProposal, summarizeSession } from './namespaces';
import { executeWcRequest, type SignerContext } from './signers';
import type {
  BuildNamespacesInput,
  WcProposalPayload,
  WcRequestPayload,
  WcSessionSummary,
  WcUiEvent,
  WcUiListener,
} from './types';

let walletKitPromise: Promise<InstanceType<typeof WalletKit>> | null = null;
let walletKitInstance: InstanceType<typeof WalletKit> | null = null;
let listenersAttached = false;

const uiListeners = new Set<WcUiListener>();

let pendingProposal: WcProposalPayload | null = null;
let pendingRequest: WcRequestPayload | null = null;

/** Optional resolver used when a request is approved from the UI. */
let signerContextProvider: (() => SignerContext | null) | null = null;
let namespacesProvider: (() => BuildNamespacesInput | null) | null = null;

function emit(event: WcUiEvent): void {
  for (const listener of uiListeners) {
    try {
      listener(event);
    } catch {
      // Ignore listener errors
    }
  }
}

function emitSessionsChanged(): void {
  emit({ type: 'sessions_changed', sessions: listActiveSessions() });
}

function attachListeners(kit: InstanceType<typeof WalletKit>): void {
  if (listenersAttached) return;
  listenersAttached = true;

  kit.on('session_proposal', (proposal: WalletKitTypes.SessionProposal) => {
    pendingProposal = { id: proposal.id, params: proposal.params };
    emit({ type: 'session_proposal', proposal: pendingProposal });
  });

  kit.on('session_request', (event: WalletKitTypes.SessionRequest) => {
    const session = kit.getActiveSessions()[event.topic];
    pendingRequest = {
      topic: event.topic,
      id: event.id,
      params: event.params,
      peerName: session?.peer?.metadata?.name,
      peerUrl: session?.peer?.metadata?.url,
    };
    emit({ type: 'session_request', request: pendingRequest });
  });

  kit.on('session_delete', () => {
    emitSessionsChanged();
  });

  kit.on('session_expire', () => {
    emitSessionsChanged();
  });
}

/**
 * Initialize WalletKit once. Throws a clear error when project ID is missing.
 */
export async function initWalletKit(): Promise<InstanceType<typeof WalletKit>> {
  if (!isWalletConnectConfigured()) {
    throw new Error(MISSING_PROJECT_ID_MESSAGE);
  }
  if (walletKitInstance) return walletKitInstance;
  if (walletKitPromise) return walletKitPromise;

  walletKitPromise = (async () => {
    const projectId = getWalletConnectProjectId();
    const core = new Core({ projectId });
    const kit = await WalletKit.init({
      core,
      metadata: { ...WALLETCONNECT_METADATA },
    });
    attachListeners(kit);
    walletKitInstance = kit;
    emitSessionsChanged();
    return kit;
  })();

  try {
    return await walletKitPromise;
  } catch (err) {
    walletKitPromise = null;
    throw err;
  }
}

export function getWalletKitOrNull(): InstanceType<typeof WalletKit> | null {
  return walletKitInstance;
}

export function subscribeWalletConnectUi(listener: WcUiListener): () => void {
  uiListeners.add(listener);
  return () => {
    uiListeners.delete(listener);
  };
}

export function setWalletConnectProviders(opts: {
  getSignerContext: () => SignerContext | null;
  getNamespacesInput: () => BuildNamespacesInput | null;
}): void {
  signerContextProvider = opts.getSignerContext;
  namespacesProvider = opts.getNamespacesInput;
}

export function getPendingProposal(): WcProposalPayload | null {
  return pendingProposal;
}

export function getPendingRequest(): WcRequestPayload | null {
  return pendingRequest;
}

export async function pairWithUri(uri: string): Promise<void> {
  const kit = await initWalletKit();
  await kit.pair({ uri });
}

export async function approvePendingProposal(): Promise<void> {
  if (!pendingProposal) throw new Error('No pending session proposal');
  const input = namespacesProvider?.();
  if (!input) throw new Error('Wallet accounts not ready for WalletConnect');

  const kit = await initWalletKit();
  const namespaces = approveNamespacesForProposal(pendingProposal.params, input);
  await kit.approveSession({ id: pendingProposal.id, namespaces });
  pendingProposal = null;
  emitSessionsChanged();
}

export async function rejectPendingProposal(): Promise<void> {
  if (!pendingProposal) return;
  const kit = await initWalletKit();
  await kit.rejectSession({
    id: pendingProposal.id,
    reason: getSdkError('USER_REJECTED'),
  });
  pendingProposal = null;
}

export async function approvePendingRequest(): Promise<void> {
  if (!pendingRequest) throw new Error('No pending session request');
  const ctx = signerContextProvider?.();
  if (!ctx) throw new Error('Wallet is locked or not ready to sign');

  const kit = await initWalletKit();
  const { topic, id, params } = pendingRequest;
  try {
    const result = await executeWcRequest(
      params.chainId,
      params.request.method,
      params.request.params,
      ctx
    );
    await kit.respondSessionRequest({
      topic,
      response: {
        id,
        jsonrpc: '2.0',
        result,
      },
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Request failed';
    await kit.respondSessionRequest({
      topic,
      response: {
        id,
        jsonrpc: '2.0',
        error: { code: 5000, message },
      },
    });
    throw err;
  } finally {
    pendingRequest = null;
  }
}

export async function rejectPendingRequest(): Promise<void> {
  if (!pendingRequest) return;
  const kit = await initWalletKit();
  await kit.respondSessionRequest({
    topic: pendingRequest.topic,
    response: {
      id: pendingRequest.id,
      jsonrpc: '2.0',
      error: getSdkError('USER_REJECTED'),
    },
  });
  pendingRequest = null;
}

export function listActiveSessions(): WcSessionSummary[] {
  if (!walletKitInstance) return [];
  return Object.values(walletKitInstance.getActiveSessions()).map(summarizeSession);
}

export async function disconnectSession(topic: string): Promise<void> {
  const kit = await initWalletKit();
  await kit.disconnectSession({
    topic,
    reason: getSdkError('USER_DISCONNECTED'),
  });
  emitSessionsChanged();
}

export async function ensureWalletKitStarted(): Promise<{ ok: true } | { ok: false; error: string }> {
  if (!isWalletConnectConfigured()) {
    return { ok: false, error: MISSING_PROJECT_ID_MESSAGE };
  }
  try {
    await initWalletKit();
    return { ok: true };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : 'Failed to start WalletConnect',
    };
  }
}
