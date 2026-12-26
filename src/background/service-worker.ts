import browser from 'webextension-polyfill';
import { MessageType, Message, MessageResponse } from '@/types/messages';
import { Keyring } from '@/lib/crypto/keyring';
import { randomExportPassword } from '@/lib/crypto/export-password';
import { EncryptedStorage } from '@/lib/storage/encrypted-storage';
import { isTrustedExtensionUiSender } from '@/lib/extension/trusted-sender';
import { getChainInfo, SUPPORTED_CHAINS } from '@/lib/cosmos/chains';
import { initDeveloperModeLogging } from '@/lib/debug/developerMode';
import { fromBech32 } from '@cosmjs/encoding';
import type { BgSessionStatus } from '@/types/session';
import type { ApprovalStatus, StoredApprovalRecord } from '@/types/flows';

// Storage key for connected dApps
const CONNECTED_DAPPS_KEY = 'connected_dapps';
const SIDE_PANEL_MENU_ID = 'vidulum-open-side-panel';

void initDeveloperModeLogging();

/**
 * Background session authority.
 * dApp connection map (`connectedDapps`) is owned here + chrome.storage only —
 * the popup store must not keep a parallel copy (cleared-on-lock vs persist-on-lock divergence).
 */
class SessionManager {
  private keyring: Keyring | null = null;
  private connectedDapps: Map<string, Set<string>> = new Map(); // origin -> chainIds
  private initialized: boolean = false;
  /** True when chrome session storage has a session id but keyring is not synced yet. */
  private storageSessionPresent: boolean = false;

  async initialize() {
    if (this.initialized) return;

    // Restore connected dApps from storage
    await this.loadConnections();

    // Drop leftover empty-password session blobs even if the popup has not opened yet.
    await EncryptedStorage.wipeLegacyPasswordlessSession();

    const sessionState = await EncryptedStorage.getSessionState();
    // expired is still "session present until popup clears" — treat as awaiting_sync so
    // popup initialize (which clears expired) can reconcile; without keyring we cannot unlock.
    this.storageSessionPresent = sessionState === 'active' || sessionState === 'expired';

    // SW restart drops in-memory resolvers — any leftover storage entries are orphans
    await reclaimOrphanedApprovals();

    this.initialized = true;
  }

  /**
   * Explicit background session phase (replaces initialized + keyring? + inferred session).
   */
  getStatus(): BgSessionStatus {
    if (!this.initialized) return 'uninitialized';
    if (this.keyring) return 'unlocked';
    if (this.storageSessionPresent) return 'awaiting_sync';
    return 'locked';
  }

  private async loadConnections() {
    try {
      if (typeof chrome !== 'undefined' && chrome.storage?.local) {
        const result = await browser.storage.local.get(CONNECTED_DAPPS_KEY);
        const stored = result[CONNECTED_DAPPS_KEY] as Record<string, string[]> | undefined;
        if (stored) {
          for (const [origin, chainIds] of Object.entries(stored)) {
            this.connectedDapps.set(origin, new Set(chainIds));
          }
        }
      }
    } catch {
      // Ignore errors
    }
  }

  private async saveConnections() {
    try {
      if (typeof chrome !== 'undefined' && chrome.storage?.local) {
        const toStore: Record<string, string[]> = {};
        for (const [origin, chainIds] of this.connectedDapps.entries()) {
          toStore[origin] = Array.from(chainIds);
        }
        await browser.storage.local.set({ [CONNECTED_DAPPS_KEY]: toStore });
      }
    } catch {
      // Ignore errors
    }
  }

  setKeyring(keyring: Keyring) {
    this.keyring = keyring;
    this.storageSessionPresent = true;
  }

  getKeyring(): Keyring | null {
    return this.keyring;
  }

  clearKeyring() {
    if (this.keyring) {
      this.keyring.clear();
    }
    this.keyring = null;
    this.storageSessionPresent = false;
    // Note: Don't clear connections when locking - keep them for when user unlocks
  }

  async clearConnections() {
    this.connectedDapps.clear();
    await this.saveConnections();
  }

