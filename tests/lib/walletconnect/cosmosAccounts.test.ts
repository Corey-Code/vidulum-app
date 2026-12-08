import { toByteArray } from 'base64-js';
import * as secp256k1 from '@noble/secp256k1';
import {
  formatCosmosGetAccountsResult,
  isCompressedSecp256k1PubkeyBase64,
  jsonSafeWcResult,
} from '@/lib/walletconnect/cosmosAccounts';

/**
 * Mirrors interchain-kit WCCosmosWallet.getAccount consumption of the WC result.
 */
function consumeLikeWcCosmosWallet(accounts: unknown): {
  address: string;
  algo: string;
  pubkey: Uint8Array;
  username: string;
} {
  if (!Array.isArray(accounts) || !accounts[0]) {
    throw new Error('expected accounts array');
  }
  const row = accounts[0] as {
    address: string;
    algo: string;
    pubkey: string;
  };
  return {
    address: row.address,
    algo: 'secp256k1',
    pubkey: toByteArray(row.pubkey),
    username: '',
  };
}

describe('cosmos_getAccounts WC result shape', () => {
  const priv = new Uint8Array(32).fill(7);
  const pub = secp256k1.getPublicKey(priv, true);

  it('formats a JSON-safe result WCCosmosWallet can consume', () => {
    const result = formatCosmosGetAccountsResult({
      address: 'bze1qqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqnrql8a',
      pubkeyBytes: pub,
      algo: 'secp256k1',
    });

    expect(result).toHaveLength(1);
    expect(result[0].algo).toBe('secp256k1');
    expect(typeof result[0].pubkey).toBe('string');
    expect(isCompressedSecp256k1PubkeyBase64(result[0].pubkey)).toBe(true);

    // Must survive JSON-RPC encoding (no Buffer / Uint8Array).
    const encoded = jsonSafeWcResult(result);
    expect(JSON.stringify(encoded)).toContain('"pubkey"');

    const consumed = consumeLikeWcCosmosWallet(encoded);
    expect(consumed.address).toBe(result[0].address);
    expect(consumed.pubkey.length).toBe(33);
    expect(Buffer.from(consumed.pubkey).equals(Buffer.from(pub))).toBe(true);
  });

  it('rejects uncompressed or empty pubkeys', () => {
    const uncompressed = secp256k1.getPublicKey(priv, false);
    expect(() =>
      formatCosmosGetAccountsResult({
        address: 'bze1abc',
        pubkeyBytes: uncompressed,
      })
    ).toThrow(/compressed secp256k1/);

    expect(() =>
      formatCosmosGetAccountsResult({
        address: 'bze1abc',
        pubkeyBytes: new Uint8Array(),
      })
    ).toThrow(/missing pubkey/);
  });

  it('rejects hex-looking pubkeys that are not valid compressed base64', () => {
    expect(isCompressedSecp256k1PubkeyBase64(Buffer.from(pub).toString('hex'))).toBe(false);
  });
});
