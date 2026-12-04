/**
 * ethsecp256k1 helpers for Injective-style Cosmos chains (coin type 60).
 *
 * Injective is not CosmJS-native: addresses are Ethereum 20-byte ids bech32-encoded
 * with prefix `inj`, SignDoc bytes are hashed with keccak256, and the pubkey Any
 * uses `/injective.crypto.v1beta1.ethsecp256k1.PubKey`.
 */

import { Secp256k1 } from '@cosmjs/crypto';
import { fromBech32, fromHex, toBech32, toHex } from '@cosmjs/encoding';
import {
  EncodeObject,
  Registry,
  TxBodyEncodeObject,
  makeAuthInfoBytes,
  makeSignBytes,
  makeSignDoc,
} from '@cosmjs/proto-signing';
import { coin, defaultRegistryTypes } from '@cosmjs/stargate';
import { keccak_256 } from '@noble/hashes/sha3';
import { ensureBuffer } from '@/lib/buffer-polyfill';
import { PubKey } from 'cosmjs-types/cosmos/crypto/secp256k1/keys';
import { SignMode } from 'cosmjs-types/cosmos/tx/signing/v1beta1/signing';
import { TxRaw } from 'cosmjs-types/cosmos/tx/v1beta1/tx';
import { MsgSend } from 'cosmjs-types/cosmos/bank/v1beta1/tx';
import { Any } from 'cosmjs-types/google/protobuf/any';

import { deriveEvmKeyPair } from '@/lib/crypto/evm';
import { fetchWithFailover, withFailover } from '@/lib/networks';
import type { CosmosNetworkConfig } from '@/lib/networks';

const BufferImpl = ensureBuffer();

export const INJECTIVE_ETH_SECP_PUBKEY_TYPE_URL =
  '/injective.crypto.v1beta1.ethsecp256k1.PubKey';

export const ETH_SECP_COSMOS_PREFIXES = new Set(['inj', 'evmos']);

export function isEthSecpCosmosPrefix(prefix: string): boolean {
  return ETH_SECP_COSMOS_PREFIXES.has(prefix);
}

export function isEthSecpCosmosNetwork(network: CosmosNetworkConfig | undefined): boolean {
  if (!network) return false;
  return network.coinType === 60 || isEthSecpCosmosPrefix(network.bech32Prefix);
}

export function ethHexToBech32(ethAddress: string, prefix: string): string {
  const hex = ethAddress.startsWith('0x') || ethAddress.startsWith('0X')
    ? ethAddress.slice(2)
    : ethAddress;
  if (!/^[0-9a-fA-F]{40}$/.test(hex)) {
    throw new Error(`Invalid Ethereum address for bech32 conversion: ${ethAddress}`);
  }
  return toBech32(prefix, fromHex(hex));
}

export function bech32ToEthHex(bech32Address: string): string {
  const { data } = fromBech32(bech32Address);
  if (data.length !== 20) {
    throw new Error(`Expected 20-byte address payload, got ${data.length}`);
  }
  return `0x${toHex(data)}`;
}

export async function deriveEthSecpBech32Address(
  mnemonic: string,
  prefix: string,
  accountIndex: number = 0
): Promise<string> {
  const keyPair = await deriveEvmKeyPair(mnemonic, accountIndex, 0);
  return ethHexToBech32(keyPair.address, prefix);
}

export function encodeInjectivePubkey(compressedPubkey: Uint8Array): Any {
  const pubkeyProto = PubKey.encode(
    PubKey.fromPartial({
      key: compressedPubkey,
    })
  ).finish();

  return Any.fromPartial({
    typeUrl: INJECTIVE_ETH_SECP_PUBKEY_TYPE_URL,
    value: pubkeyProto,
  });
}

async function compressPubkey(publicKey: Uint8Array): Promise<Uint8Array> {
  if (publicKey.length === 33) return publicKey;
  if (publicKey.length === 65) {
    return Secp256k1.compressPubkey(publicKey);
  }
  // Already a CosmJS-style keypair pubkey (64-byte X||Y) — prepend 0x04 then compress.
  if (publicKey.length === 64) {
    const uncompressed = new Uint8Array(65);
    uncompressed[0] = 0x04;
    uncompressed.set(publicKey, 1);
    return Secp256k1.compressPubkey(uncompressed);
  }
  throw new Error(`Unexpected public key length ${publicKey.length}`);
}

export interface EthSecpAccountKeys {
  address: string;
  privateKey: Uint8Array;
  compressedPubkey: Uint8Array;
}

export async function deriveEthSecpAccountKeys(
  mnemonic: string,
  prefix: string,
  accountIndex: number = 0
): Promise<EthSecpAccountKeys> {
  const keyPair = await deriveEvmKeyPair(mnemonic, accountIndex, 0);
  const compressedPubkey = await compressPubkey(keyPair.publicKey);
  return {
    address: ethHexToBech32(keyPair.address, prefix),
    privateKey: keyPair.privateKey,
    compressedPubkey,
  };
}

interface RestBaseAccount {
  address?: string;
  account_number?: string;
  sequence?: string;
  pub_key?: unknown;
}

interface RestAccountResponse {
  account?: {
    '@type'?: string;
    base_account?: RestBaseAccount;
    // Some nodes flatten BaseAccount fields onto the account object.
    address?: string;
    account_number?: string;
    sequence?: string;
  };
}

