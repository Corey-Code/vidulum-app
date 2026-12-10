/**
 * Help The Homeless (HTH) wattxchange indexer client
 *
 * The public HTH explorer API (hth-api.wattxchange.app) is a custom indexer,
 * not Esplora and not classic Insight. Verified live paths:
 *   GET /api/status
 *   GET /api/address/{address}          — balance in HTH (8 dp)
 *   GET /api/address/{address}/txs      — compact history (deltas only)
 *   GET /api/txs?address=…              — alternate history list
 *   GET /api/blocks?limit=1             — tip metadata
 *
 * Sending is blocked: live probes found no public UTXO list, fee estimate,
 * or broadcast endpoint (Insight/Iquidus/Blockbook/Esplora/Electrum-style
 * paths on wattxchange all 404; `/api/tx/{txid}` returns 500 and cannot be
 * used to reconstruct UTXOs; seed-node RPC 9998 closed; no public ElectrumX;
 * historical explorers dead). Direct P2P broadcast is not viable from the
 * web/extension host. getUTXOs / broadcastTransaction throw on purpose —
 * do not fake spendable inputs.
 *
 * To enable send, Corey needs a trusted path such as: extend the wattxchange
 * indexer (WTX ord-api shape: GET /address/:a/utxo + POST /tx), host
 * Insight/Blockbook/ElectrumX, or expose authenticated helpthehomelessd RPC
 * (`scantxoutset` / `getaddressutxos` + `sendrawtransaction`, RPC port 9998).
 *
 * BitcoinClient must not point apiUrls at this host — leave them empty and
 * route hth-mainnet through getBitcoinClient → this adapter.
 */

import { networkRegistry, BitcoinNetworkConfig } from '@/lib/networks';
import type {
  AddressInfo,
  BitcoinTransaction,
  FeeEstimates,
  UTXO,
} from './client';

export const HTH_NETWORK_ID = 'hth-mainnet';
export const HTH_INDEXER_BASE_URL = 'https://hth-api.wattxchange.app';

const HTH_DECIMALS = 8;
const HTH_COIN = 10 ** HTH_DECIMALS;

interface HthStatus {
  chain?: string;
  blocks?: number;
  indexedHeight?: number;
  indexSynced?: boolean;
  addressCount?: number;
  indexedSupply?: number;
}

interface HthAddressInfo {
  address: string;
  balance: number;
  received: number;
  sent: number;
  txCount: number;
  firstHeight?: number;
  lastHeight?: number;
  utxoCount?: number;
}

interface HthAddressTxItem {
  height: number | null;
  txid: string;
  delta: number;
  time: number;
  kind?: string;
}

interface HthAddressTxsResponse {
  address: string;
  items: HthAddressTxItem[];
  limit?: number;
  older?: string | null;
  newer?: string | null;
}

function hthToSats(amount: number): number {
  // Indexer returns floating HTH; round to nearest satoshi.
  return Math.round(amount * HTH_COIN);
}

async function hthFetch<T>(path: string, init?: RequestInit): Promise<T> {
  const url = `${HTH_INDEXER_BASE_URL}${path}`;
  const response = await fetch(url, {
    ...init,
    headers: {
      accept: 'application/json',
      ...(init?.headers ?? {}),
    },
  });

  if (!response.ok) {
    let detail = `HTTP ${response.status}`;
    try {
      const body = (await response.json()) as { error?: string };
      if (body?.error) detail = body.error;
    } catch {
      // ignore JSON parse errors
    }
    throw new Error(`HTH indexer ${path}: ${detail}`);
  }

  return (await response.json()) as T;
}

/**
 * Adapter with the BitcoinClient method surface used by chainStore / SendModal.
 */
export class HthClient {
  private readonly networkId = HTH_NETWORK_ID;

  getNetwork(): BitcoinNetworkConfig {
    const network = networkRegistry.getBitcoin(this.networkId);
    if (!network) {
      throw new Error(`Bitcoin network ${this.networkId} not found`);
    }
    return network;
  }

  /** Not Esplora bases — empty by design. */
  getApiUrls(): string[] {
    return [];
  }

  async getStatus(): Promise<HthStatus> {
    return hthFetch<HthStatus>('/api/status');
  }

