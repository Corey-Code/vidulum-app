/**
 * Bitcoin SV (BSV) indexer client — WhatsOnChain adapter
 *
 * WhatsOnChain (`https://api.whatsonchain.com/v1/bsv/main`) is not Esplora.
 * This client maps WoC JSON onto the same shapes BitcoinClient callers expect
 * (balance, UTXOs, fee estimates, broadcast, light history).
 *
 * Fallback indexers evaluated live (do not wire unless clean):
 * - Bitails: balance/UTXO/history/broadcast endpoints respond, but the public
 *   API runs in pruned mode and returned a materially lower balance than WoC
 *   for the same address — not a safe balance/UTXO failover.
 * - Blockchair: bitcoin-sv stats 404; address dashboard returned IP blacklist
 *   (430) — not usable without a paid key.
 */

import { networkRegistry, type BitcoinNetworkConfig } from '@/lib/networks';
import type {
  AddressInfo,
  BitcoinTransaction,
  FeeEstimates,
  UTXO,
} from './client';

/** Public WhatsOnChain mainnet base (no secrets). */
export const BSV_WHATSONCHAIN_BASE = 'https://api.whatsonchain.com/v1/bsv/main';

/**
 * Recommended BSV fee is ~100 sat/KB, which is 0.1 sat/byte.
 * Callers multiply by byte size and ceil, so a fractional rate is intentional.
 */
export const BSV_DEFAULT_FEE_SAT_PER_BYTE = 0.1;

interface WocBalance {
  confirmed?: number;
  unconfirmed?: number;
}

interface WocUnspent {
  height?: number;
  tx_pos?: number;
  tx_hash?: string;
  value?: number;
}

interface WocHistoryItem {
  tx_hash?: string;
  height?: number;
}

interface WocTx {
  txid?: string;
  hash?: string;
  version?: number;
  locktime?: number;
  size?: number;
  fee?: number;
  vin?: Array<{
    txid?: string;
    vout?: number;
    scriptSig?: { hex?: string };
    sequence?: number;
  }>;
  vout?: Array<{
    value?: number;
    n?: number;
    scriptPubKey?: {
      hex?: string;
      addresses?: string[];
    };
  }>;
  blockheight?: number;
  blockhash?: string;
  time?: number;
  confirmations?: number;
}

async function wocFetch<T>(
  path: string,
  init?: RequestInit,
  parse: 'json' | 'text' = 'json'
): Promise<T> {
  const url = `${BSV_WHATSONCHAIN_BASE}${path}`;
  const response = await fetch(url, init);
  if (!response.ok) {
    const body = await response.text().catch(() => '');
    throw new Error(
      `WhatsOnChain HTTP ${response.status}${body ? `: ${body.slice(0, 200)}` : ''}`
    );
  }
  if (parse === 'text') {
    return (await response.text()) as T;
  }
  return (await response.json()) as T;
}