  isConnected(origin: string, chainId: string): boolean {
    const chains = this.connectedDapps.get(origin);
    return chains ? chains.has(chainId) : false;
  }

  async connect(origin: string, chainId: string) {
    let chains = this.connectedDapps.get(origin);
    if (!chains) {
      chains = new Set();
      this.connectedDapps.set(origin, chains);
    }
    chains.add(chainId);
    await this.saveConnections();
  }

  async disconnect(origin: string, chainId?: string) {
    if (chainId) {
      const chains = this.connectedDapps.get(origin);
      if (chains) {
        chains.delete(chainId);
        if (chains.size === 0) {
          this.connectedDapps.delete(origin);
        }
      }
    } else {
      this.connectedDapps.delete(origin);
    }
    await this.saveConnections();
  }

  // Debug helper to see connected dApps
  getConnectedDapps(): Record<string, string[]> {
    const result: Record<string, string[]> = {};
    this.connectedDapps.forEach((chains, origin) => {
      result[origin] = Array.from(chains);
    });
    return result;
  }
}

const sessionManager = new SessionManager();

// Message handler
browser.runtime.onMessage.addListener(
  async (message: Message, sender): Promise<MessageResponse> => {
    // Ensure session manager is initialized before handling messages
    await sessionManager.initialize();

    let origin = '';
    if (sender && typeof sender === 'object') {
      if (typeof (sender as any).origin === 'string' && (sender as any).origin) {
        origin = (sender as any).origin;
      } else if ((sender as any).tab && typeof (sender as any).tab.url === 'string') {
        try {
          const url = new URL((sender as any).tab.url);
          origin = url.origin;
        } catch {
          origin = '';
        }
      }
    }

    try {
      switch (message.type) {
        case MessageType.ENABLE:
          return await handleEnable(origin, message.payload);

        case MessageType.GET_KEY:
          return await handleGetKey(origin, message.payload);

        case MessageType.SIGN_AMINO:
          return await handleSignAmino(origin, message.payload);

        case MessageType.SIGN_DIRECT:
          return await handleSignDirect(origin, message.payload);

        case MessageType.SIGN_ARBITRARY:
          return await handleSignArbitrary(origin, message.payload);

        case MessageType.DISCONNECT:
          return handleDisconnect(origin, message.payload);

        case MessageType.REQUEST_CONNECTION:
          // Handle experimentalSuggestChain - for now, just acknowledge
          // In production, you might want to validate and store the chain info
          return handleSuggestChain(message.payload);

        case MessageType.GET_CONNECTION_STATUS:
          // Handle getChainInfosWithoutEndpoints
          return handleGetChainInfos();

        case MessageType.VERIFY_ARBITRARY:
          return await handleVerifyArbitrary(origin, message.payload);

        case MessageType.UNLOCK_WALLET:
          return await handleUnlock(message.payload, sender);

        case MessageType.LOCK_WALLET:
          return await handleLock(sender);

        case MessageType.SYNC_KEYRING:
          return await handleSyncKeyring(message.payload, sender);

        case MessageType.GET_BACKGROUND_KEYRING:
          return await handleGetBackgroundKeyring(sender);

        case MessageType.GET_BACKGROUND_KEYRING_SECRET:
          return handleGetBackgroundKeyringSecret(message.payload, sender);

        case MessageType.GET_APPROVAL:
          return await handleGetApproval(message.payload);

        case MessageType.RESOLVE_APPROVAL:
          return await handleResolveApproval(message.payload);

        default:
          return {
            success: false,
            error: `Unknown message type: ${message.type}`,
          };
      }
    } catch (error) {
      return {
        success: false,
        error: error instanceof Error ? error.message : 'Unknown error',
      };
    }
  }
);

// Handler functions
async function handleEnable(origin: string, payload: any = {}): Promise<MessageResponse> {
  const { chainId } = payload;

  if (!chainId) {
    return { success: false, error: 'Chain ID is required' };
  }

  const chainInfo = getChainInfo(chainId);
  if (!chainInfo) {
    return { success: false, error: `Unsupported chain: ${chainId}` };
  }

  const keyring = sessionManager.getKeyring();
  if (!keyring) {
    return { success: false, error: 'Wallet is locked. Please unlock your wallet first.' };
  }

  // In production, show approval popup to user
  // For now, auto-approve for development
  const approved = await showApprovalPopup(origin, chainId);

  if (approved) {
    await sessionManager.connect(origin, chainId);
    return { success: true, data: null };
  }

  return { success: false, error: 'User rejected the connection' };
}

