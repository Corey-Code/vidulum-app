/**
 * Solana native SOL transfer helpers.
 *
 * Builds a SystemProgram.transfer with @solana/web3.js, signs with the
 * wallet's ed25519 seed, and broadcasts via SolanaClient JSON-RPC.
 */

import {
  Keypair,
  PublicKey,
  SystemProgram,
  Transaction,
} from '@solana/web3.js';
import { ensureBuffer } from '../buffer-polyfill';
import { networkRegistry } from '../networks';
import { formatSol, getSolanaClient } from './client';
import { isValidSolanaAddress } from '../crypto/solana';

ensureBuffer();

/** Typical signature fee for a simple transfer (lamports). */
export const SOL_DEFAULT_FEE_LAMPORTS = 5_000n;

export interface SolanaFeeEstimate {
  amount: string;
  denom: 'lamports';
  formatted: string;
}

export interface SolanaSendParams {
  privateKey: Uint8Array;
  networkId: string;
  toAddress: string;
  /** Amount in lamports as a decimal integer string. */
  lamports: string;
}

function assertPositiveIntegerAmount(amount: string): void {
  if (!/^\d+$/.test(amount) || amount === '0' || /^0\d+/.test(amount)) {
    throw new Error('Invalid Solana send amount');
  }
}

/**
 * Estimate network fee for a simple SOL transfer.
 * Solana charges a fixed signature fee (5000 lamports) for this path.
 */
export function estimateSolanaSendFee(
  networkId: string,
  feeLamports: bigint = SOL_DEFAULT_FEE_LAMPORTS
): SolanaFeeEstimate {
  const network = networkRegistry.getSvm(networkId);
  const symbol = network?.symbol ?? 'SOL';
  const decimals = network?.decimals ?? 9;
  const human = formatSol(feeLamports, decimals);
  return {
    amount: feeLamports.toString(),
    denom: 'lamports',
    formatted: `~${human} ${symbol} (${feeLamports.toString()} lamports)`,
  };
}

/**
 * Sign and broadcast a native SOL transfer.
 * @returns Base58 transaction signature
 */
export async function sendSolTokens(params: SolanaSendParams): Promise<string> {
  const { privateKey, networkId, toAddress, lamports } = params;
  assertPositiveIntegerAmount(lamports);

  if (!isValidSolanaAddress(toAddress)) {
    throw new Error('Invalid Solana recipient address');
  }

  const network = networkRegistry.getSvm(networkId);
  if (!network) {
    throw new Error(`SVM network ${networkId} not found`);
  }

  if (privateKey.length < 32) {
    throw new Error('Invalid Solana private key');
  }

  const client = getSolanaClient(networkId);
  const { blockhash } = await client.getRecentBlockhash();

  const keypair = Keypair.fromSeed(privateKey.slice(0, 32));
  const fromPubkey = keypair.publicKey;
  const toPubkey = new PublicKey(toAddress);
  const lamportAmount = BigInt(lamports);

  if (lamportAmount > BigInt(Number.MAX_SAFE_INTEGER)) {
    throw new Error('Transfer amount too large');
  }

  const transaction = new Transaction().add(
    SystemProgram.transfer({
      fromPubkey,
      toPubkey,
      lamports: Number(lamportAmount),
    })
  );
  transaction.feePayer = fromPubkey;
  transaction.recentBlockhash = blockhash;
  transaction.sign(keypair);

  const serialized = transaction.serialize();
  const base64 = Buffer.from(serialized).toString('base64');
  return client.sendTransaction(base64);
}
