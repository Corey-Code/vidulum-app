import { buildApprovedNamespaces } from '@walletconnect/utils';
import { Keyring } from '@/lib/crypto/keyring';
import {
  expandNamespacesInputForProposal,
  proposedChainsFromProposal,
} from '@/lib/walletconnect/accounts';
import { approveNamespacesForProposal } from '@/lib/walletconnect/namespaces';
import type { BuildNamespacesInput } from '@/lib/walletconnect/types';

describe('walletconnect accounts / proposal expansion', () => {
  const dexLikeProposal = {
    id: 1,
    relays: [{ protocol: 'irn' }],
    proposer: {
      publicKey: 'ab',
      metadata: {
        name: 'BeeZee DEX',
        description: 'DEX',
        url: 'https://dex.getbze.com',
        icons: [],
      },
    },
    requiredNamespaces: {
      cosmos: {
        chains: [
          'cosmos:beezee-1',
          'cosmos:archway-1',
          'cosmos:osmosis-1',
          'cosmos:noble-1',
          'cosmos:atomone-1',
          'cosmos:injective-1',
        ],
        methods: ['cosmos_signAmino', 'cosmos_signDirect', 'cosmos_getAccounts'],
        events: ['accountsChanged', 'chainChanged'],
      },
    },
    optionalNamespaces: {},
  };

  it('extracts cosmos chain ids from required namespaces', () => {
    const proposed = proposedChainsFromProposal(dexLikeProposal as never);
    expect(proposed.cosmosChainIds).toEqual(
      expect.arrayContaining([
        'beezee-1',
        'archway-1',
        'osmosis-1',
        'noble-1',
        'atomone-1',
        'injective-1',
      ])
    );
  });

  it('expands disabled registry chains so required DEX namespaces can approve', () => {
    // Valid cosmoshub bech32 so Keyring.convertAddress can remap prefixes.
    const baseAddress = 'cosmos1qqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqnrql8a';
    const keyring = {
      getAccounts: () => [
        {
          id: 'a0',
          name: 'Account 1',
          address: baseAddress,
          pubKey: new Uint8Array(33).fill(2),
          algo: 'secp256k1',
          hdPath: "m/44'/118'/0'/0/0",
          accountIndex: 0,
        },
      ],
      getEthSecpAddress: (prefix: string) =>
        prefix === 'inj' ? 'inj1qqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqq6e7x5q' : undefined,
      getEvmAddress: () => undefined,
      getSvmAddress: () => undefined,
      getEvmAccount: () => undefined,
    } as unknown as Keyring;

    const enabledOnly: BuildNamespacesInput = {
      // Matches Vidulum defaults: archway + noble are off.
      enabledCosmosChainIds: ['beezee-1', 'osmosis-1', 'atomone-1', 'injective-1', 'cosmoshub-4'],
      enabledEvmChainIds: [],
      includeSolana: false,
      accounts: {
        cosmosAddressByChainId: {
          'beezee-1': Keyring.convertAddress(baseAddress, 'bze'),
          'osmosis-1': Keyring.convertAddress(baseAddress, 'osmo'),
          'atomone-1': Keyring.convertAddress(baseAddress, 'atone'),
          'injective-1': 'inj1qqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqq6e7x5q',
          'cosmoshub-4': baseAddress,
        },
        evmAddressByChainId: {},
      },
    };

    expect(() =>
      approveNamespacesForProposal(dexLikeProposal as never, enabledOnly)
    ).toThrow(/Non conforming namespaces/);

    const expanded = expandNamespacesInputForProposal(
      enabledOnly,
      dexLikeProposal as never,
      keyring,
      0
    );
    expect(expanded.enabledCosmosChainIds).toEqual(
      expect.arrayContaining(['archway-1', 'noble-1'])
    );
    expect(expanded.accounts.cosmosAddressByChainId['archway-1']).toMatch(/^archway1/);
    expect(expanded.accounts.cosmosAddressByChainId['noble-1']).toMatch(/^noble1/);

    const approved = approveNamespacesForProposal(dexLikeProposal as never, expanded);
    expect(approved.cosmos.chains).toEqual(
      expect.arrayContaining([
        'cosmos:beezee-1',
        'cosmos:archway-1',
        'cosmos:noble-1',
        'cosmos:osmosis-1',
      ])
    );

    // Sanity: same result via utils directly
    const viaUtils = buildApprovedNamespaces({
      proposal: dexLikeProposal as never,
      supportedNamespaces: {
        cosmos: {
          chains: expanded.enabledCosmosChainIds.map((id) => `cosmos:${id}`),
          methods: ['cosmos_signAmino', 'cosmos_signDirect', 'cosmos_getAccounts'],
          events: ['accountsChanged', 'chainChanged'],
          accounts: expanded.enabledCosmosChainIds
            .map((id) => {
              const addr = expanded.accounts.cosmosAddressByChainId[id];
              return addr ? `cosmos:${id}:${addr}` : null;
            })
            .filter((a): a is string => Boolean(a)),
        },
      },
    });
    expect(viaUtils.cosmos.accounts.length).toBeGreaterThanOrEqual(6);
  });
});