async function handleGetKey(origin: string, payload: any = {}): Promise<MessageResponse> {
  const { chainId } = payload;

  if (!sessionManager.isConnected(origin, chainId)) {
    return { success: false, error: 'Not connected to this chain' };
  }

  const keyring = sessionManager.getKeyring();
  if (!keyring) {
    return { success: false, error: 'Wallet is locked' };
  }

  const accounts = keyring.getAccounts();
  if (accounts.length === 0) {
    return { success: false, error: 'No accounts available' };
  }

  const account = accounts[0]; // Use first account for now

  // Get the chain's bech32 prefix and convert address
  const chainInfo = getChainInfo(chainId);
  let bech32Address = account.address;
  let algo = account.algo;
  let addressBytes = new Uint8Array([]);

  if (chainInfo?.bech32Config?.bech32PrefixAccAddr) {
    const prefix = chainInfo.bech32Config.bech32PrefixAccAddr;
    // ethsecp chains (Injective) use coin type 60 — never rewrite a coin-118 address.
    const ethSecp = keyring.getEthSecpAddress(prefix, account.accountIndex);
    if (ethSecp) {
      bech32Address = ethSecp;
      algo = 'ethsecp256k1';
    } else if (chainInfo.bip44?.coinType === 60 || prefix === 'inj' || prefix === 'evmos') {
      return {
        success: false,
        error: `ethsecp address for ${prefix} not derived yet — unlock the wallet in the popup`,
      };
    } else {
      bech32Address = Keyring.convertAddress(account.address, prefix);
    }
  }

  try {
    addressBytes = fromBech32(bech32Address).data;
  } catch {
    addressBytes = new Uint8Array([]);
  }

  const key = {
    name: account.name,
    algo,
    // Serialize pubKey as array for consistency with signDirect bytes handling
    // Consumer can convert back: new Uint8Array(pubKey)
    pubKey: Array.from(account.pubKey),
    address: Array.from(addressBytes),
    bech32Address: bech32Address,
    isNanoLedger: false,
    isKeystone: false,
  };

  return { success: true, data: key };
}

async function handleSignAmino(origin: string, payload: any = {}): Promise<MessageResponse> {
  const { chainId, signer, signDoc } = payload;

  if (!sessionManager.isConnected(origin, chainId)) {
    return { success: false, error: 'Not connected to this chain' };
  }

  const keyring = sessionManager.getKeyring();
  if (!keyring) {
    return { success: false, error: 'Wallet is locked' };
  }

  // Show transaction approval popup
  const approved = await showTransactionApproval(signDoc, origin);

  if (!approved) {
    return { success: false, error: 'User rejected the transaction' };
  }

  const result = await keyring.signAmino(signer, signDoc);

  return {
    success: true,
    data: {
      signed: result.signed,
      signature: {
        pub_key: {
          type: 'tendermint/PubKeySecp256k1',
          value: result.signature.pub_key.value,
        },
        signature: result.signature.signature,
      },
    },
  };
}

async function handleSignDirect(origin: string, payload: any = {}): Promise<MessageResponse> {
  const { chainId, signer, signDoc } = payload;

  if (!sessionManager.isConnected(origin, chainId)) {
    return { success: false, error: 'Not connected to this chain' };
  }

  const keyring = sessionManager.getKeyring();
  if (!keyring) {
    return { success: false, error: 'Wallet is locked' };
  }

  // Convert arrays back to Uint8Array
  const directSignDoc = {
    bodyBytes: new Uint8Array(signDoc.bodyBytes),
    authInfoBytes: new Uint8Array(signDoc.authInfoBytes),
    chainId: signDoc.chainId,
    accountNumber: BigInt(signDoc.accountNumber),
  };

  // Show transaction approval popup
  const approved = await showTransactionApproval(directSignDoc, origin);

  if (!approved) {
    return { success: false, error: 'User rejected the transaction' };
  }

  const result = await keyring.signDirect(signer, directSignDoc);

  return {
    success: true,
    data: {
      signed: {
        bodyBytes: Array.from(result.signed.bodyBytes),
        authInfoBytes: Array.from(result.signed.authInfoBytes),
        chainId: result.signed.chainId,
        accountNumber: result.signed.accountNumber.toString(),
      },
      signature: {
        pub_key: {
          type: 'tendermint/PubKeySecp256k1',
          value: result.signature.pub_key.value,
        },
        signature: result.signature.signature,
      },
    },
  };
}

