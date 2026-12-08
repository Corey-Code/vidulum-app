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
import { expandNamespacesInputForProposal } from './accounts';
import { jsonSafeWcResult } from './cosmosAccounts';
import {
  approveNamespacesForProposal,
  isAutoApprovableWcMethod,
  summarizeSession,
} from './namespaces';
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
let walletCore: InstanceType<typeof Core> | null = null;
let listenersAttached = false;
let visibilityHookAttached = false;

const uiListeners = new Set<WcUiListener>();

let pendingProposal: WcProposalPayload | null = null;
let pendingRequest: WcRequestPayload | null = null;

/** Optional resolver used when a request is approved from the UI. */
let signerContextProvider: (() => SignerContext | null) | null = null;
let namespacesProvider: (() => BuildNamespacesInput | null) | null = null;

/** BeeZee DEX health-check gives refreshAccount only ~2s; keep auto-reply snappy. */
const AUTO_APPROVE_CONTEXT_RETRIES = 8;
const AUTO_APPROVE_CONTEXT_DELAY_MS = 50;

/**
 * After session approve the dApp immediately probes cosmos_getAccounts, then again
 * ~2s later (BeeZee useWalletHealthCheck). Keep the event loop warm (without
 * flapping the relay socket) so a just-backgrounded wallet tab still answers.
 */
const POST_APPROVE_KEEPALIVE_MS = 4000;
const POST_APPROVE_KEEPALIVE_TICK_MS = 250;
/** Serialize auto-responds so settle + first getAccounts never interleave badly. */
let autoRespondChain: Promise<void> = Promise.resolve();
/**
 * Resolves after the latest approveSession finishes and the settle gate is armed.
 * session_request can be delivered in the same turn as approveSession resolving;
 * auto-respond must wait for this gate or the dApp crypto.decode fails.
 */
let approveSettleGate: Promise<void> = Promise.resolve();
let resolveApproveSettleGate: (() => void) | null = null;
/** Delay after receiving cosmos_getAccounts before encrypting a reply (dApp key install). */
const POST_APPROVE_SETTLE_GAP_MS = 300;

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

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function resolveSignerContextForAutoApprove(): Promise<SignerContext> {
  for (let attempt = 0; attempt < AUTO_APPROVE_CONTEXT_RETRIES; attempt += 1) {
    const ctx = signerContextProvider?.();
    if (ctx) return ctx;
    await sleep(AUTO_APPROVE_CONTEXT_DELAY_MS);
  }
  throw new Error('Wallet is locked or not ready');
}

/**
 * Re-open the WalletConnect relay when the wallet UI becomes visible again.
 * Background tabs often freeze the WebSocket; BeeZee's useWalletHealthCheck then
 * calls cosmos_getAccounts within ~2s and disconnects if we never answer.
 *
 * Important: never call restartTransport / transportOpen while already connected.
 * Flapping the relay mid-session makes the dApp fail crypto.decode on our
 * cosmos_getAccounts replies (seen live vs dex.getbze.com).
 */
export async function ensureWalletConnectRelayOpen(): Promise<void> {
  const relayer = walletCore?.relayer as
    | {
        connected?: boolean;
        transportOpen?: () => Promise<void>;
      }
    | undefined;
  if (!relayer) return;
  if (relayer.connected) return;
  try {
    if (typeof relayer.transportOpen === 'function') {
      await relayer.transportOpen();
    }
  } catch {
    // Best-effort — next session_request will surface a real error if still down
  }
}
function attachVisibilityRelayHook(): void {
  if (visibilityHookAttached) return;
  if (typeof document === 'undefined') return;
  visibilityHookAttached = true;
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') {
      void ensureWalletConnectRelayOpen();
    }
  });
}

async function waitForActiveSessionTopic(
  kit: InstanceType<typeof WalletKit>,
  topic: string,
  attempts: number = 40,
  delayMs: number = 50
): Promise<boolean> {
  for (let i = 0; i < attempts; i += 1) {
    if (kit.getActiveSessions()[topic]) return true;
    await sleep(delayMs);
  }
  return Boolean(kit.getActiveSessions()[topic]);
}

type WcAutoRespondProbe = {
  t: string;
  ok: boolean;
  method: string;
  chainId: string;
  latencyMs: number;
  message?: string;
  resultPreview?: { address?: string; algo?: string; pubkeyLen?: number };
};

function recordAutoRespondProbe(entry: WcAutoRespondProbe): void {
  try {
    const w = globalThis as typeof globalThis & { __wcAutoRespond?: WcAutoRespondProbe[] };
    if (!Array.isArray(w.__wcAutoRespond)) w.__wcAutoRespond = [];
    w.__wcAutoRespond.push(entry);
  } catch {
    // ignore — probe is best-effort for live E2E
  }
  console.info('[WalletConnect] auto-respond', entry.ok ? 'ok' : 'fail', entry);
}

