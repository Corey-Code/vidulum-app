/**
 * @jest-environment node
 *
 * CosmJS wallet.serialize uses libsodium, which rejects jsdom Uint8Array values.
 * Node environment matches the runtime types CosmJS expects.
 *
 * Regression: unlocked session payloads must not decrypt with an empty password.
 */

import { DirectSecp256k1HdWallet } from '@cosmjs/proto-signing';
import { Secp256k1HdWallet } from '@cosmjs/amino';
import { Keyring } from '@/lib/crypto/keyring';
import { EncryptedStorage } from '@/lib/storage/encrypted-storage';

// Test mnemonic - DO NOT USE IN PRODUCTION
const TEST_MNEMONIC =
  'abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about';
const SESSION_PASSWORD = 'session-test-password';

describe('Keyring session serialize', () => {
  it('rejects serialize and restore without a password', async () => {
    const keyring = new Keyring();
    await keyring.createFromMnemonic(TEST_MNEMONIC, 'bze', [0]);

    await expect(keyring.serialize('')).rejects.toThrow(/Password is required/);

    const serialized = await keyring.serialize(SESSION_PASSWORD);
    const restored = new Keyring();
    await expect(restored.restoreFromSerialized(serialized, '')).rejects.toThrow(
      /Password is required/
    );
  }, 30000);

  it('does not produce a CosmJS payload that decrypts with an empty password', async () => {
    const keyring = new Keyring();
    await keyring.createFromMnemonic(TEST_MNEMONIC, 'bze', [0]);

    const serialized = await keyring.serialize(SESSION_PASSWORD);
    const data = JSON.parse(serialized) as { serialized: string; aminoSerialized: string };

    // Old behavior: serialize('') / deserialize('') recovered the BIP39 mnemonic.
    await expect(DirectSecp256k1HdWallet.deserialize(data.serialized, '')).rejects.toThrow();
    await expect(Secp256k1HdWallet.deserialize(data.aminoSerialized, '')).rejects.toThrow();

    const restoredDirect = await DirectSecp256k1HdWallet.deserialize(
      data.serialized,
      SESSION_PASSWORD
    );
    expect(restoredDirect.mnemonic === TEST_MNEMONIC).toBe(true);

    const restoredKeyring = new Keyring();
    await restoredKeyring.restoreFromSerialized(serialized, SESSION_PASSWORD);
    expect(restoredKeyring.getAccounts()[0]?.address.startsWith('bze')).toBe(true);
  }, 30000);

  it('stores a wrapped session payload that an empty password cannot decrypt', async () => {
    const keyring = new Keyring();
    await keyring.createFromMnemonic(TEST_MNEMONIC, 'bze', [0]);

    const serialized = await keyring.serialize(SESSION_PASSWORD);
    const wrapped = await EncryptedStorage.encryptSessionSecret(serialized, SESSION_PASSWORD);

    expect(EncryptedStorage.isLegacyPasswordlessSessionPayload(wrapped)).toBe(false);
    expect(EncryptedStorage.isLegacyPasswordlessSessionPayload(serialized)).toBe(true);

    await expect(EncryptedStorage.decryptSessionSecret(wrapped, '')).rejects.toThrow(
      /Password is required/
    );
    const unwrapped = await EncryptedStorage.decryptSessionSecret(wrapped, SESSION_PASSWORD);
    await expect(
      DirectSecp256k1HdWallet.deserialize(JSON.parse(unwrapped).serialized, '')
    ).rejects.toThrow();
  }, 30000);
});
