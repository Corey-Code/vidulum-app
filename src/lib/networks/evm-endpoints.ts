/**
 * EVM public-RPC contract
 *
 * EvmClient fails over across rpcUrls with JSON-RPC. After a period of low
 * activity, several bundled hosts were retired, key-gated, or DNS-dead.
 * Leftover Cloudflare Ethereum, Ankr public RPC, BlastAPI, and DNS-dead
 * Moonbeam/Moonriver/Blast hops were still first-hop failures. Leftover
 * Sepolia.org RPCs (site discontinued: 404 / timeout) and the sunset
 * Polygon zkEVM explorer (zkevm.polygonscan.com is DNS-dead) also lingered.
 * Leftover Moonriver UnitedBloc then lingered after Moonbeam UnitedBloc
 * was denylisted: moonriver.unitedbloc.com no longer resolves. Leftover
 * 1rpc.io/eth then lingered after 1RPC discontinued that Ethereum hop
 * (HTTP 410). Leftover 1rpc.io/sepolia then lingered after 1RPC moved
 * public hops to public.1rpc.io (old 1rpc.io/sepolia now 403s
 * intermittently; public.1rpc.io/sepolia stays public). Leftover
 * Avalanche snowscan.xyz then lingered after the explorer started
 * returning a Cloudflare 403 interstitial. Official Ava Labs C-Chain
 * explorer pages on subnets.avax.network remain public. Leftover
 * Altcoinchain wattxchange / altcoinchain.org RPCs and the older
 * expedition explorer then lingered after Cloudflare 1033 / NXDOMAIN
 * failures; only thirdweb public hops answered eth_chainId 2330. Keep
 * those hosts out of advertised lists so the first hop can succeed.
 */

export const DEPRECATED_EVM_ENDPOINT_HOSTS = [
  'mycryptoapi.com',
  'rpc.blocknative.com',
  'rpc-mainnet.matic.network',
  'matic-mainnet.chainstacklabs.com',
  'maticvigil.com',
  'polygon-rpc.com',
  'gnosischain-rpc.gateway.pokt.network',
  'gnosis-mainnet.public.blastapi.io',
  'scroll-mainnet.chainstacklabs.com',
  'rpc.ftm.tools',
  'fantom-rpc.publicnode.com',
  'ftmscan.com',
  'cloudflare-eth.com',
  'rpc.ankr.com',
  'public.blastapi.io',
  'rpc.api.moonbeam.network',
  'moonbeam-rpc.dwellir.com',
  'moonbeam.unitedbloc.com',
  'moonriver.unitedbloc.com',
  'rpc.api.moonriver.moonbeam.network',
  'moonriver-rpc.dwellir.com',
  'blast.din.dev',
  'rpc.sepolia.org',
  'rpc2.sepolia.org',
  'zkevm.polygonscan.com',
  '1rpc.io/eth',
  'https://1rpc.io/sepolia',
  'snowscan.xyz',
  // Altcoinchain (2330): wattxchange origin down (CF 1033); altcoinchain.org DNS dead
  'rpc.wattxchange.app',
  'alt-rpc-live.wattxchange.app',
  'rpc0.altcoinchain.org',
  'rpc.altcoinchain.org',
  'explorer.altcoinchain.org',
] as const;

/**
 * Public RPCs that are live for a chain but missing (or only dead hosts)
 * in ethereum-lists/chains. Merged after filtering upstream RPC lists.
 */
export const EVM_RPC_SUPPLEMENTS: Readonly<Record<number, readonly string[]>> = {
  // Altcoinchain: ethereum-lists currently lists only rpc.wattxchange.app (dead).
  // thirdweb public hops answer eth_chainId 0x91a (2330).
  2330: ['https://2330.rpc.thirdweb.com', 'https://altcoinchain.rpc.thirdweb.com'],
};

export function evmEndpointHaystack(rpcUrls: readonly string[], explorerUrl?: string): string {
  return [...rpcUrls, explorerUrl ?? ''].join(' ');
}

export function usesDeprecatedEvmHost(haystack: string): boolean {
  return DEPRECATED_EVM_ENDPOINT_HOSTS.some((host) => haystack.includes(host));
}

/**
 * Filter RPC URLs to public HTTPS endpoints the wallet can call without keys.
 */
export function filterPublicEvmRpcUrls(
  urls: string[],
  options: { chainId?: number } = {}
): string[] {
  const filtered = urls.filter((url) => {
    if (!url.startsWith('https://')) return false;
    if (url.includes('${')) return false;
    if (url.includes('localhost')) return false;
    if (url.includes('127.0.0.1')) return false;
    if (/192\.168\.|10\.\d+\.\d+|172\.(1[6-9]|2\d|3[01])\./.test(url)) return false;
    if (url.toLowerCase().includes('archive')) return false;
    if (usesDeprecatedEvmHost(url)) return false;
    return true;
  });

  const supplements = options.chainId != null ? EVM_RPC_SUPPLEMENTS[options.chainId] ?? [] : [];
  const merged = [...filtered];
  for (const url of supplements) {
    if (!merged.includes(url) && !usesDeprecatedEvmHost(url)) {
      merged.push(url);
    }
  }

  return merged.slice(0, 5);
}

export interface EvmExplorerCandidate {
  url?: string;
  standard?: string;
}

/**
 * Pick a live public explorer, skipping retired hosts such as ftmscan.com,
 * leftover snowscan.xyz (Cloudflare 403), and DNS-dead
 * zkevm.polygonscan.com after the July 2026 zkEVM sunset.
 */
export function selectPublicEvmExplorer(
  explorers: readonly EvmExplorerCandidate[] = []
): EvmExplorerCandidate | undefined {
  const usable = explorers.filter((explorer) => {
    const url = explorer.url;
    return Boolean(url && url.startsWith('https://') && !usesDeprecatedEvmHost(url));
  });
  return usable.find((explorer) => explorer.standard === 'EIP3091') ?? usable[0];
}