async function handleSignArbitrary(origin: string, payload: any = {}): Promise<MessageResponse> {
  const { chainId, signer, data } = payload;

  if (!sessionManager.isConnected(origin, chainId)) {
    return { success: false, error: 'Not connected to this chain' };
  }

  const keyring = sessionManager.getKeyring();
  if (!keyring) {
    return { success: false, error: 'Wallet is locked' };
  }

  // Show signing approval popup
  const approved = await showSigningApproval(data, origin);

  if (!approved) {
    return { success: false, error: 'User rejected the signing request' };
  }

  const result = await keyring.signArbitrary(signer, data);

  return { success: true, data: result };
}

async function handleDisconnect(origin: string, payload: any = {}): Promise<MessageResponse> {
  const { chainId } = payload;
  await sessionManager.disconnect(origin, chainId);
  return { success: true, data: null };
}

// Storage key for custom chains
const CUSTOM_CHAINS_KEY = 'custom_chains';

// Get stored custom chains
async function getCustomChains(): Promise<Record<string, any>> {
  try {
    if (typeof chrome !== 'undefined' && chrome.storage?.local) {
      const result = await browser.storage.local.get(CUSTOM_CHAINS_KEY);
      return result[CUSTOM_CHAINS_KEY] || {};
    }
  } catch {
    // Ignore errors
  }
  return {};
}

// Save custom chain
async function saveCustomChain(chainInfo: any): Promise<void> {
  if (typeof chrome !== 'undefined' && chrome.storage?.local) {
    const customChains = await getCustomChains();
    customChains[chainInfo.chainId] = chainInfo;
    await browser.storage.local.set({ [CUSTOM_CHAINS_KEY]: customChains });
  }
}

// Validate chain info has required fields
function validateChainInfo(chainInfo: any): boolean {
  if (!chainInfo) return false;

  // Required fields per Keplr's ChainInfo interface
  const requiredFields = [
    'chainId',
    'chainName',
    'rpc',
    'rest',
    'bip44',
    'bech32Config',
    'currencies',
    'feeCurrencies',
    'stakeCurrency',
  ];

  for (const field of requiredFields) {
    if (!(field in chainInfo)) {
      return false;
    }
  }

  // Validate nested required fields
  if (!chainInfo.bip44?.coinType) return false;
  if (!chainInfo.bech32Config?.bech32PrefixAccAddr) return false;
  if (!Array.isArray(chainInfo.currencies) || chainInfo.currencies.length === 0) return false;
  if (!Array.isArray(chainInfo.feeCurrencies) || chainInfo.feeCurrencies.length === 0) return false;

  return true;
}

async function handleSuggestChain(payload: any = {}): Promise<MessageResponse> {
  const { chainInfo } = payload;

  // Validate chain info
  if (!validateChainInfo(chainInfo)) {
    return { success: false, error: 'Invalid chain info: missing required fields' };
  }

  // Check if chain is already natively supported
  const existingChain = getChainInfo(chainInfo.chainId);
  if (existingChain) {
    // Chain already supported, just acknowledge
    return { success: true, data: null };
  }

  // Store the custom chain config
  try {
    await saveCustomChain(chainInfo);
    return { success: true, data: null };
  } catch (error) {
    return {
      success: false,
      error: error instanceof Error ? error.message : 'Failed to save chain config',
    };
  }
}

