import { toByteArray } from 'base64-js';
import { Keyring } from '@/lib/crypto/keyring';
import { executeWcRequest } from '@/lib/walletconnect/signers';

describe('live-shaped cosmos_getAccounts from real Keyring', () => {
  it('returns WCCosmosWallet-consumable payload for beezee-1', async () => {
    const mnemonic =
      'abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about';
    const keyring = new Keyring();
    await keyring.createFromMnemonic(mnemonic, 'bze', [0]);
    const result = (await executeWcRequest(
      'cosmos:beezee-1',
      'cosmos_getAccounts',
      [],
      { keyring, accountIndex: 0 }
    )) as Array<{ address: string; algo: string; pubkey: string }>;

    expect(Array.isArray(result)).toBe(true);
    expect(result[0].algo).toBe('secp256k1');
    expect(result[0].address.startsWith('bze1')).toBe(true);
    const bytes = toByteArray(result[0].pubkey);
    expect(bytes.length).toBe(33);
    expect([0x02, 0x03]).toContain(bytes[0]);
    // JSON-safe — WalletConnect JSON-RPC must not carry Uint8Array
    expect(JSON.parse(JSON.stringify(result))[0].pubkey).toBe(result[0].pubkey);
    // eslint-disable-next-line no-console
    console.log('REAL_GETACCOUNTS', JSON.stringify(result[0]));
  });
});