function emptyAddressInfo(address: string): AddressInfo {
  return {
    address,
    chain_stats: {
      funded_txo_count: 0,
      funded_txo_sum: 0,
      spent_txo_count: 0,
      spent_txo_sum: 0,
      tx_count: 0,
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

function mapWocTx(raw: WocTx): BitcoinTransaction {
  const confirmed = (raw.confirmations ?? 0) > 0 || (raw.blockheight ?? 0) > 0;
  return {
    txid: raw.txid || raw.hash || '',
    version: raw.version ?? 1,
    locktime: raw.locktime ?? 0,
    vin: (raw.vin || []).map((input) => ({
      txid: input.txid || '',
      vout: input.vout ?? 0,
      prevout: {
        scriptpubkey: '',
        scriptpubkey_address: '',
        value: 0,
      },
      scriptsig: input.scriptSig?.hex || '',
      sequence: input.sequence ?? 0xffffffff,
    })),
    vout: (raw.vout || []).map((output) => ({
      scriptpubkey: output.scriptPubKey?.hex || '',
      scriptpubkey_address: output.scriptPubKey?.addresses?.[0] || '',
      // WoC value is typically BSV (decimal). Convert to sats when fractional.
      value:
        typeof output.value === 'number'
          ? Number.isInteger(output.value) && output.value >= 1e6
            ? output.value
            : Math.round(output.value * 1e8)
          : 0,
    })),
    size: raw.size ?? 0,
    weight: (raw.size ?? 0) * 4,
    fee: raw.fee ?? 0,
    status: {
      confirmed,
      block_height: raw.blockheight,
      block_hash: raw.blockhash,
      block_time: raw.time,
    },
  };
}

/**
 * BSV client backed by WhatsOnChain. Method surface matches BitcoinClient so
 * SendModal / chainStore can treat it the same way.
 */
export class BsvClient {
  private readonly networkId = 'bsv-mainnet';

  getNetwork(): BitcoinNetworkConfig {
    const network = networkRegistry.getBitcoin(this.networkId);
    if (!network) {
      throw new Error(`Bitcoin network ${this.networkId} not found`);
    }
    return network;
  }

  getApiUrls(): string[] {
    return [BSV_WHATSONCHAIN_BASE];
  }

  async getAddressInfo(address: string): Promise<AddressInfo> {
    const balance = await wocFetch<WocBalance>(
      `/address/${encodeURIComponent(address)}/balance`
    );
    const confirmed = balance.confirmed ?? 0;
    const unconfirmed = balance.unconfirmed ?? 0;
    const info = emptyAddressInfo(address);
    // WoC only exposes net balance, not funded/spent breakdown.
    info.chain_stats.funded_txo_sum = Math.max(confirmed, 0);
    info.chain_stats.spent_txo_sum = 0;
    if (unconfirmed >= 0) {
      info.mempool_stats.funded_txo_sum = unconfirmed;
      info.mempool_stats.spent_txo_sum = 0;
    } else {
      info.mempool_stats.spent_txo_sum = Math.abs(unconfirmed);
    }
    return info;
  }

  async getBalance(address: string): Promise<number> {
    const balance = await wocFetch<WocBalance>(
      `/address/${encodeURIComponent(address)}/balance`
    );
    return (balance.confirmed ?? 0) + (balance.unconfirmed ?? 0);
  }

  async getUTXOs(address: string): Promise<UTXO[]> {
    const rows = await wocFetch<WocUnspent[]>(
      `/address/${encodeURIComponent(address)}/unspent`
    );
    if (!Array.isArray(rows)) {
      return [];
    }
    return rows
      .filter((row) => row.tx_hash && typeof row.value === 'number')
      .map((row) => {
        const height = row.height ?? 0;
        return {
          txid: row.tx_hash as string,
          vout: row.tx_pos ?? 0,
          value: row.value as number,
          status: {
            confirmed: height > 0,
            block_height: height > 0 ? height : undefined,
          },
        };
      });
  }

  async getConfirmedUTXOs(address: string): Promise<UTXO[]> {
    const utxos = await this.getUTXOs(address);
    return utxos.filter((utxo) => utxo.status.confirmed);
  }

  async getTransaction(txid: string): Promise<BitcoinTransaction> {
    const raw = await wocFetch<WocTx>(`/tx/${encodeURIComponent(txid)}`);
    return mapWocTx(raw);
  }

  async getRawTransaction(txid: string): Promise<string> {
    return wocFetch<string>(`/tx/${encodeURIComponent(txid)}/hex`, {}, 'text');
  }

  /**
   * BSV fees are typically ~100 sat/KB (0.1 sat/byte). Do not round that up
   * to 1 sat/byte — that overpays by about 10x.
   */
  async getFeeEstimates(): Promise<FeeEstimates> {
    try {
      const mempool = await wocFetch<{ mempoolminfee?: number }>('/mempool/info');
      const minBtcPerKb = mempool.mempoolminfee ?? 0;
      const satPerByte = Math.max(
        BSV_DEFAULT_FEE_SAT_PER_BYTE,
        (minBtcPerKb * 1e8) / 1000
      );
      return {
        fastestFee: satPerByte,
        halfHourFee: satPerByte,
        hourFee: satPerByte,
        economyFee: satPerByte,
        minimumFee: satPerByte,
      };
    } catch {
      const rate = BSV_DEFAULT_FEE_SAT_PER_BYTE;
      return {
        fastestFee: rate,
        halfHourFee: rate,
        hourFee: rate,
        economyFee: rate,
        minimumFee: rate,
      };
    }
  }

  async broadcastTransaction(txHex: string): Promise<string> {
    const result = await wocFetch<string | { txid?: string; txhash?: string }>(
      '/tx/raw',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ txhex: txHex }),
      }
    );
    if (typeof result === 'string') {
      return result.replace(/^"|"$/g, '');
    }
    const txid = result.txid || result.txhash;
    if (!txid) {
      throw new Error('WhatsOnChain broadcast returned no txid');
    }
    return txid;
  }

  /**
   * Light history from WoC address history (txid + height). Fetches full tx
   * details for the newest entries when possible.
   */
  async getTransactions(address: string, lastSeenTxid?: string): Promise<BitcoinTransaction[]> {
    void lastSeenTxid; // WoC history is not cursor-paginated like Esplora.

    const history = await wocFetch<WocHistoryItem[]>(
      `/address/${encodeURIComponent(address)}/history`
    );
    if (!Array.isArray(history) || history.length === 0) {
      return [];
    }
    // WhatsOnChain returns newest first. Take the head, do not reverse.
    const newest = history.slice(0, 20);
    const txs: BitcoinTransaction[] = [];
    for (const item of newest) {
      if (!item.tx_hash) continue;
      try {
        txs.push(await this.getTransaction(item.tx_hash));
      } catch {
        txs.push({
          txid: item.tx_hash,
          version: 1,
          locktime: 0,
          vin: [],
          vout: [],
          size: 0,
          weight: 0,
          fee: 0,
          status: {
            confirmed: (item.height ?? 0) > 0,
            block_height: item.height && item.height > 0 ? item.height : undefined,
          },
        });
      }
    }
    return txs;
  }

  async getBlockHeight(): Promise<number> {
    const info = await wocFetch<{ blocks?: number }>('/chain/info');
    if (typeof info.blocks !== 'number') {
      throw new Error('WhatsOnChain chain/info missing blocks');
    }
    return info.blocks;
  }
}

const bsvClients: Map<string, BsvClient> = new Map();

export function getBsvClient(): BsvClient {
  let client = bsvClients.get('bsv-mainnet');
  if (!client) {
    client = new BsvClient();
    bsvClients.set('bsv-mainnet', client);
  }
  return client;
}