function handleGetChainInfos(): MessageResponse {
  // Return info about supported chains (without endpoints for privacy)
  // This is used by dApps to check what chains the wallet supports
  const chains = Array.from(SUPPORTED_CHAINS.values()).map((chain) => ({
    chainId: chain.chainId,
    chainName: chain.chainName,
    bech32Config: chain.bech32Config,
    bip44: chain.bip44,
    currencies: chain.currencies,
    feeCurrencies: chain.feeCurrencies,
    stakeCurrency: chain.stakeCurrency,
  }));

  return { success: true, data: chains };
}

async function handleVerifyArbitrary(origin: string, payload: any = {}): Promise<MessageResponse> {
  const { chainId, signer, data, signature } = payload;

  if (!sessionManager.isConnected(origin, chainId)) {
    return { success: false, error: 'Not connected to this chain' };
  }

  const keyring = sessionManager.getKeyring();
  if (!keyring) {
    return { success: false, error: 'Wallet is locked' };
  }

  try {
    const isValid = await keyring.verifyArbitrary(signer, data, signature);
    return { success: true, data: isValid };
  } catch (error) {
    return { success: true, data: false };
  }
}

async function handleUnlock(payload: any = {}, sender?: unknown): Promise<MessageResponse> {
  if (!isTrustedExtensionUiSender(sender)) {
    return { success: false, error: 'Unauthorized' };
  }

  const { password } = payload;

  if (!password) {
    return { success: false, error: 'Password is required' };
  }

  try {
    const wallet = await EncryptedStorage.loadWallet(password);

    if (!wallet) {
      return { success: false, error: 'Invalid password' };
    }

    const keyring = new Keyring();
    await keyring.createFromMnemonic(wallet.mnemonic, 'bze');

    sessionManager.setKeyring(keyring);

    const sessionId = crypto.randomUUID();
    await EncryptedStorage.setSession(sessionId);

    return { success: true, data: { accounts: wallet.accounts } };
  } catch (error) {
    return {
      success: false,
      error: error instanceof Error ? error.message : 'Failed to unlock wallet',
    };
  }
}

async function handleLock(sender?: unknown): Promise<MessageResponse> {
  if (!isTrustedExtensionUiSender(sender)) {
    return { success: false, error: 'Unauthorized' };
  }

  clearPendingKeyringHandoff();
  sessionManager.clearKeyring();
  await EncryptedStorage.clearSession();
  return { success: true, data: null };
}

const KEYRING_HANDOFF_TTL_MS = 15_000;

type PendingKeyringHandoff = {
  id: string;
  exportPassword: string;
  expiresAt: number;
};

let pendingKeyringHandoff: PendingKeyringHandoff | null = null;

function clearPendingKeyringHandoff(): void {
  pendingKeyringHandoff = null;
}

async function handleSyncKeyring(payload: any = {}, sender?: unknown): Promise<MessageResponse> {
  if (!isTrustedExtensionUiSender(sender)) {
    return { success: false, error: 'Unauthorized' };
  }

  const { serializedKeyring, exportPassword, password } = payload;

  if (password) {
    return { success: false, error: 'User password must not be sent on keyring sync' };
  }

  if (!serializedKeyring || !exportPassword) {
    return { success: false, error: 'Serialized keyring and export password are required' };
  }

  try {
    const keyring = new Keyring();
    await keyring.restoreFromSerialized(serializedKeyring, exportPassword);

    sessionManager.setKeyring(keyring);

    return { success: true, data: null };
  } catch (error) {
    return {
      success: false,
      error: error instanceof Error ? error.message : 'Failed to sync keyring',
    };
  }
}

async function handleGetBackgroundKeyring(sender?: unknown): Promise<MessageResponse> {
  if (!isTrustedExtensionUiSender(sender)) {
    return { success: false, error: 'Unauthorized' };
  }

  const keyring = sessionManager.getKeyring();
  if (!keyring) {
    return { success: false, error: 'Wallet is locked' };
  }

  try {
    const exportPassword = randomExportPassword();
    const serializedKeyring = await keyring.serialize(exportPassword);
    const handoffId = crypto.randomUUID();
    pendingKeyringHandoff = {
      id: handoffId,
      exportPassword,
      expiresAt: Date.now() + KEYRING_HANDOFF_TTL_MS,
    };
    return { success: true, data: { serializedKeyring, handoffId } };
  } catch (error) {
    clearPendingKeyringHandoff();
    return {
      success: false,
      error: error instanceof Error ? error.message : 'Failed to export keyring',
    };
  }
}

