/**
 * Ed25519-family cryptography (Vyrion and similar account+nonce chains)
 *
 * Key derivation: SLIP-0010 Ed25519 with a provisional BIP44 coin type
 * (see network config `coinType`). Address encoding is chain-specific
 * via `addrVersion` (Vyrion mainnet: Base58Check version 70 → `V…`).
 */

import { mnemonicToSeedSync } from 'bip39';
import { sha512 } from '@noble/hashes/sha512';
import { sha256 } from '@noble/hashes/sha256';
import { hmac } from '@noble/hashes/hmac';
import { ed25519 } from '@noble/curves/ed25519.js';
import { VYRION_PROVISIONAL_COIN_TYPE, VYRION_ADDR_VERSION } from '../networks/ed25519';

export interface Ed25519KeyPair {
  publicKey: Uint8Array;
  privateKey: Uint8Array;
  address: string;
}

const BASE58_ALPHABET = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';

export function encodeBase58(buffer: Uint8Array): string {
  if (buffer.length === 0) return '';

  const digits = [0];
  for (let i = 0; i < buffer.length; i++) {
    let carry = buffer[i];
    for (let j = 0; j < digits.length; j++) {
      carry += digits[j] << 8;
      digits[j] = carry % 58;
      carry = Math.floor(carry / 58);
    }
    while (carry > 0) {
      digits.push(carry % 58);
      carry = Math.floor(carry / 58);
    }
  }

  for (let i = 0; buffer[i] === 0 && i < buffer.length - 1; i++) {
    digits.push(0);
  }

  return digits
    .reverse()
    .map((digit) => BASE58_ALPHABET[digit])
    .join('');
}

export function decodeBase58(str: string): Uint8Array {
  if (str.length === 0) return new Uint8Array(0);

  const bytes = [0];
  for (let i = 0; i < str.length; i++) {
    const charIndex = BASE58_ALPHABET.indexOf(str[i]);
    if (charIndex === -1) {
      throw new Error(`Invalid base58 character: ${str[i]}`);
    }

    let carry = charIndex;
    for (let j = 0; j < bytes.length; j++) {
      carry += bytes[j] * 58;
      bytes[j] = carry % 256;
      carry = Math.floor(carry / 256);
    }

    while (carry > 0) {
      bytes.push(carry % 256);
      carry = Math.floor(carry / 256);
    }
  }

  let leadingOnes = 0;
  for (let i = 0; i < str.length && str[i] === '1'; i++) {
    leadingOnes++;
  }

  let trailingZeros = 0;
  for (let i = bytes.length - 1; i >= 0 && bytes[i] === 0; i--) {
    trailingZeros++;
  }

  for (let i = trailingZeros; i < leadingOnes; i++) {
    bytes.push(0);
  }

  return new Uint8Array(bytes.reverse());
}

function doubleSha256(data: Uint8Array): Uint8Array {
  return sha256(sha256(data));
}

/**
 * Vyrion address payload hash: first 20 bytes of SHA256(pubkey).
 * (Not RIPEMD160(SHA256) — verified against vyriond 0.20.1.)
 */
export function vyrionAddressHash(publicKey: Uint8Array): Uint8Array {
  return sha256(publicKey).slice(0, 20);
}

/**
 * Base58Check-encode a versioned 20-byte address hash.
 */
export function encodeVyrionAddress(
  publicKey: Uint8Array,
  addrVersion: number = VYRION_ADDR_VERSION
): string {
  const hash = vyrionAddressHash(publicKey);
  const payload = new Uint8Array(1 + hash.length);
  payload[0] = addrVersion & 0xff;
  payload.set(hash, 1);
  const checksum = doubleSha256(payload).slice(0, 4);
  const full = new Uint8Array(payload.length + 4);
  full.set(payload, 0);
  full.set(checksum, payload.length);
  return encodeBase58(full);
}

/**
 * Decode and validate a Vyrion-style Base58Check address.
 * @returns version byte + 20-byte hash, or null if invalid
 */
