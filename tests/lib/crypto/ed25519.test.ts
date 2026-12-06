/**
 * Ed25519 / Vyrion crypto tests
 */

import {
  deriveEd25519KeyPair,
  getEd25519DerivationPath,
  isValidVyrionAddress,
  encodeVyrionAddress,
  decodeVyrionAddress,
  vyrionAddressHash,
  signEd25519,
  verifyEd25519,
  doubleSha256,
} from '@/lib/crypto/ed25519';
import { VYRION_PROVISIONAL_COIN_TYPE, VYRION_ADDR_VERSION } from '@/lib/networks/ed25519';
import { signVyrionTransfer, vyrionTxid } from '@/lib/ed25519/transaction';

const TEST_MNEMONIC =
  'abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about';

describe('Ed25519 / Vyrion crypto', () => {
  describe('getEd25519DerivationPath', () => {
    it('returns provisional BIP44 path for account 0', () => {
      expect(getEd25519DerivationPath(0)).toBe(
        `m/44'/${VYRION_PROVISIONAL_COIN_TYPE}'/0'/0'/0'`
      );
    });

    it('returns provisional BIP44 path for account 1', () => {
      expect(getEd25519DerivationPath(1)).toBe(
        `m/44'/${VYRION_PROVISIONAL_COIN_TYPE}'/1'/0'/0'`
      );
    });
  });

  describe('deriveEd25519KeyPair', () => {
    it('derives consistent keypairs', async () => {
      const a = await deriveEd25519KeyPair(TEST_MNEMONIC, 0);
      const b = await deriveEd25519KeyPair(TEST_MNEMONIC, 0);
      expect(a.address).toBe(b.address);
      expect(a.publicKey).toEqual(b.publicKey);
      expect(a.privateKey).toEqual(b.privateKey);
    });

    it('derives different addresses for different account indices', async () => {
      const a0 = await deriveEd25519KeyPair(TEST_MNEMONIC, 0);
      const a1 = await deriveEd25519KeyPair(TEST_MNEMONIC, 1);
      expect(a0.address).not.toBe(a1.address);
    });

    it('produces Vyrion mainnet addresses starting with V', async () => {
      const kp = await deriveEd25519KeyPair(TEST_MNEMONIC, 0);
      expect(kp.address.startsWith('V')).toBe(true);
      expect(isValidVyrionAddress(kp.address, VYRION_ADDR_VERSION)).toBe(true);
      expect(kp.publicKey.length).toBe(32);
      expect(kp.privateKey.length).toBe(32);
    });
  });

  describe('address encoding', () => {
    it('matches SHA256(pubkey)[:20] payload hash (not hash160)', () => {
      const pk = new Uint8Array(32);
      pk[0] = 0x29;
      pk[1] = 0x65;
      const hash = vyrionAddressHash(pk);
      expect(hash.length).toBe(20);
      const addr = encodeVyrionAddress(pk, VYRION_ADDR_VERSION);
      const decoded = decodeVyrionAddress(addr);
      expect(decoded?.version).toBe(VYRION_ADDR_VERSION);
      expect(decoded?.hash).toEqual(hash);
    });

    it('validates known mainnet explorer address', () => {
      expect(isValidVyrionAddress('VXuG3Km3Y4PAx5FYHUUxY2QyTS8jwpQa75')).toBe(true);
    });

    it('rejects invalid addresses', () => {
      expect(isValidVyrionAddress('')).toBe(false);
      expect(isValidVyrionAddress('invalid')).toBe(false);
      expect(isValidVyrionAddress('bc1qar0srrr7xfkvy5l643lydnw9re59gtzzwf5mdq')).toBe(false);
    });
  });

  describe('signVyrionTransfer', () => {
    it('builds a transfer that round-trips txid and signature size', async () => {
      const kp = await deriveEd25519KeyPair(TEST_MNEMONIC, 0);
      const to = await deriveEd25519KeyPair(TEST_MNEMONIC, 1);
      const signed = signVyrionTransfer({
        networkId: 1448694321,
        fromPublicKey: kp.publicKey,
        fromPrivateKey: kp.privateKey,
        toAddress: to.address,
        amount: 100_000_000n,
        fee: 1490n,
        nonce: 0n,
        memo: 'hi',
        addrVersion: VYRION_ADDR_VERSION,
      });

      expect(signed.hex.length).toBeGreaterThan(100);
      expect(signed.txid).toBe(vyrionTxid(signed.bytes));
      expect(signed.txid).toMatch(/^[0-9a-f]{64}$/);

      // Signature verifies over dsha256(unsigned)
      const unsignedLen = signed.bytes.length - 65;
      const unsigned = signed.bytes.slice(0, unsignedLen);
      const sig = signed.bytes.slice(unsignedLen + 1);
      const ok = verifyEd25519(kp.publicKey, doubleSha256(unsigned), sig);
      expect(ok).toBe(true);
    });

    it('signs arbitrary messages with Ed25519', async () => {
      const kp = await deriveEd25519KeyPair(TEST_MNEMONIC, 0);
      const msg = new TextEncoder().encode('hello');
      const sig = signEd25519(kp.privateKey, msg);
      expect(sig.length).toBe(64);
      expect(verifyEd25519(kp.publicKey, msg, sig)).toBe(true);
    });
  });
});