function handleGetBackgroundKeyringSecret(payload: any = {}, sender?: unknown): MessageResponse {
  if (!isTrustedExtensionUiSender(sender)) {
    return { success: false, error: 'Unauthorized' };
  }

  const handoffId = payload?.handoffId;
  const pending = pendingKeyringHandoff;
  clearPendingKeyringHandoff();

  if (!pending || typeof handoffId !== 'string' || pending.id !== handoffId) {
    return { success: false, error: 'Keyring handoff is not available' };
  }
  if (Date.now() > pending.expiresAt) {
    return { success: false, error: 'Keyring handoff expired' };
  }

  return { success: true, data: { exportPassword: pending.exportPassword } };
}

// ============================================================================
// Approval Popup System
// ============================================================================

// Storage key for pending approvals
const PENDING_APPROVALS_KEY = 'pending_approvals';

type StoredApproval = StoredApprovalRecord;

const ACTIVE_APPROVAL_STATUSES: ApprovalStatus[] = ['pending', 'awaiting_user'];

// In-memory resolvers for pending approvals
const approvalResolvers = new Map<
  string,
  { resolve: (approved: boolean) => void; reject: (error: Error) => void }
>();

// Generate unique approval ID
let approvalIdCounter = 0;
function generateApprovalId(): string {
  return `approval_${Date.now()}_${++approvalIdCounter}`;
}

function normalizeApproval(raw: StoredApproval | Record<string, unknown>): StoredApproval {
  const status = (raw as StoredApproval).status;
  return {
    id: String((raw as StoredApproval).id),
    type: (raw as StoredApproval).type,
    origin: String((raw as StoredApproval).origin ?? ''),
    data: (raw as StoredApproval).data,
    createdAt: Number((raw as StoredApproval).createdAt ?? Date.now()),
    status: status ?? 'awaiting_user',
  };
}

// Save pending approval to storage (so popup can access it)
async function savePendingApproval(approval: StoredApproval): Promise<void> {
  if (typeof chrome !== 'undefined' && chrome.storage?.local) {
    const result = await browser.storage.local.get(PENDING_APPROVALS_KEY);
    const approvals: StoredApproval[] = (result[PENDING_APPROVALS_KEY] || []).map(normalizeApproval);
    approvals.push(approval);
    await browser.storage.local.set({ [PENDING_APPROVALS_KEY]: approvals });
    // Update badge to show pending count
    await updateBadge(approvals.filter((a) => ACTIVE_APPROVAL_STATUSES.includes(a.status)).length);
  }
}

async function updateApprovalStatus(approvalId: string, status: ApprovalStatus): Promise<void> {
  if (typeof chrome === 'undefined' || !chrome.storage?.local) return;
  const approvals = await getAllStoredApprovals();
  const next = approvals.map((a) => (a.id === approvalId ? { ...a, status } : a));
  await browser.storage.local.set({ [PENDING_APPROVALS_KEY]: next });
  await updateBadge(next.filter((a) => ACTIVE_APPROVAL_STATUSES.includes(a.status)).length);
}

async function getAllStoredApprovals(): Promise<StoredApproval[]> {
  if (typeof chrome !== 'undefined' && chrome.storage?.local) {
    const result = await browser.storage.local.get(PENDING_APPROVALS_KEY);
    return (result[PENDING_APPROVALS_KEY] || []).map(normalizeApproval);
  }
  return [];
}

// Active (user-facing) pending approvals only
async function getPendingApprovals(): Promise<StoredApproval[]> {
  const all = await getAllStoredApprovals();
  return all.filter((a) => ACTIVE_APPROVAL_STATUSES.includes(a.status));
}

