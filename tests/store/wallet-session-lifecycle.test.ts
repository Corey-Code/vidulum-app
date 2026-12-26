/**
 * @jest-environment node
 *
 * CosmJS wallet setup uses libsodium, which rejects jsdom Uint8Array values.
 *
 * Regression: lock forgets the in-memory password and clears session storage;
 * initialize wipes a leftover empty-password session blob.
 */

import { mockBrowser } from '../setup';
import { EncryptedStorage } from '@/lib/storage/encrypted-storage';
import { useWalletStore } from '@/store/walletStore';
import { MessageType } from '@/types/messages';

const TEST_MNEMONIC =
  'abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about';
const TEST_PASSWORD = 'session-lifecycle-password';

const LEGACY_BLOB = JSON.stringify({
  serialized: '{"type":"directsecp256k1hdwallet-v1"}',
  aminoSerialized: '{"type":"secp256k1hdwallet-v1"}',
});

const localStore: Record<string, unknown> = {};
const sessionStore: Record<string, unknown> = {};

function installMemoryStorage(): void {
  mockBrowser.storage.local.get.mockImplementation(async (key?: string | string[] | null) => {
    if (!key) return { ...localStore };
    if (Array.isArray(key)) {
      return Object.fromEntries(key.map((entry) => [entry, localStore[entry]]));
    }
    return { [key]: localStore[key] };
  });
  mockBrowser.storage.local.set.mockImplementation(async (data: Record<string, unknown>) => {
    Object.assign(localStore, data);
  });
  mockBrowser.storage.local.remove.mockImplementation(async (key: string | string[]) => {
    for (const entry of Array.isArray(key) ? key : [key]) {
      delete localStore[entry];
    }
  });

  mockBrowser.storage.session.get.mockImplementation(async (key?: string | string[] | null) => {
    if (!key) return { ...sessionStore };
    if (Array.isArray(key)) {
      return Object.fromEntries(key.map((entry) => [entry, sessionStore[entry]]));
    }
    return { [key]: sessionStore[key] };
  });
  mockBrowser.storage.session.set.mockImplementation(async (data: Record<string, unknown>) => {
    Object.assign(sessionStore, data);
  });
  mockBrowser.storage.session.remove.mockImplementation(async (key: string | string[]) => {
    for (const entry of Array.isArray(key) ? key : [key]) {
      delete sessionStore[entry];
    }
  });
}

async function waitForMessage(type: MessageType): Promise<void> {
  for (let i = 0; i < 40; i++) {
    const found = mockBrowser.runtime.sendMessage.mock.calls.some(
      ([message]) => message?.type === type
    );
    if (found) return;
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
  throw new Error(`Timed out waiting for ${type}`);
}

describe('Wallet session lifecycle', () => {
  beforeEach(async () => {
    for (const key of Object.keys(localStore)) delete localStore[key];
    for (const key of Object.keys(sessionStore)) delete sessionStore[key];
    installMemoryStorage();
    mockBrowser.runtime.sendMessage.mockImplementation(async (message: { type?: string }) => {
      if (message?.type === MessageType.SYNC_KEYRING || message?.type === MessageType.LOCK_WALLET) {
        return { success: true };
      }
      return { success: false, error: 'Wallet is locked' };
    });

    useWalletStore.setState({
      phase: { status: 'booting' },
      isDemo: false,
      isInitialized: false,
      isLocked: true,
      accounts: [],
      selectedAccount: null,
      keyring: null,
    });
  });

  it('clears the in-memory password and session storage on lock', async () => {
    await useWalletStore.getState().importWallet(TEST_MNEMONIC, TEST_PASSWORD);
    await waitForMessage(MessageType.SYNC_KEYRING);
    expect(useWalletStore.getState().phase.status).toBe('unlocked');
    expect(typeof sessionStore.serializedWallet).toBe('string');
    expect(EncryptedStorage.isLegacyPasswordlessSessionPayload(String(sessionStore.serializedWallet))).toBe(
      false
    );

    const wrappedBlob = String(sessionStore.serializedWallet);
    const sessionId = sessionStore.vidulum_session;

    await useWalletStore.getState().lock();
    await waitForMessage(MessageType.LOCK_WALLET);

    expect(useWalletStore.getState().phase.status).toBe('locked');
    expect(useWalletStore.getState().keyring).toBeNull();
    expect(sessionStore.serializedWallet).toBeUndefined();
    expect(sessionStore.vidulum_session).toBeUndefined();
    expect(mockBrowser.runtime.sendMessage).toHaveBeenCalledWith({
      type: MessageType.LOCK_WALLET,
    });

    // Re-seed the encrypted blob as if session storage survived. Without the
    // in-memory password, initialize must not restore the wallet.
    sessionStore.vidulum_session = sessionId;
    sessionStore.serializedWallet = wrappedBlob;
    sessionStore.lastActivity = Date.now();

    await useWalletStore.getState().initialize();

    expect(useWalletStore.getState().phase.status).toBe('locked');
    expect(useWalletStore.getState().keyring).toBeNull();
  }, 60000);

  it('does not send the user password when syncing the keyring after unlock', async () => {
    await useWalletStore.getState().importWallet(TEST_MNEMONIC, TEST_PASSWORD);
    await waitForMessage(MessageType.SYNC_KEYRING);

    const syncCalls = mockBrowser.runtime.sendMessage.mock.calls.filter(
      ([message]) => message?.type === MessageType.SYNC_KEYRING
    );
    expect(syncCalls.length).toBeGreaterThan(0);
    for (const [message] of syncCalls) {
      expect(message.payload.password).toBeUndefined();
      expect(message.payload.exportPassword).toEqual(expect.any(String));
      expect(message.payload.exportPassword).not.toBe(TEST_PASSWORD);
      expect(JSON.stringify(message)).not.toContain(TEST_PASSWORD);
    }
  }, 60000);

  it('wipes a legacy empty-password session blob on initialize', async () => {
    localStore.vidulum_app = { encryptedMnemonic: 'present' };
    sessionStore.vidulum_session = 'legacy-session';
    sessionStore.serializedWallet = LEGACY_BLOB;
    sessionStore.lastActivity = Date.now();

    await useWalletStore.getState().initialize();

    expect(sessionStore.serializedWallet).toBeUndefined();
    expect(sessionStore.vidulum_session).toBeUndefined();
    expect(useWalletStore.getState().phase.status).toBe('locked');
    expect(useWalletStore.getState().keyring).toBeNull();
  }, 30000);
});
