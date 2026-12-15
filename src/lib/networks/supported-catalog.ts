/**
 * User-facing catalog of networks advertised as supported today.
 *
 * The live registry can include additional auto-synced chains. This list is the
 * curated advertised set kept in sync with README.md.
 *
 * Last reviewed: 2026-09-21 (leftover official uquad Injective and dYdX hop refresh).
 */

export { DEPRECATED_SVM_ENDPOINT_HOSTS } from './svm-endpoints';

export type SupportedNetworkFamily = 'cosmos' | 'utxo' | 'evm' | 'svm' | 'tm2' | 'ed25519';

export interface SupportedNetworkEntry {
  id: string;
  name: string;
  symbol: string;
  family: SupportedNetworkFamily;
}

export const SUPPORTED_NETWORK_CATALOG_REVIEWED_AT = '2026-12-06';

export const SUPPORTED_NETWORK_CATALOG: readonly SupportedNetworkEntry[] = [
  { id: 'beezee-1', name: 'BeeZee', symbol: 'BZE', family: 'cosmos' },
  { id: 'osmosis-1', name: 'Osmosis', symbol: 'OSMO', family: 'cosmos' },
  { id: 'atomone-1', name: 'AtomOne', symbol: 'ATONE', family: 'cosmos' },
  { id: 'cosmoshub-4', name: 'Cosmos Hub', symbol: 'ATOM', family: 'cosmos' },
  { id: 'injective-1', name: 'Injective', symbol: 'INJ', family: 'cosmos' },

  { id: 'bitcoin-mainnet', name: 'Bitcoin', symbol: 'BTC', family: 'utxo' },
  { id: 'litecoin-mainnet', name: 'Litecoin', symbol: 'LTC', family: 'utxo' },
  { id: 'dogecoin-mainnet', name: 'Dogecoin', symbol: 'DOGE', family: 'utxo' },
  { id: 'zcash-mainnet', name: 'Zcash', symbol: 'ZEC', family: 'utxo' },
  { id: 'flux-mainnet', name: 'Flux', symbol: 'FLUX', family: 'utxo' },
  { id: 'ravencoin-mainnet', name: 'Ravencoin', symbol: 'RVN', family: 'utxo' },
  { id: 'ritocoin-mainnet', name: 'Ritocoin', symbol: 'RITO', family: 'utxo' },
  { id: 'bitcoinz-mainnet', name: 'BitcoinZ', symbol: 'BTCZ', family: 'utxo' },
  { id: 'noso-mainnet', name: 'NOSO', symbol: 'NOSO', family: 'utxo' },
  { id: 'hth-mainnet', name: 'Help The Homeless', symbol: 'HTH', family: 'utxo' },

  { id: 'eth-mainnet', name: 'Ethereum', symbol: 'ETH', family: 'evm' },
  { id: 'oeth-mainnet', name: 'OP Mainnet', symbol: 'ETH', family: 'evm' },
  { id: 'bnb-mainnet', name: 'BNB Chain', symbol: 'BNB', family: 'evm' },
  { id: 'pol-mainnet', name: 'Polygon', symbol: 'POL', family: 'evm' },
  { id: 'base-mainnet', name: 'Base', symbol: 'ETH', family: 'evm' },
  { id: 'arb1-mainnet', name: 'Arbitrum One', symbol: 'ETH', family: 'evm' },

  { id: 'solana-mainnet', name: 'Solana', symbol: 'SOL', family: 'svm' },

  { id: 'gnoland-1', name: 'Gno.land', symbol: 'GNOT', family: 'tm2' },

  { id: 'vyrion-mainnet', name: 'Vyrion', symbol: 'VYRN', family: 'ed25519' },
];

export function getSupportedNetworkFamilyLabel(family: SupportedNetworkFamily): string {
  switch (family) {
    case 'cosmos':
      return 'Cosmos';
    case 'utxo':
      return 'Bitcoin-like (UTXO)';
    case 'evm':
      return 'Ethereum-like (EVM)';
    case 'svm':
      return 'Solana (SVM)';
    case 'tm2':
      return 'Tendermint2 (Gno.land)';
    case 'ed25519':
      return 'Ed25519 (account)';
    default: {
      const _exhaustive: never = family;
      return _exhaustive;
    }
  }
}