// Remove pending approval from storage
async function removePendingApproval(approvalId: string): Promise<void> {
  if (typeof chrome !== 'undefined' && chrome.storage?.local) {
    const approvals = await getAllStoredApprovals();
    const filtered = approvals.filter((a) => a.id !== approvalId);
    await browser.storage.local.set({ [PENDING_APPROVALS_KEY]: filtered });
    await updateBadge(filtered.filter((a) => ACTIVE_APPROVAL_STATUSES.includes(a.status)).length);
  }
}

/**
 * After service-worker restart, in-memory resolvers are gone.
 * Mark leftover storage rows orphaned and clear them so the popup does not show dead prompts.
 */
async function reclaimOrphanedApprovals(): Promise<void> {
  const approvals = await getAllStoredApprovals();
  if (approvals.length === 0) return;

  console.warn(
    `Clearing ${approvals.length} orphaned approval(s) after service worker start (no live resolvers)`
  );
  if (typeof chrome !== 'undefined' && chrome.storage?.local) {
    await browser.storage.local.set({ [PENDING_APPROVALS_KEY]: [] });
  }
  await updateBadge(0);
}

// Update extension badge to show pending approval count
async function updateBadge(count: number): Promise<void> {
  try {
    if (typeof chrome !== 'undefined' && chrome.action) {
      if (count > 0) {
        await chrome.action.setBadgeText({ text: count.toString() });
        await chrome.action.setBadgeBackgroundColor({ color: '#F97316' }); // Orange
      } else {
        await chrome.action.setBadgeText({ text: '' });
      }
    }
  } catch {
    // Badge API might not be available in all contexts
  }
}

// Track if popup window is already open to avoid duplicates
let popupWindowId: number | null = null;
// Track pending window creation to prevent race conditions
let pendingPopupCreation: Promise<void> | null = null;

// Open the extension popup automatically when approval is needed
async function openExtensionPopup(): Promise<void> {
  // If a window creation is already in progress, wait for it to complete
  if (pendingPopupCreation) {
    await pendingPopupCreation;
    return;
  }

  // Check if popup window is already open
  if (popupWindowId !== null) {
    try {
      const existingWindow = await chrome.windows.get(popupWindowId);
      if (existingWindow) {
        // Focus the existing window
        await chrome.windows.update(popupWindowId, { focused: true });
        return;
      }
    } catch {
      // Window doesn't exist anymore
      popupWindowId = null;
    }
  }

  // Set the promise immediately to prevent race conditions
  pendingPopupCreation = (async () => {
    try {
      // Try chrome.action.openPopup first (Chrome 99+, requires user gesture in some contexts)
      try {
        if (typeof chrome !== 'undefined' && chrome.action?.openPopup) {
          await chrome.action.openPopup();
          return;
        }
      } catch {
        // openPopup failed (likely no user gesture), fall back to window.create
      }

      // Do not force a standalone popup window: keep action behavior native.
      // User can click the toolbar icon or use the side panel option instead.
    } catch (error) {
      // Fallback failed - user will need to click the extension icon
      console.error('Failed to open popup:', error);
    } finally {
      // Clear the pending creation flag
      pendingPopupCreation = null;
    }
  })();

  // Wait for the window creation to complete
  await pendingPopupCreation;
}

// Get pending approval by ID (called by popup to get approval details)
async function handleGetApproval(payload: any = {}): Promise<MessageResponse> {
  const { approvalId } = payload;

  if (approvalId) {
    // Get specific approval
    const approvals = await getPendingApprovals();
    const approval = approvals.find((a) => a.id === approvalId);
    if (!approval) {
      return { success: false, error: 'Approval not found' };
    }
    return { success: true, data: approval };
  } else {
    // Get first pending approval (for when popup opens normally)
    const approvals = await getPendingApprovals();
    if (approvals.length === 0) {
      return { success: true, data: null };
    }
    return { success: true, data: approvals[0] };
  }
}

// Resolve pending approval (called by popup when user approves/rejects)
async function handleResolveApproval(payload: any = {}): Promise<MessageResponse> {
  const { approvalId, approved } = payload;

  await updateApprovalStatus(approvalId, approved ? 'approved' : 'rejected');
  await removePendingApproval(approvalId);

  // Resolve the in-memory promise if it exists
  const resolver = approvalResolvers.get(approvalId);
  if (resolver) {
    approvalResolvers.delete(approvalId);
    resolver.resolve(approved);
  }

  return { success: true, data: null };
}