async function respondAutoApprovableRequest(
  kit: InstanceType<typeof WalletKit>,
  request: WcRequestPayload
): Promise<void> {
  const run = async (): Promise<void> => {
    const method = request.params.request.method;
    const chainId = request.params.chainId;
    const t0 = Date.now();
    try {
      // Match the live browser harness that holds vs dex.getbze.com: wait for approve
      // to finish, brief settle gap, then encrypt — no relay flapping in between.
      await approveSettleGate;
      const sessionReady = await waitForActiveSessionTopic(kit, request.topic);
      if (!sessionReady) {
        throw new Error('WalletConnect session not ready for auto-respond');
      }
      await sleep(POST_APPROVE_SETTLE_GAP_MS);
      const ctx = await resolveSignerContextForAutoApprove();
      const result = jsonSafeWcResult(
        await executeWcRequest(chainId, method, request.params.request.params, ctx)
      );
      await kit.respondSessionRequest({
        topic: request.topic,
        response: {
          id: request.id,
          jsonrpc: '2.0',
          result,
        },
      });
      recordAutoRespondProbe({
        t: new Date().toISOString(),
        ok: true,
        method,
        chainId,
        latencyMs: Date.now() - t0,
        resultPreview:
          method === 'cosmos_getAccounts' && Array.isArray(result) && result[0]
            ? {
                address: (result[0] as { address?: string }).address,
                algo: (result[0] as { algo?: string }).algo,
                pubkeyLen: String((result[0] as { pubkey?: string }).pubkey || '').length,
              }
            : undefined,
      });
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Request failed';
      recordAutoRespondProbe({
        t: new Date().toISOString(),
        ok: false,
        method,
        chainId,
        latencyMs: Date.now() - t0,
        message,
      });
      try {
        await kit.respondSessionRequest({
          topic: request.topic,
          response: {
            id: request.id,
            jsonrpc: '2.0',
            error: { code: 5000, message },
          },
        });
      } catch {
        // Ignore relay errors while reporting the original failure
      }
      emit({ type: 'error', message });
    }
  };

  autoRespondChain = autoRespondChain.then(run, run);
  await autoRespondChain;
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
    const request: WcRequestPayload = {
      topic: event.topic,
      id: event.id,
      params: event.params,
      peerName: session?.peer?.metadata?.name,
      peerUrl: session?.peer?.metadata?.url,
    };

    console.info('[WalletConnect] session_request', {
      id: event.id,
      topicPrefix: event.topic.slice(0, 12),
      method: event.params.request.method,
      chainId: event.params.chainId,
      activeSessions: Object.keys(kit.getActiveSessions()).length,
    });

    // Read-only account probes must not wait for a Sign modal — dApps call
    // cosmos_getAccounts immediately after settle while the user is on their tab.
    if (isAutoApprovableWcMethod(event.params.request.method)) {
      void respondAutoApprovableRequest(kit, request);
      return;
    }

    pendingRequest = request;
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
    // Unique storage prefix per JS realm so a second accidental Core cannot share
    // IndexedDB keys / symkeys with this WalletKit (root cause candidate for
    // dex.getbze.com crypto.decode on our cosmos_getAccounts replies).
    const storagePrefix = `vidulum_wc_${projectId.slice(0, 8)}`;
    const loggerLevel =
      typeof location !== 'undefined' &&
      new URLSearchParams(location.search).get('wcDebug') === '1'
        ? 'debug'
        : 'error';
    // Isolate from other WalletConnect clients on this origin. @skip-go/widget
    // (Swap) embeds AppKit/UniversalProvider which uses the default IndexedDB
    // keychain; sharing those keys made dex.getbze.com fail crypto.decode on
    // our cosmos_getAccounts replies. Lazy-loading Swap helps, but keep a
    // dedicated prefix so Swap+WalletConnect can coexist.
    const core = new Core({
      projectId,
      logger: loggerLevel,
      customStoragePrefix: storagePrefix,
    });
    console.info('[WalletConnect] initWalletKit', {
      storagePrefix,
      loggerLevel,
      projectIdPrefix: projectId.slice(0, 8),
    });
    const kit = await WalletKit.init({
      core,
      metadata: { ...WALLETCONNECT_METADATA },
    });
    walletCore = core;
    attachListeners(kit);
    attachVisibilityRelayHook();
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

  const ctx = signerContextProvider?.();
  const expanded = ctx
    ? expandNamespacesInputForProposal(
        input,
        pendingProposal.params,
        ctx.keyring,
        ctx.accountIndex
      )
    : input;

  const kit = await initWalletKit();
  const namespaces = approveNamespacesForProposal(pendingProposal.params, expanded);
  // Arm the settle gate BEFORE approveSession so a same-turn session_request cannot
  // encrypt a reply before approve finishes.
  approveSettleGate = new Promise<void>((resolve) => {
    resolveApproveSettleGate = resolve;
  });
  try {
    await kit.approveSession({ id: pendingProposal.id, namespaces });
  } finally {
    pendingProposal = null;
    resolveApproveSettleGate?.();
    resolveApproveSettleGate = null;
  }
  emitSessionsChanged();
  // Event-loop keep-alive only (no transport flap) for the DEX health-check window.
  void keepWalletConnectHotAfterApprove();
}

/**
 * Pulse the relay for a few seconds after approve so cosmos_getAccounts is answered
 * even if the user immediately switches back to the dApp tab.
 */
export async function keepWalletConnectHotAfterApprove(
  durationMs: number = POST_APPROVE_KEEPALIVE_MS
): Promise<void> {
  // One safe open if the socket dropped; then only spin the event loop.
  // Do NOT repeatedly transportOpen — that races session crypto on the dApp.
  await ensureWalletConnectRelayOpen();
  const end = Date.now() + durationMs;
  while (Date.now() < end) {
    await sleep(POST_APPROVE_KEEPALIVE_TICK_MS);
  }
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
