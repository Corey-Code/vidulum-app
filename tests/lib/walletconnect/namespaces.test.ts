import {
  buildSupportedNamespaces,
  isAutoApprovableWcMethod,
  isSupportedWcMethod,
  summarizeSession,
} from '@/lib/walletconnect/namespaces';
import { SOLANA_MAINNET_CAIP2, WC_AUTO_APPROVE_METHODS } from '@/lib/walletconnect/config';

describe('walletconnect namespaces', () => {
  const input = {
    enabledCosmosChainIds: ['cosmoshub-4', 'osmosis-1'],
    enabledEvmChainIds: [1, 8453],
    includeSolana: true,
    accounts: {
      cosmosAddressByChainId: {
        'cosmoshub-4': 'cosmos1abc',
        'osmosis-1': 'osmo1abc',
      },
      evmAddressByChainId: {
        1: '0xabc',
        8453: '0xabc',
      },
      solanaAddress: 'SoL111111111111111111111111111111111111111',
    },
  };

  it('builds cosmos, eip155, and solana supported namespaces', () => {
    const supported = buildSupportedNamespaces(input);
    expect(supported.cosmos?.chains).toEqual(['cosmos:cosmoshub-4', 'cosmos:osmosis-1']);
    expect(supported.cosmos?.accounts).toContain('cosmos:cosmoshub-4:cosmos1abc');
    expect(supported.cosmos?.methods).toContain('cosmos_signDirect');
    expect(supported.eip155?.chains).toEqual(['eip155:1', 'eip155:8453']);
    expect(supported.eip155?.methods).toContain('personal_sign');
    expect(supported.eip155?.methods).toContain('eth_sendTransaction');
    expect(supported.solana?.chains).toEqual([SOLANA_MAINNET_CAIP2]);
    expect(supported.solana?.methods).toContain('solana_signTransaction');
  });

  it('omits empty namespaces when no accounts', () => {
    const empty = buildSupportedNamespaces({
      enabledCosmosChainIds: ['cosmoshub-4'],
      enabledEvmChainIds: [1],
      includeSolana: false,
      accounts: {
        cosmosAddressByChainId: {},
        evmAddressByChainId: {},
      },
    });
    expect(empty.cosmos).toBeUndefined();
    expect(empty.eip155).toBeUndefined();
    expect(empty.solana).toBeUndefined();
  });

  it('drops chain ids that lack matching accounts', () => {
    const partial = buildSupportedNamespaces({
      enabledCosmosChainIds: ['cosmoshub-4', 'injective-1'],
      enabledEvmChainIds: [1, 137],
      includeSolana: false,
      accounts: {
        cosmosAddressByChainId: { 'cosmoshub-4': 'cosmos1abc' },
        evmAddressByChainId: { 1: '0xabc' },
      },
    });
    expect(partial.cosmos?.chains).toEqual(['cosmos:cosmoshub-4']);
    expect(partial.cosmos?.accounts).toEqual(['cosmos:cosmoshub-4:cosmos1abc']);
    expect(partial.eip155?.chains).toEqual(['eip155:1']);
    expect(partial.eip155?.accounts).toEqual(['eip155:1:0xabc']);
  });

  it('gates methods by chain namespace', () => {
    expect(isSupportedWcMethod('cosmos:cosmoshub-4', 'cosmos_signAmino')).toBe(true);
    expect(isSupportedWcMethod('cosmos:cosmoshub-4', 'personal_sign')).toBe(false);
    expect(isSupportedWcMethod('eip155:1', 'personal_sign')).toBe(true);
    expect(isSupportedWcMethod('eip155:1', 'eth_signTransaction')).toBe(false);
    expect(isSupportedWcMethod('solana:5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp', 'solana_signMessage')).toBe(
      true
    );
    expect(isSupportedWcMethod('bip122:x', 'anything')).toBe(false);
  });

  it('auto-approves account probes but not signing methods', () => {
    for (const method of WC_AUTO_APPROVE_METHODS) {
      expect(isAutoApprovableWcMethod(method)).toBe(true);
    }
    expect(isAutoApprovableWcMethod('cosmos_signAmino')).toBe(false);
    expect(isAutoApprovableWcMethod('cosmos_signDirect')).toBe(false);
    expect(isAutoApprovableWcMethod('personal_sign')).toBe(false);
    expect(isAutoApprovableWcMethod('eth_sendTransaction')).toBe(false);
  });

  it('summarizes active sessions', () => {
    const summary = summarizeSession({
      topic: 'topic-1',
      expiry: 1_700_000_000,
      peer: { metadata: { name: 'Demo', url: 'https://demo.dapp', icons: ['https://i'] } },
      namespaces: {
        eip155: {
          accounts: ['eip155:1:0xabc'],
          methods: ['personal_sign'],
          events: [],
          chains: ['eip155:1'],
        },
      },
    });
    expect(summary.peerName).toBe('Demo');
    expect(summary.namespaces).toEqual(['eip155']);
    expect(summary.chains).toContain('eip155:1');
  });
});