export async function fetchEthSecpAccountNumberAndSequence(
  restEndpoints: string[],
  address: string
): Promise<{ accountNumber: number; sequence: number }> {
  const data = await fetchWithFailover<RestAccountResponse>(
    restEndpoints,
    `/cosmos/auth/v1beta1/accounts/${address}`
  );

  const account = data.account;
  const base = account?.base_account ?? account;
  if (!base) {
    // Brand-new accounts often 404; treat as sequence 0 / accountNumber 0 until chain assigns.
    return { accountNumber: 0, sequence: 0 };
  }

  return {
    accountNumber: Number(base.account_number ?? 0),
    sequence: Number(base.sequence ?? 0),
  };
}

export interface EthSecpBroadcastParams {
  network: CosmosNetworkConfig;
  mnemonic: string;
  accountIndex: number;
  messages: EncodeObject[];
  memo?: string;
  gasLimit?: number;
  feeAmount?: string;
}

export interface EthSecpSendResult {
  transactionHash: string;
  rawLog?: string;
  code: number;
}

/**
 * Build, sign (keccak256 / ethsecp256k1), and broadcast msgs on an ethsecp
 * Cosmos chain such as Injective.
 */
export async function signAndBroadcastEthSecp(
  params: EthSecpBroadcastParams
): Promise<EthSecpSendResult> {
  const {
    network,
    mnemonic,
    accountIndex,
    messages,
    memo = '',
    gasLimit = 200000,
  } = params;

  const keys = await deriveEthSecpAccountKeys(mnemonic, network.bech32Prefix, accountIndex);

  let accountNumber = 0;
  let sequence = 0;
  try {
    const account = await fetchEthSecpAccountNumberAndSequence(network.rest, keys.address);
    accountNumber = account.accountNumber;
    sequence = account.sequence;
  } catch (error) {
    // Unfunded accounts can 404 on auth query; first tx still needs accountNumber 0.
    console.warn('ethsecp account query failed; using 0/0:', error);
  }

  const gasPrice = parseFloat(network.gasPrice || '160000000');
  const feeAmount =
    params.feeAmount ??
    Math.max(1, Math.ceil(gasLimit * (Number.isFinite(gasPrice) ? gasPrice : 160000000))).toString();

  const registry = new Registry(defaultRegistryTypes);

  const body: TxBodyEncodeObject = {
    typeUrl: '/cosmos.tx.v1beta1.TxBody',
    value: {
      messages,
      memo,
    },
  };
  const bodyBytes = registry.encode(body);

  // Prefer Injective pubkey Any; CosmJS encodePubkey would emit cosmos.crypto.secp256k1.
  const pubkeyAny = encodeInjectivePubkey(keys.compressedPubkey);

  const authInfoBytes = makeAuthInfoBytes(
    [{ pubkey: pubkeyAny, sequence }],
    [coin(feeAmount, network.feeDenom)],
    gasLimit,
    undefined,
    undefined,
    SignMode.SIGN_MODE_DIRECT
  );

  const signDoc = makeSignDoc(bodyBytes, authInfoBytes, network.id, accountNumber);
  const signBytes = makeSignBytes(signDoc);
  const hash = keccak_256(signBytes);
  const signature = await Secp256k1.createSignature(hash, keys.privateKey);
  const signatureBytes = new Uint8Array([...signature.r(32), ...signature.s(32)]);

  const txRaw = TxRaw.fromPartial({
    bodyBytes,
    authInfoBytes,
    signatures: [signatureBytes],
  });
  const txBytes = TxRaw.encode(txRaw).finish();

  const { result } = await withFailover(network.rpc, async (rpcEndpoint) => {
    const response = await fetch(`${rpcEndpoint.replace(/\/$/, '')}/broadcast_tx_sync`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: Date.now(),
        method: 'broadcast_tx_sync',
        params: [BufferImpl.from(txBytes).toString('base64')],
      }),
    });
    if (!response.ok) {
      throw new Error(`Broadcast HTTP ${response.status}`);
    }
    const json = (await response.json()) as {
      result?: { code?: number; hash?: string; log?: string };
      error?: { message?: string };
    };
    if (json.error) {
      throw new Error(json.error.message || 'Broadcast failed');
    }
    return json.result;
  });

  const code = result?.code ?? 1;
  const transactionHash = result?.hash || '';
  if (code !== 0) {
    throw new Error(result?.log || `Transaction failed with code ${code}`);
  }
  if (!transactionHash) {
    throw new Error('Broadcast succeeded without a transaction hash');
  }

  return {
    transactionHash,
    rawLog: result?.log,
    code,
  };
}

export interface EthSecpSendParams {
  network: CosmosNetworkConfig;
  mnemonic: string;
  accountIndex: number;
  toAddress: string;
  amount: string;
  denom: string;
  memo?: string;
  gasLimit?: number;
  feeAmount?: string;
}

/**
 * bank MsgSend convenience wrapper for ethsecp Cosmos chains.
 */
export async function sendEthSecpTokens(params: EthSecpSendParams): Promise<EthSecpSendResult> {
  if (params.toAddress && !params.toAddress.startsWith(params.network.bech32Prefix)) {
    throw new Error(`Recipient must use prefix ${params.network.bech32Prefix}`);
  }

  const fromAddress = await deriveEthSecpBech32Address(
    params.mnemonic,
    params.network.bech32Prefix,
    params.accountIndex
  );

  const msg: EncodeObject = {
    typeUrl: '/cosmos.bank.v1beta1.MsgSend',
    value: MsgSend.fromPartial({
      fromAddress,
      toAddress: params.toAddress,
      amount: [coin(params.amount, params.denom)],
    }),
  };

  return signAndBroadcastEthSecp({
    network: params.network,
    mnemonic: params.mnemonic,
    accountIndex: params.accountIndex,
    messages: [msg],
    memo: params.memo,
    gasLimit: params.gasLimit,
    feeAmount: params.feeAmount,
  });
}