export function decodeVyrionAddress(
  address: string
): { version: number; hash: Uint8Array } | null {
  if (!address || address.length < 25 || address.length > 40) {
    return null;
  }
  try {
    const decoded = decodeBase58(address);
    if (decoded.length !== 25) return null;
    const payload = decoded.slice(0, 21);
    const checksum = decoded.slice(21);
    const expected = doubleSha256(payload).slice(0, 4);
    for (let i = 0; i < 4; i++) {
      if (checksum[i] !== expected[i]) return null;
    }
    return { version: payload[0], hash: payload.slice(1) };
  } catch {
    return null;
  }
}

export function isValidVyrionAddress(
  address: string,
  addrVersion: number = VYRION_ADDR_VERSION
): boolean {
  const decoded = decodeVyrionAddress(address);
  return decoded !== null && decoded.version === addrVersion;
}

/**
 * Provisional BIP44 path for Ed25519/Vyrion accounts.
 * Default coin type is Vyrion chain_id (unpublished in SLIP-44).
 */
export function getEd25519DerivationPath(
  accountIndex: number = 0,
  coinType: number = VYRION_PROVISIONAL_COIN_TYPE
): string {
  return `m/44'/${coinType}'/${accountIndex}'/0'/0'`;
}

function deriveHardenedChild(
  parentKey: Uint8Array,
  parentChainCode: Uint8Array,
  index: number
): { key: Uint8Array; chainCode: Uint8Array } {
  const hardenedIndex = index + 0x80000000;
  const data = new Uint8Array(1 + 32 + 4);
  data[0] = 0x00;
  data.set(parentKey.slice(0, 32), 1);
  data[33] = (hardenedIndex >>> 24) & 0xff;
  data[34] = (hardenedIndex >>> 16) & 0xff;
  data[35] = (hardenedIndex >>> 8) & 0xff;
  data[36] = hardenedIndex & 0xff;

  const I = hmac(sha512, parentChainCode, data);
  return {
    key: new Uint8Array(I.slice(0, 32)),
    chainCode: new Uint8Array(I.slice(32)),
  };
}

/**
 * Derive Ed25519 keypair from BIP39 mnemonic via SLIP-0010.
 */
export async function deriveEd25519KeyPair(
  mnemonic: string,
  accountIndex: number = 0,
  options: { coinType?: number; addrVersion?: number } = {}
): Promise<Ed25519KeyPair> {
  const coinType = options.coinType ?? VYRION_PROVISIONAL_COIN_TYPE;
  const addrVersion = options.addrVersion ?? VYRION_ADDR_VERSION;

  const seed = mnemonicToSeedSync(mnemonic);
  const ed25519SeedKey = new TextEncoder().encode('ed25519 seed');
  const masterI = hmac(sha512, ed25519SeedKey, new Uint8Array(seed));
  let key = new Uint8Array(masterI.slice(0, 32));
  let chainCode = new Uint8Array(masterI.slice(32));

  // m/44'/coinType'/accountIndex'/0'/0'
  const path = [44, coinType, accountIndex, 0, 0];
  for (const segment of path) {
    const result = deriveHardenedChild(key, chainCode, segment);
    key = new Uint8Array(result.key);
    chainCode = new Uint8Array(result.chainCode);
  }

  const privateKey = key;
  const publicKey = ed25519.getPublicKey(privateKey);
  const address = encodeVyrionAddress(publicKey, addrVersion);

  return { publicKey, privateKey, address };
}

export async function getEd25519Address(
  mnemonic: string,
  accountIndex: number = 0,
  options: { coinType?: number; addrVersion?: number } = {}
): Promise<string> {
  const keyPair = await deriveEd25519KeyPair(mnemonic, accountIndex, options);
  return keyPair.address;
}

/**
 * Sign a 32-byte (or arbitrary) message with Ed25519.
 * Returns the 64-byte signature.
 */
export function signEd25519(privateKey: Uint8Array, message: Uint8Array): Uint8Array {
  return ed25519.sign(message, privateKey);
}

export function verifyEd25519(
  publicKey: Uint8Array,
  message: Uint8Array,
  signature: Uint8Array
): boolean {
  return ed25519.verify(signature, message, publicKey);
}

export { doubleSha256 };