export function getSupportedNetworkFamilySummary(family: SupportedNetworkFamily): string {
  switch (family) {
    case 'cosmos':
      return 'Staking, IBC transfers, and Cosmos assets load through current public RPC and LCD hosts. Advertised Injective (injective-1) uses ethsecp256k1 / coin type 60 addresses (inj1…) with 18-decimal INJ; its EVM surface (chain id 1776) shares the same state and is not listed separately to avoid double-counting. Retired leftover official uquad Injective and dYdX hops (injective.rpc.uquad.org 401 without an API key; dydx.rpc.uquad.org 502) were removed. Earlier leftover Juno Lavender.Five hops, leftover Celestia lunaroasis LCD, leftover dYdX Polkachu dao hosts, leftover Injective Polkachu hops (timeout), leftover Kujira and Stargaze hops, Autostake 404 hops, Evmos, official Neutron, ezstaking.dev, itastakers.com, and setten.io hops stay denylisted. Explorer links use current hosts (Mintscan, ATOMScan, BeeZee Explorer); retired leftover explorers such as ezstaking.app, finder.kujira.app, and explorers.guru were removed.';
    case 'utxo':
      return 'Bitcoin and Litecoin can load balances today. HTH can load balances through the wattxchange indexer (not Esplora; tip may be stale). HTH sending stays disabled until a trusted UTXO + broadcast API or RPC is provided. Other Bitcoin-like networks still show your address. Explorer links use current hosts (CipherScan, Ravencoin Explorer, OKLink, Flux Blockbook, HTH Explorer); retired sites such as dogechain.info, explorer.runonflux.io, and explorer.nosocoin.com were removed.';
    case 'evm':
      return 'Ethereum and compatible networks load balances through current public RPCs (PublicNode, DRPC, and official chain endpoints). Retired leftover hosts such as snowscan.xyz were removed. Earlier leftover 1rpc.io/sepolia, leftover 1rpc.io/eth, moonriver.unitedbloc.com, Sepolia.org RPCs, zkevm.polygonscan.com, Cloudflare Ethereum, Ankr public RPC, and BlastAPI hops stay denylisted.';
    case 'svm':
      return 'Solana mainnet balances load through current public RPCs (official Solana and PublicNode). Explorer links use SolanaFM after leftover explorer.solana.com started returning a Vercel Security Checkpoint 429. Retired or key-gated hosts such as Ankr public RPC and Solana dRPC were removed.';
    case 'tm2':
      return 'Gno.land mainnet shows g1 addresses (BIP44 coin type 118), loads ugnot/GNOT balances via Tendermint ABCI bank/balances on rpc.gno.land, and sends GNOT with tm2 amino `/bank.MsgSend` (fees in ugnot). Explorer links use GnoScan.';
    case 'ed25519':
      return 'Vyrion mainnet shows V… addresses (Base58Check version 70), loads VYRN balances and next_nonce via https://vyrionnet.com/api/v1, and sends account+nonce Ed25519 transfers (POST /tx). BIP44 coin type is provisional (chain_id 1448694321) until Vyrion publishes SLIP-44; official vyriond uses a non-BIP39 32-byte seed. Explorer links use vyrionnet.com.';
    default: {
      const _exhaustive: never = family;
      return _exhaustive;
    }
  }
}

export function getSupportedNetworksByFamily(): Record<
  SupportedNetworkFamily,
  SupportedNetworkEntry[]
> {
  const families: SupportedNetworkFamily[] = ['cosmos', 'utxo', 'evm', 'svm', 'tm2', 'ed25519'];
  return families.reduce(
    (grouped, family) => {
      grouped[family] = SUPPORTED_NETWORK_CATALOG.filter((entry) => entry.family === family);
      return grouped;
    },
    {
      cosmos: [],
      utxo: [],
      evm: [],
      svm: [],
      tm2: [],
      ed25519: [],
    } as Record<SupportedNetworkFamily, SupportedNetworkEntry[]>
  );
}

export function formatCatalogReviewMonth(reviewedAt: string = SUPPORTED_NETWORK_CATALOG_REVIEWED_AT): string {
  const [year, month] = reviewedAt.split('-');
  const monthIndex = Number(month) - 1;
  const labels = [
    'January',
    'February',
    'March',
    'April',
    'May',
    'June',
    'July',
    'August',
    'September',
    'October',
    'November',
    'December',
  ];
  return `${labels[monthIndex] ?? month} ${year}`;
}
