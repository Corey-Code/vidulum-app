/**
 * @jest-environment node
 *
 * Privileged background messages must reject content-script senders.
 * GET_BACKGROUND_KEYRING must not return the CosmJS export and its password together.
 */

import { mockBrowser } from '../setup';
import { Keyring } from '@/lib/crypto/keyring';
import { isTrustedExtensionUiSender } from '@/lib/extension/trusted-sender';
import { MessageType } from '@/types/messages';

const TEST_MNEMONIC =
  'abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about';

const CONTENT_SCRIPT_SENDER = {
  id: 'test-extension-id',
  url: 'https://evil.example/app',
  origin: 'https://evil.example',
  tab: { id: 9, url: 'https://evil.example/app' },
};

const POPUP_SENDER = {
  id: 'test-extension-id',
  url: 'chrome-extension://test-extension-id/src/popup/index.html',
};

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

type MessageListener = (
  message: { type: MessageType; payload?: unknown },
  sender: unknown
) => Promise<{ success: boolean; data?: any; error?: string }>;

describe('isTrustedExtensionUiSender', () => {
  it('accepts popup and side-panel senders from this extension', () => {
    expect(isTrustedExtensionUiSender(POPUP_SENDER)).toBe(true);
    expect(isTrustedExtensionUiSender({ id: 'test-extension-id' })).toBe(true);
  });

  it('rejects content scripts and foreign extensions', () => {
    expect(isTrustedExtensionUiSender(CONTENT_SCRIPT_SENDER)).toBe(false);
    expect(
      isTrustedExtensionUiSender({
        id: 'other-extension',
        url: 'chrome-extension://test-extension-id/src/popup/index.html',
      })
    ).toBe(false);
    expect(isTrustedExtensionUiSender(undefined)).toBe(false);
  });
});

describe('Privileged background messages', () => {
  let listener: MessageListener;
  let onInstalled: (() => void) | undefined;
  let onStartup: (() => void) | undefined;

  beforeAll(async () => {
    installMemoryStorage();
    await import('@/background/service-worker');
    const registered = mockBrowser.runtime.onMessage.addListener.mock.calls[0]?.[0];
    if (!registered) {
      throw new Error('Background message listener was not registered');
    }
    listener = registered;
    onInstalled = mockBrowser.runtime.onInstalled.addListener.mock.calls[0]?.[0];
    onStartup = mockBrowser.runtime.onStartup.addListener.mock.calls[0]?.[0];
  });

  beforeEach(() => {
    for (const key of Object.keys(localStore)) delete localStore[key];
    for (const key of Object.keys(sessionStore)) delete sessionStore[key];
    installMemoryStorage();
  });

  async function syncUnlockedKeyring(): Promise<void> {
    const keyring = new Keyring();
    await keyring.createFromMnemonic(TEST_MNEMONIC, 'bze', [0]);
    const exportPassword = 'one-time-export-password-for-sync';
    const serializedKeyring = await keyring.serialize(exportPassword);
    const response = await listener(
      {
        type: MessageType.SYNC_KEYRING,
        payload: { serializedKeyring, exportPassword },
      },
      POPUP_SENDER
    );
    expect(response.success).toBe(true);
  }

  it('rejects content scripts on privileged keyring, lock, and unlock messages', async () => {
    const privileged = [
      { type: MessageType.SYNC_KEYRING, payload: { serializedKeyring: '{}', exportPassword: 'x' } },
      { type: MessageType.GET_BACKGROUND_KEYRING },
      { type: MessageType.GET_BACKGROUND_KEYRING_SECRET, payload: { handoffId: 'handoff' } },
      { type: MessageType.UNLOCK_WALLET, payload: { password: 'user-password' } },
      { type: MessageType.LOCK_WALLET },
    ];

    for (const message of privileged) {
      const response = await listener(message, CONTENT_SCRIPT_SENDER);
      expect(response).toEqual({ success: false, error: 'Unauthorized' });
    }
  });

  it('does not accept the user password on SYNC_KEYRING', async () => {
    const response = await listener(
      {
        type: MessageType.SYNC_KEYRING,
        payload: {
          serializedKeyring: '{"v":1}',
          password: 'user-password',
        },
      },
      POPUP_SENDER
    );
    expect(response.success).toBe(false);
    expect(response.error).toMatch(/password/i);
  });

  it('returns the CosmJS export and its password in separate trusted responses', async () => {
    await syncUnlockedKeyring();

    const exportResponse = await listener({ type: MessageType.GET_BACKGROUND_KEYRING }, POPUP_SENDER);
    expect(exportResponse.success).toBe(true);
    expect(typeof exportResponse.data?.serializedKeyring).toBe('string');
    expect(typeof exportResponse.data?.handoffId).toBe('string');
    expect(exportResponse.data?.exportPassword).toBeUndefined();

    const secretResponse = await listener(
      {
        type: MessageType.GET_BACKGROUND_KEYRING_SECRET,
        payload: { handoffId: exportResponse.data.handoffId },
      },
      POPUP_SENDER
    );
    expect(secretResponse.success).toBe(true);
    expect(typeof secretResponse.data?.exportPassword).toBe('string');
    expect(secretResponse.data?.serializedKeyring).toBeUndefined();

    const restored = new Keyring();
    await restored.restoreFromSerialized(
      exportResponse.data.serializedKeyring,
      secretResponse.data.exportPassword
    );
    expect(restored.getAccounts()[0]?.address.startsWith('bze')).toBe(true);

    const replay = await listener(
      {
        type: MessageType.GET_BACKGROUND_KEYRING_SECRET,
        payload: { handoffId: exportResponse.data.handoffId },
      },
      POPUP_SENDER
    );
    expect(replay.success).toBe(false);
  }, 30000);

  it('wipes a leftover legacy session blob on install and startup', async () => {
    const seedLegacy = () => {
      sessionStore.vidulum_session = 'legacy-session';
      sessionStore.serializedWallet = JSON.stringify({
        serialized: '{"type":"directsecp256k1hdwallet-v1"}',
      });
      sessionStore.lastActivity = Date.now();
    };
    const waitForWipe = async () => {
      for (let i = 0; i < 20; i++) {
        if (!sessionStore.serializedWallet && !sessionStore.vidulum_session) return;
        await new Promise((resolve) => setTimeout(resolve, 10));
      }
    };

    seedLegacy();
    expect(typeof onInstalled).toBe('function');
    onInstalled?.();
    await waitForWipe();
    expect(sessionStore.serializedWallet).toBeUndefined();
    expect(sessionStore.vidulum_session).toBeUndefined();

    seedLegacy();
    expect(typeof onStartup).toBe('function');
    onStartup?.();
    await waitForWipe();
    expect(sessionStore.serializedWallet).toBeUndefined();
    expect(sessionStore.vidulum_session).toBeUndefined();
  });
});
