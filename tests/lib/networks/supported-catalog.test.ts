/**
 * Supported network catalog tests
 *
 * Keeps the user-facing Settings/README list aligned with live registry
 * configs and rejects retired Solana endpoints.
 */

import {
  DEPRECATED_SVM_ENDPOINT_HOSTS,
  formatCatalogReviewMonth,
  getSupportedNetworkFamilyLabel,
  getSupportedNetworkFamilySummary,
  getSupportedNetworksByFamily,
  networkRegistry,
  SOLANA_DEVNET,
  SOLANA_MAINNET,
  SOLANA_TESTNET,
  SUPPORTED_NETWORK_CATALOG,
  SUPPORTED_NETWORK_CATALOG_REVIEWED_AT,
  type SupportedNetworkFamily,
} from '@/lib/networks';

describe('Supported network catalog', () => {
  it('lists every advertised network that is registered and enabled', () => {
    expect(SUPPORTED_NETWORK_CATALOG.length).toBeGreaterThan(0);

    SUPPORTED_NETWORK_CATALOG.forEach((entry) => {
      const network = networkRegistry.get(entry.id);
      expect(network).toBeDefined();
      expect(network?.enabled).toBe(true);
      expect(network?.symbol).toBe(entry.symbol);
    });
  });

  it('includes one enabled network from each family', () => {
    const byFamily = getSupportedNetworksByFamily();
    expect(byFamily.cosmos.some((entry) => entry.id === 'beezee-1')).toBe(true);
    expect(byFamily.utxo.some((entry) => entry.id === 'bitcoin-mainnet')).toBe(true);
    expect(byFamily.evm.some((entry) => entry.id === 'eth-mainnet')).toBe(true);
    expect(byFamily.svm.some((entry) => entry.id === 'solana-mainnet')).toBe(true);
    expect(byFamily.tm2.some((entry) => entry.id === 'gnoland-1')).toBe(true);
    expect(byFamily.ed25519.some((entry) => entry.id === 'vyrion-mainnet')).toBe(true);
  });

  it('uses user-facing family labels', () => {
    const families: SupportedNetworkFamily[] = ['cosmos', 'utxo', 'evm', 'svm', 'tm2', 'ed25519'];
    families.forEach((family) => {
      expect(getSupportedNetworkFamilyLabel(family).length).toBeGreaterThan(0);
      expect(getSupportedNetworkFamilySummary(family).length).toBeGreaterThan(0);
    });
    expect(getSupportedNetworkFamilySummary('tm2')).toMatch(/Gno\.land/);
    expect(getSupportedNetworkFamilySummary('tm2')).toMatch(/rpc\.gno\.land/);
    expect(getSupportedNetworkFamilySummary('tm2')).toMatch(/MsgSend|sends GNOT/i);
    expect(getSupportedNetworkFamilyLabel('tm2')).toMatch(/Tendermint2/);
    expect(getSupportedNetworkFamilyLabel('ed25519')).toMatch(/Ed25519/);
    expect(getSupportedNetworkFamilySummary('ed25519')).toMatch(/Vyrion/);
    expect(getSupportedNetworkFamilySummary('ed25519')).toMatch(/vyrionnet\.com/);
    expect(getSupportedNetworkFamilySummary('utxo')).toMatch(
      /Bitcoin and Litecoin can load balances today/
    );
    expect(getSupportedNetworkFamilySummary('utxo')).toMatch(/WhatsOnChain/);
    expect(getSupportedNetworkFamilySummary('utxo')).toMatch(/Bitcoin SV/);
    expect(getSupportedNetworkFamilySummary('utxo')).toMatch(
      /CipherScan, Ravencoin Explorer, OKLink, Flux Blockbook, WhatsOnChain/
    );
    expect(getSupportedNetworkFamilySummary('utxo')).toMatch(
      /dogechain\.info, explorer\.runonflux\.io, and explorer\.nosocoin\.com/
    );
    expect(getSupportedNetworkFamilySummary('evm')).toMatch(
      /current public RPCs \(PublicNode, DRPC/
    );
    expect(getSupportedNetworkFamilySummary('evm')).toMatch(
      /snowscan\.xyz/
    );
    expect(getSupportedNetworkFamilySummary('evm')).toMatch(
      /1rpc\.io\/sepolia, leftover 1rpc\.io\/eth, moonriver\.unitedbloc\.com, Sepolia\.org RPCs, zkevm\.polygonscan\.com/
    );
    expect(getSupportedNetworkFamilySummary('cosmos')).toMatch(
      /current public RPC and LCD/
    );
    expect(getSupportedNetworkFamilySummary('cosmos')).toMatch(
      /leftover official uquad Injective and dYdX hops/
    );
    expect(getSupportedNetworkFamilySummary('cosmos')).toMatch(
      /injective\.rpc\.uquad\.org/
    );
    expect(getSupportedNetworkFamilySummary('cosmos')).toMatch(
      /leftover Juno Lavender\.Five hops/
    );
    expect(getSupportedNetworkFamilySummary('cosmos')).toMatch(
      /leftover Celestia lunaroasis LCD/
    );
    expect(getSupportedNetworkFamilySummary('cosmos')).toMatch(
      /leftover dYdX Polkachu dao hosts/
    );
    expect(getSupportedNetworkFamilySummary('cosmos')).toMatch(
      /leftover Injective Polkachu hops \(timeout\)/
    );
    expect(getSupportedNetworkFamilySummary('cosmos')).toMatch(
      /Kujira and Stargaze hops/
    );
    expect(getSupportedNetworkFamilySummary('cosmos')).toMatch(
      /Evmos, official Neutron, ezstaking\.dev, itastakers\.com, and setten\.io/
    );
    expect(getSupportedNetworkFamilySummary('cosmos')).toMatch(
      /Mintscan, ATOMScan, BeeZee Explorer/
    );
    expect(getSupportedNetworkFamilySummary('cosmos')).toMatch(
      /ezstaking\.app, finder\.kujira\.app, and explorers\.guru/
    );
    expect(getSupportedNetworkFamilySummary('svm')).toMatch(
      /current public RPCs/
    );
    expect(getSupportedNetworkFamilySummary('svm')).toMatch(
      /SolanaFM/
    );
    expect(getSupportedNetworkFamilySummary('svm')).toMatch(
      /explorer\.solana\.com/
    );
  });

  it('formats the catalog review month', () => {
    expect(formatCatalogReviewMonth(SUPPORTED_NETWORK_CATALOG_REVIEWED_AT)).toBe('December 2026');
  });

  it('advertises Injective as ethsecp Cosmos INJ', () => {
    const injective = SUPPORTED_NETWORK_CATALOG.find((entry) => entry.id === 'injective-1');
    expect(injective).toEqual({
      id: 'injective-1',
      name: 'Injective',
      symbol: 'INJ',
      family: 'cosmos',
    });
    const network = networkRegistry.getCosmos('injective-1');
    expect(network?.enabled).toBe(true);
    expect(network?.decimals).toBe(18);
    expect(network?.coinType).toBe(60);
    expect(network?.bech32Prefix).toBe('inj');
    expect(network?.feeDenom).toBe('inj');
    expect(getSupportedNetworkFamilySummary('cosmos')).toMatch(/Injective \(injective-1\)/);
    expect(getSupportedNetworkFamilySummary('cosmos')).toMatch(/ethsecp256k1/);
    expect(getSupportedNetworkFamilySummary('cosmos')).toMatch(/1776/);
  });


  it('does not advertise disabled SVM clusters', () => {
    const svmIds = getSupportedNetworksByFamily().svm.map((entry) => entry.id);
    expect(svmIds).not.toContain('solana-devnet');
    expect(svmIds).not.toContain('solana-testnet');
    expect(svmIds).not.toContain('eclipse-mainnet');
  });
});

describe('SVM endpoint freshness', () => {
  const svmConfigs = [SOLANA_MAINNET, SOLANA_DEVNET, SOLANA_TESTNET];

  it('omits retired Project Serum, Ankr, dRPC, and archived token-list hosts', () => {
    svmConfigs.forEach((network) => {
      const haystack = [...network.rpcUrls, network.logoUrl ?? ''].join(' ');
      DEPRECATED_SVM_ENDPOINT_HOSTS.forEach((host) => {
        expect(haystack).not.toContain(host);
      });
    });
  });

  it('keeps multiple HTTPS RPC endpoints on Solana mainnet for failover', () => {
    expect(SOLANA_MAINNET.rpcUrls.length).toBeGreaterThanOrEqual(3);
    SOLANA_MAINNET.rpcUrls.forEach((endpoint) => {
      expect(endpoint).toMatch(/^https:\/\//);
    });
  });
});
