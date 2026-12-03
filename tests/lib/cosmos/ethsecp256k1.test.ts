/**
 * ethsecp256k1 / Injective address helpers
 */

import { Keyring } from '@/lib/crypto/keyring';
import {
  bech32ToEthHex,
  encodeInjectivePubkey,
  ethHexToBech32,
  INJECTIVE_ETH_SECP_PUBKEY_TYPE_URL,
  isEthSecpCosmosPrefix,
} from '@/lib/cosmos/ethsecp256k1';
import { networkRegistry } from '@/lib/networks';

const TEST_MNEMONIC =
  'abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about';

describe('ethsecp256k1 Injective helpers', () => {
  it('recognizes inj as an ethsecp cosmos prefix', () => {
    expect(isEthSecpCosmosPrefix('inj')).toBe(true);
    expect(isEthSecpCosmosPrefix('bze')).toBe(false);
  });

  it('round-trips eth hex ↔ inj bech32', () => {
    const eth = '0xAF79152AC5dF276D9A8e1E2E22822f9713474902';
    const inj = ethHexToBech32(eth, 'inj');
    expect(inj).toBe('inj14au322k9munkmx5wrchz9q30juf5wjgz2cfqku');
    expect(bech32ToEthHex(inj).toLowerCase()).toBe(eth.toLowerCase());
  });

  it('encodes Injective ethsecp pubkey type URL', () => {
    const compressed = new Uint8Array(33);
    compressed[0] = 0x02;
    const any = encodeInjectivePubkey(compressed);
    expect(any.typeUrl).toBe(INJECTIVE_ETH_SECP_PUBKEY_TYPE_URL);
    expect(any.value.length).toBeGreaterThan(0);
  });

  it('derives inj address from the same coin-type-60 key as EVM', async () => {
    const keyring = new Keyring();
    await keyring.createFromMnemonic(TEST_MNEMONIC, 'bze', [0]);
    const evm = await keyring.deriveEvmAccount('eth-mainnet', 1, 0);
    const inj = await keyring.deriveEthSecpAddress('inj', 0);

    expect(inj.startsWith('inj1')).toBe(true);
    expect(bech32ToEthHex(inj).toLowerCase()).toBe(evm.address.toLowerCase());
    expect(keyring.getEthSecpAddress('inj', 0)).toBe(inj);
    // Second call should hit cache / EVM rewrite path
    await expect(keyring.deriveEthSecpAddress('inj', 0)).resolves.toBe(inj);
  });

  it('refuses coin-118 convertAddress into inj', async () => {
    const keyring = new Keyring();
    await keyring.createFromMnemonic(TEST_MNEMONIC, 'bze', [0]);
    const cosmos = keyring.getAccounts()[0];
    expect(() => Keyring.convertAddress(cosmos.address, 'inj')).toThrow(
      /ethsecp256k1|coin type 60/
    );
  });

  it('keeps advertised injective-1 registry facts', () => {
    const network = networkRegistry.getCosmos('injective-1');
    expect(network).toBeDefined();
    expect(network?.decimals).toBe(18);
    expect(network?.coinType).toBe(60);
    expect(network?.enabled).toBe(true);
  });
});