async function beginApprovalRequest(
  approval: StoredApproval,
  resolve: (approved: boolean) => void,
  reject: (error: Error) => void
): Promise<void> {
  approvalResolvers.set(approval.id, { resolve, reject });

  try {
    await savePendingApproval(approval);
    await openExtensionPopup();
    await updateApprovalStatus(approval.id, 'awaiting_user');
  } catch (error) {
    approvalResolvers.delete(approval.id);
    reject(error instanceof Error ? error : new Error(String(error)));
    return;
  }

  setTimeout(
    async () => {
      if (approvalResolvers.has(approval.id)) {
        approvalResolvers.delete(approval.id);
        await updateApprovalStatus(approval.id, 'timed_out');
        await removePendingApproval(approval.id);
        resolve(false);
      }
    },
    5 * 60 * 1000
  );
}

// Helper functions to show approval popups
async function showApprovalPopup(origin: string, chainId: string): Promise<boolean> {
  const approvalId = generateApprovalId();

  return new Promise((resolve, reject) => {
    const approval: StoredApproval = {
      id: approvalId,
      type: 'connection',
      origin,
      data: { chainId },
      createdAt: Date.now(),
      status: 'pending',
    };
    void beginApprovalRequest(approval, resolve, reject);
  });
}

async function showTransactionApproval(signDoc: any, origin: string = ''): Promise<boolean> {
  const approvalId = generateApprovalId();

  return new Promise((resolve, reject) => {
    const approval: StoredApproval = {
      id: approvalId,
      type: 'transaction',
      origin,
      data: { signDoc },
      createdAt: Date.now(),
      status: 'pending',
    };
    void beginApprovalRequest(approval, resolve, reject);
  });
}

async function showSigningApproval(data: any, origin: string = ''): Promise<boolean> {
  const approvalId = generateApprovalId();

  return new Promise((resolve, reject) => {
    const approval: StoredApproval = {
      id: approvalId,
      type: 'signing',
      origin,
      data: { message: data },
      createdAt: Date.now(),
      status: 'pending',
    };
    void beginApprovalRequest(approval, resolve, reject);
  });
}

async function registerSidePanelContextMenu(): Promise<void> {
  if (!chrome.contextMenus) return;

  try {
    await chrome.contextMenus.remove(SIDE_PANEL_MENU_ID);
  } catch {
    // Ignore if the menu was not created yet.
  }

  chrome.contextMenus.create({
    id: SIDE_PANEL_MENU_ID,
    title: 'Open Vidulum in side panel',
    contexts: ['action'],
  });
}

async function wipeLegacySessionOnWorkerStart(): Promise<void> {
  try {
    await EncryptedStorage.wipeLegacyPasswordlessSession();
  } catch {
    // Session wipe must not block service-worker startup.
  }
}

if (chrome.runtime?.onInstalled) {
  chrome.runtime.onInstalled.addListener(() => {
    void registerSidePanelContextMenu();
    void wipeLegacySessionOnWorkerStart();
  });
}

if (chrome.runtime?.onStartup) {
  chrome.runtime.onStartup.addListener(() => {
    void wipeLegacySessionOnWorkerStart();
  });
}

void wipeLegacySessionOnWorkerStart();

if (chrome.contextMenus?.onClicked) {
  chrome.contextMenus.onClicked.addListener((info, tab) => {
    if (info.menuItemId === SIDE_PANEL_MENU_ID) {
      const sidePanel = (chrome as typeof chrome & { sidePanel?: any }).sidePanel;
      if (!sidePanel?.open) return;
      if (tab?.id !== undefined) {
        void sidePanel.open({ tabId: tab.id });
      } else if (tab?.windowId !== undefined) {
        void sidePanel.open({ windowId: tab.windowId });
      }
    }
  });
}

void registerSidePanelContextMenu();

// Auto-lock on browser close
browser.runtime.onSuspend.addListener(() => {
  clearPendingKeyringHandoff();
  sessionManager.clearKeyring();
});