  async getAddressInfo(address: string): Promise<AddressInfo> {
    const info = await hthFetch<HthAddressInfo>(
      `/api/address/${encodeURIComponent(address)}`
    );

    const funded = hthToSats(info.received);
    const spent = hthToSats(info.sent);

    return {
      address: info.address,
      chain_stats: {
        funded_txo_count: info.utxoCount ?? info.txCount,
        funded_txo_sum: funded,
        spent_txo_count: Math.max(0, (info.utxoCount ?? info.txCount) - 1),
        spent_txo_sum: spent,
        tx_count: info.txCount,
      },
      mempool_stats: {
        funded_txo_count: 0,
        funded_txo_sum: 0,
        spent_txo_count: 0,
        spent_txo_sum: 0,
        tx_count: 0,
      },
    };
  }

  async getBalance(address: string): Promise<number> {
    const info = await hthFetch<HthAddressInfo>(
      `/api/address/${encodeURIComponent(address)}`
    );
    return hthToSats(info.balance);
  }

  async getUTXOs(address: string): Promise<UTXO[]> {
    void address;
    throw new Error(
      'HTH wattxchange indexer does not expose UTXO lists; sending is unavailable until a UTXO API or node RPC is configured'
    );
  }

  async getConfirmedUTXOs(address: string): Promise<UTXO[]> {
    return this.getUTXOs(address);
  }

  async getTransaction(txid: string): Promise<BitcoinTransaction> {
    // Live tip/detail often returns 500 ("Loading block index..." / fetch failed).
    const raw = await hthFetch<Record<string, unknown>>(
      `/api/tx/${encodeURIComponent(txid)}`
    );
    return {
      txid: String(raw.txid ?? txid),
      version: Number(raw.version ?? 1),
      locktime: Number(raw.locktime ?? 0),
      vin: [],
      vout: [],
      size: Number(raw.size ?? 0),
      weight: Number(raw.weight ?? raw.size ?? 0),
      fee: hthToSats(Number(raw.fee ?? 0)),
      status: {
        confirmed: raw.height != null,
        block_height: raw.height != null ? Number(raw.height) : undefined,
        block_time: raw.time != null ? Number(raw.time) : undefined,
      },
    };
  }

  async getRawTransaction(txid: string): Promise<string> {
    void txid;
    throw new Error('HTH wattxchange indexer does not expose raw transaction hex');
  }

  async getFeeEstimates(): Promise<FeeEstimates> {
    // No public fee endpoint; Dash-lineage defaults in sat/vB.
    return {
      fastestFee: 10,
      halfHourFee: 5,
      hourFee: 2,
      economyFee: 1,
      minimumFee: 1,
    };
  }

  async broadcastTransaction(txHex: string): Promise<string> {
    void txHex;
    throw new Error(
      'HTH wattxchange indexer does not expose transaction broadcast; refusing to submit'
    );
  }

  async getTransactions(
    address: string,
    lastSeenTxid?: string
  ): Promise<BitcoinTransaction[]> {
    void lastSeenTxid;
    const data = await hthFetch<HthAddressTxsResponse>(
      `/api/address/${encodeURIComponent(address)}/txs?limit=50`
    );

    return (data.items ?? []).map((item) => ({
      txid: item.txid,
      version: 1,
      locktime: 0,
      vin: [],
      vout: [],
      size: 0,
      weight: 0,
      fee: 0,
      status: {
        confirmed: item.height != null && item.height > 0,
        block_height: item.height ?? undefined,
        block_time: item.time,
      },
    }));
  }

  async getBlockHeight(): Promise<number> {
    const status = await this.getStatus();
    const height = status.blocks ?? status.indexedHeight;
    if (height == null || !Number.isFinite(height)) {
      throw new Error('HTH indexer status missing block height');
    }
    return height;
  }
}

const hthClients: Map<string, HthClient> = new Map();

export function getHthClient(): HthClient {
  let client = hthClients.get(HTH_NETWORK_ID);
  if (!client) {
    client = new HthClient();
    hthClients.set(HTH_NETWORK_ID, client);
  }
  return client;
}

/** @internal test helper */
export function __resetHthClientForTests(): void {
  hthClients.clear();
}

export function isHthNetworkId(networkId: string): boolean {
  return networkId === HTH_NETWORK_ID;
}

export { hthToSats };
