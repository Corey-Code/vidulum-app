/**
 * Vyrion (Ed25519 family) native VYRN transfer helpers.
 */

import { encodeVyrionAddress, isValidVyrionAddress } from '../crypto/ed25519';
import { networkRegistry } from '../networks/registry';
import { getEd25519Client, humanToUnits } from './client';
import { signVyrionTransfer } from './transaction';

export interface Ed25519SendParams {
  privateKey: Uint8Array;
  publicKey: Uint8Array;
  networkId: string;
  toAddress: string;
  /** Amount in base units as a decimal integer string. */
  amount: string;
  /** Optional fee in base units; defaults to network transfer_fee. */
  fee?: string;
  /** Optional nonce; defaults to address next_nonce from API. */
  nonce?: number;
  memo?: string;
}

export interface Ed25519FeeEstimate {
  amount: string;
  denom: string;
  formatted: string;
}

function assertNonNegativeInteger(amount: string, label: string): void {
  if (!/^\d+$/.test(amount) || /^0\d+/.test(amount)) {
    throw new Error(`Invalid ${label}`);
  }
}

function assertPositiveIntegerAmount(amount: string): void {
  assertNonNegativeInteger(amount, 'Ed25519 send amount');
  if (amount === '0') {
    throw new Error('Invalid Ed25519 send amount');
  }
}

export async function estimateEd25519SendFee(networkId: string): Promise<Ed25519FeeEstimate> {
  const network = networkRegistry.getEd25519(networkId);
  if (!network) {
    throw new Error(`ed25519 network ${networkId} not found`);
  }
  const client = getEd25519Client(networkId);
  try {
    const fees = await client.getFees();
    return {
      amount: fees.transferFeeUnits.toString(),
      denom: network.symbol.toLowerCase(),
      formatted: `~${fees.transferFee} ${network.symbol}`,
    };
  } catch {
    const fallback = humanToUnits('0.00001490', network.decimals);
    return {
      amount: fallback.toString(),
      denom: network.symbol.toLowerCase(),
      formatted: `~0.00001490 ${network.symbol}`,
    };
  }
}

/**
 * Sign and broadcast a native VYRN transfer.
 * @returns txid hex
 */
export async function sendEd25519Tokens(params: Ed25519SendParams): Promise<string> {
  assertPositiveIntegerAmount(params.amount);

  const network = networkRegistry.getEd25519(params.networkId);
  if (!network) {
    throw new Error(`ed25519 network ${params.networkId} not found`);
  }

  if (!isValidVyrionAddress(params.toAddress, network.addrVersion)) {
    throw new Error('Invalid Vyrion recipient address');
  }

  if (params.privateKey.length < 32 || params.publicKey.length !== 32) {
    throw new Error('Invalid Ed25519 key material');
  }

  const client = getEd25519Client(params.networkId);

  let feeUnits: bigint;
  if (params.fee !== undefined) {
    assertNonNegativeInteger(params.fee, 'fee amount');
    feeUnits = BigInt(params.fee);
  } else {
    const estimate = await estimateEd25519SendFee(params.networkId);
    feeUnits = BigInt(estimate.amount);
  }

  const fromAddress = encodeVyrionAddress(params.publicKey, network.addrVersion);
  const resolvedNonce =
    params.nonce !== undefined ? params.nonce : await client.getNextNonce(fromAddress);

  const signed = signVyrionTransfer({
    networkId: network.networkId,
    fromPublicKey: params.publicKey,
    fromPrivateKey: params.privateKey,
    toAddress: params.toAddress,
    amount: BigInt(params.amount),
    fee: feeUnits,
    nonce: BigInt(resolvedNonce),
    memo: params.memo,
    addrVersion: network.addrVersion,
  });

  return client.broadcastTx(signed.hex);
}
