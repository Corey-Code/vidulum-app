/**
 * Vyrion account-transfer wire format (vyriond 0.20.1).
 *
 * Transfer layout (little-endian multi-byte fields):
 *   version u8 (=1)
 *   kind u8 (=1 transfer)
 *   network_id u32
 *   from_pubkey: u8(len=32) || 32 bytes
 *   to_hash: 20 bytes (SHA256(to_pubkey)[:20], no length prefix)
 *   amount u64
 *   fee u64
 *   nonce u64
 *   memo: u8(len) || bytes (max 64)
 *   signature: u8(len=64) || 64 bytes
 *
 * Signature = Ed25519.Sign(dsha256(bytes before signature field)).
 * Txid = reverse(dsha256(full signed bytes)) — Bitcoin-style display.
 */

import {
  decodeVyrionAddress,
  signEd25519,
  vyrionAddressHash,
  doubleSha256,
} from '../crypto/ed25519';

export const VYRION_TX_VERSION = 1;
export const VYRION_TX_KIND_TRANSFER = 1;
export const VYRION_MAX_MEMO_BYTES = 64;

export interface VyrionTransferParams {
  networkId: number;
  fromPublicKey: Uint8Array;
  fromPrivateKey: Uint8Array;
  toAddress: string;
  /** Amount in base units (1 VYRN = 1e8). */
  amount: bigint;
  fee: bigint;
  nonce: bigint;
  memo?: string;
  addrVersion?: number;
}

function writeU64LE(value: bigint, out: number[]): void {
  let v = value;
  for (let i = 0; i < 8; i++) {
    out.push(Number(v & 0xffn));
    v >>= 8n;
  }
}

function writeU32LE(value: number, out: number[]): void {
  out.push(value & 0xff);
  out.push((value >>> 8) & 0xff);
  out.push((value >>> 16) & 0xff);
  out.push((value >>> 24) & 0xff);
}

function encodeUnsignedTransfer(params: {
  networkId: number;
  fromPublicKey: Uint8Array;
  toHash: Uint8Array;
  amount: bigint;
  fee: bigint;
  nonce: bigint;
  memoBytes: Uint8Array;
}): Uint8Array {
  if (params.fromPublicKey.length !== 32) {
    throw new Error('from public key must be 32 bytes');
  }
  if (params.toHash.length !== 20) {
    throw new Error('to address hash must be 20 bytes');
  }
  if (params.memoBytes.length > VYRION_MAX_MEMO_BYTES) {
    throw new Error(`memo too long (max ${VYRION_MAX_MEMO_BYTES} bytes)`);
  }

  const out: number[] = [];
  out.push(VYRION_TX_VERSION);
  out.push(VYRION_TX_KIND_TRANSFER);
  writeU32LE(params.networkId >>> 0, out);
  out.push(32);
  for (let i = 0; i < 32; i++) out.push(params.fromPublicKey[i]);
  for (let i = 0; i < 20; i++) out.push(params.toHash[i]);
  writeU64LE(params.amount, out);
  writeU64LE(params.fee, out);
  writeU64LE(params.nonce, out);
  out.push(params.memoBytes.length);
  for (let i = 0; i < params.memoBytes.length; i++) out.push(params.memoBytes[i]);
  return new Uint8Array(out);
}

function bytesToHex(bytes: Uint8Array): string {
  return Array.from(bytes)
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

export function vyrionTxid(signedTx: Uint8Array): string {
  const hash = doubleSha256(signedTx);
  const reversed = new Uint8Array(hash.length);
  for (let i = 0; i < hash.length; i++) {
    reversed[i] = hash[hash.length - 1 - i];
  }
  return bytesToHex(reversed);
}

/**
 * Build, sign, and hex-encode a Vyrion transfer.
 */
export function signVyrionTransfer(params: VyrionTransferParams): {
  hex: string;
  txid: string;
  bytes: Uint8Array;
} {
  if (params.fromPublicKey.length !== 32) {
    throw new Error('from public key must be 32 bytes');
  }
  if (params.fromPrivateKey.length < 32) {
    throw new Error('from private key seed must be at least 32 bytes');
  }
  if (params.amount <= 0n) {
    throw new Error('amount must be positive');
  }
  if (params.fee < 0n) {
    throw new Error('fee must be non-negative');
  }

  const decoded = decodeVyrionAddress(params.toAddress);
  if (!decoded) {
    throw new Error('invalid recipient address');
  }
  if (params.addrVersion !== undefined && decoded.version !== params.addrVersion) {
    throw new Error('recipient address version mismatch');
  }

  const memoBytes = params.memo ? new TextEncoder().encode(params.memo) : new Uint8Array(0);
  if (memoBytes.length > VYRION_MAX_MEMO_BYTES) {
    throw new Error(`memo too long (max ${VYRION_MAX_MEMO_BYTES} bytes)`);
  }

  const unsigned = encodeUnsignedTransfer({
    networkId: params.networkId,
    fromPublicKey: params.fromPublicKey,
    toHash: decoded.hash,
    amount: params.amount,
    fee: params.fee,
    nonce: params.nonce,
    memoBytes,
  });

  const sighash = doubleSha256(unsigned);
  const privateSeed = params.fromPrivateKey.slice(0, 32);
  const signature = signEd25519(privateSeed, sighash);
  if (signature.length !== 64) {
    throw new Error('unexpected Ed25519 signature length');
  }

  const signed = new Uint8Array(unsigned.length + 1 + 64);
  signed.set(unsigned, 0);
  signed[unsigned.length] = 64;
  signed.set(signature, unsigned.length + 1);

  return {
    hex: bytesToHex(signed),
    txid: vyrionTxid(signed),
    bytes: signed,
  };
}

/** Re-export for callers that need the address hash helper. */
export { vyrionAddressHash };
