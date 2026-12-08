import { executeWcRequest, type SignerContext } from '@/lib/walletconnect/signers';

describe('walletconnect signers routing', () => {
  const ctx = {
    keyring: {} as SignerContext['keyring'],
    accountIndex: 0,
  };

  it('rejects unsupported methods before touching the keyring', async () => {
    await expect(
      executeWcRequest('eip155:1', 'eth_signTransaction', [], ctx)
    ).rejects.toThrow(/Unsupported WalletConnect method/);

    await expect(
      executeWcRequest('cosmos:cosmoshub-4', 'cosmos_signArbitrary', {}, ctx)
    ).rejects.toThrow(/Unsupported WalletConnect method/);

    await expect(
      executeWcRequest('unknown:1', 'personal_sign', [], ctx)
    ).rejects.toThrow(/Unsupported WalletConnect method/);
  });
});
