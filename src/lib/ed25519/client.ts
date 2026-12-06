/**
 * Ed25519-family REST client (Vyrion public API).
 *
 * Base: https://vyrionnet.com/api/v1
 */

import type { Ed25519NetworkConfig } from '../networks/types';
import { networkRegistry } from '../networks/registry';

export interface Ed25519Balance {
  /** Spendable base units (integer string). */
  amount: string;
  /** Full balance including immature (integer string). */
  balance: string;
  spendable: string;
  immature: string;
  nonce: number;
  nextNonce: number;
  decimals: number;
  formatted: number;
}

export interface Ed25519FeeInfo {
  feerate: string;
  transferFee: string;
  transferFeeUnits: bigint;
  transferFeeQuantumReady?: string;
}

interface AddressApiResponse {
  address?: string;
  balance?: string;
  balance_units?: number | string;
  spendable?: string;
  immature?: string;
  nonce?: number;
  next_nonce?: number;
  pending_out?: string;
  tx_count?: number;
}

interface FeesApiResponse {
  feerate?: string;
  transfer_fee?: string;
  transfer_fee_quantum_ready?: string;
  units_per_byte?: number;
}

function parseUnits(value: number | string | undefined): bigint {
  if (value === undefined || value === null) return 0n;
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) return 0n;
    return BigInt(Math.trunc(value));
  }
  const trimmed = value.trim();
  if (!trimmed) return 0n;
  if (!/^\d+$/.test(trimmed)) {
    // Human decimal string → base units at 8 decimals when needed by callers;
    // address endpoint returns *_units as integers.
    throw new Error(`unexpected non-integer units: ${trimmed}`);
  }
  return BigInt(trimmed);
}

function humanToUnits(human: string, decimals: number): bigint {
  const trimmed = human.trim();
  if (!trimmed) return 0n;
  const neg = trimmed.startsWith('-');
  const raw = neg ? trimmed.slice(1) : trimmed;
  const [whole, frac = ''] = raw.split('.');
  if (!/^\d+$/.test(whole || '0') || !/^\d*$/.test(frac)) {
    throw new Error(`invalid amount: ${human}`);
  }
  const fracPadded = (frac + '0'.repeat(decimals)).slice(0, decimals);
  const combined = `${whole || '0'}${fracPadded}`.replace(/^0+(?=\d)/, '');
  const units = BigInt(combined || '0');
  return neg ? -units : units;
}

export class Ed25519Client {
  private apiUrl: string;
  private network: Ed25519NetworkConfig;

  constructor(network: Ed25519NetworkConfig, apiUrl?: string) {
    this.network = network;
    this.apiUrl = (apiUrl || network.apiUrls[0]).replace(/\/$/, '');
  }

  private async getJson<T>(path: string): Promise<T> {
    const response = await fetch(`${this.apiUrl}${path}`);
    if (!response.ok) {
      const body = await response.text().catch(() => '');
      throw new Error(`Ed25519 API HTTP ${response.status}${body ? `: ${body}` : ''}`);
    }
    return (await response.json()) as T;
  }

  async getBalance(address: string): Promise<Ed25519Balance> {
    const data = await this.getJson<AddressApiResponse>(
      `/address/${encodeURIComponent(address)}`
    );
    const spendableUnits =
      data.spendable !== undefined
        ? humanToUnits(data.spendable, this.network.decimals)
        : parseUnits(data.balance_units);
    const balanceUnits = parseUnits(data.balance_units);
    const immatureUnits =
      data.immature !== undefined
        ? humanToUnits(data.immature, this.network.decimals)
        : 0n;

    const amount = spendableUnits > 0n ? spendableUnits : balanceUnits;
    const decimals = this.network.decimals;
    const formatted = Number(amount) / Math.pow(10, decimals);

    return {
      amount: amount.toString(),
      balance: balanceUnits.toString(),
      spendable: spendableUnits.toString(),
      immature: immatureUnits.toString(),
      nonce: data.nonce ?? 0,
      nextNonce: data.next_nonce ?? data.nonce ?? 0,
      decimals,
      formatted,
    };
  }

  async getNextNonce(address: string): Promise<number> {
    const bal = await this.getBalance(address);
    return bal.nextNonce;
  }

  async getFees(): Promise<Ed25519FeeInfo> {
    const data = await this.getJson<FeesApiResponse>('/fees');
    const transferFee = data.transfer_fee ?? '0.00001490';
    return {
      feerate: data.feerate ?? '0',
      transferFee,
      transferFeeUnits: humanToUnits(transferFee, this.network.decimals),
      transferFeeQuantumReady: data.transfer_fee_quantum_ready,
    };
  }

  async broadcastTx(hex: string): Promise<string> {
    const response = await fetch(`${this.apiUrl}/tx`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ hex }),
    });
    const bodyText = await response.text();
    let parsed: { txid?: string; error?: string; message?: string } = {};
    try {
      parsed = JSON.parse(bodyText) as typeof parsed;
    } catch {
      // keep raw text
    }
    if (!response.ok) {
      throw new Error(
        parsed.error || parsed.message || bodyText || `broadcast failed HTTP ${response.status}`
      );
    }
    if (!parsed.txid) {
      throw new Error(bodyText || 'broadcast returned no txid');
    }
    return parsed.txid;
  }

  async validateAddress(address: string): Promise<boolean> {
    try {
      const data = await this.getJson<{ isvalid?: boolean; valid?: boolean }>(
        `/validate/${encodeURIComponent(address)}`
      );
      if (typeof data.isvalid === 'boolean') return data.isvalid;
      if (typeof data.valid === 'boolean') return data.valid;
      return true;
    } catch {
      return false;
    }
  }

  switchApiUrl(index: number): void {
    if (index >= 0 && index < this.network.apiUrls.length) {
      this.apiUrl = this.network.apiUrls[index].replace(/\/$/, '');
    }
  }
}

const clientCache = new Map<string, Ed25519Client>();

export function getEd25519Client(networkId: string): Ed25519Client {
  const existing = clientCache.get(networkId);
  if (existing) return existing;

  const network = networkRegistry.getEd25519(networkId);
  if (!network) {
    throw new Error(`ed25519 network ${networkId} not found`);
  }
  const client = new Ed25519Client(network);
  clientCache.set(networkId, client);
  return client;
}

export function clearEd25519ClientCache(): void {
  clientCache.clear();
}

export { humanToUnits };
