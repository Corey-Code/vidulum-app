/**
 * Gno.land / tm2 MsgSend (GNOT) broadcast.
 *
 * Uses `@gnolang/tm2-js-client` for Wallet + JSON-RPC. CosmJS 0.39 stays nested
 * under that package so the app's CosmJS 0.32 Cosmos path is untouched.
 * MsgSend protobuf is encoded in-repo (see msg-send.ts) — no gno-js-client.
 */

import { ensureBuffer } from '../buffer-polyfill';
import {
  JSONRPCProvider,
  TransactionEndpoint,
  Wallet,
  type BroadcastTxCommitResult,
  type Tx,
} from '@gnolang/tm2-js-client';
import { networkRegistry } from '../networks/registry';
import type { Tm2NetworkConfig } from '../networks/types';
import { decodeTxMessagesForSign, encodeMsgSend, MSG_SEND_TYPE_URL } from './msg-send';

// tm2-js-client uses Buffer for ABCI / broadcast helpers
ensureBuffer();

/** Default gas wanted for a simple bank send. */
export const TM2_DEFAULT_GAS_WANTED = 100_000n;

/**
 * Fallback fee when gas-price query fails.
 * Live gnoland-1 quotes ~1 ugnot / 1000 gas; 100_000ugnot is a safe buffer.
 */
export const TM2_FALLBACK_GAS_FEE = '100000ugnot';

export interface Tm2SendParams {
  mnemonic: string;
  accountIndex?: number;
  networkId: string;
  toAddress: string;
  /** Amount in smallest units (ugnot), decimal string of an integer. */
  amount: string;
  denom?: string;
  memo?: string;
  /** Override fee coin string, e.g. `1000ugnot`. */
  gasFee?: string;
  gasWanted?: bigint;
  rpcUrl?: string;
}

export interface Tm2FeeEstimate {
  amount: string;
  denom: string;
  gasWanted: string;
  formatted: string;
}

function assertPositiveIntegerAmount(amount: string): void {
  if (!/^\d+$/.test(amount) || amount === '0' || /^0\d+/.test(amount)) {
    throw new Error('Invalid tm2 send amount');
  }
}

function getNetwork(networkId: string): Tm2NetworkConfig {
  const network = networkRegistry.getTm2(networkId);
  if (!network) {
    throw new Error(`tm2 network ${networkId} not found`);
  }
  return network;
}

/**
 * Estimate fee in ugnot from the node's recommended gas price.
 */
export async function estimateTm2SendFee(
  networkId: string,
  rpcUrl?: string,
  gasWanted: bigint = TM2_DEFAULT_GAS_WANTED
): Promise<Tm2FeeEstimate> {
  const network = getNetwork(networkId);
  const url = rpcUrl || network.rpcUrls[0];
  const denom = network.feeDenom;
  const decimals = network.decimals;

  try {
    // Temporary wallet only to query gas price via a connected provider.
    const wallet = await Wallet.createRandom({ addressPrefix: network.bech32Prefix });
    const provider = await JSONRPCProvider.create(url);
    wallet.connect(provider);
    const gasPrice = await wallet.getGasPrice();
    if (!gasPrice || !(gasPrice.gas > 0)) {
      throw new Error('tm2 gas price unavailable');
    }
    const perGas = gasPrice.amount / gasPrice.gas;
    const raw = Math.ceil(Number(gasWanted) * perGas * 1.5);
    const feeAmount = Math.max(raw, 1).toString();
    const feeDenom = gasPrice.denom || denom;
    const human = Number(feeAmount) / Math.pow(10, decimals);
    return {
      amount: feeAmount,
      denom: feeDenom,
      gasWanted: gasWanted.toString(10),
      formatted: `~${human < 0.001 ? human.toFixed(6) : human.toFixed(4)} ${network.symbol}`,
    };
  } catch {
    const match = /^(\d+)/.exec(TM2_FALLBACK_GAS_FEE);
    const feeAmount = match?.[1] ?? '100000';
    const human = Number(feeAmount) / Math.pow(10, decimals);
    return {
      amount: feeAmount,
      denom,
      gasWanted: gasWanted.toString(10),
      formatted: `~${human.toFixed(4)} ${network.symbol}`,
    };
  }
}

function extractCommitHash(result: BroadcastTxCommitResult): string {
  if (!result?.hash) {
    throw new Error('tm2 broadcast returned no hash');
  }
  const checkCode = result.check_tx?.ResponseBase?.Error;
  if (checkCode) {
    const log = result.check_tx?.ResponseBase?.Log || JSON.stringify(checkCode);
    throw new Error(`tm2 check_tx failed: ${log}`);
  }
  const deliverErr = result.deliver_tx?.ResponseBase?.Error;
  if (deliverErr) {
    const log = result.deliver_tx?.ResponseBase?.Log || JSON.stringify(deliverErr);
    throw new Error(`tm2 deliver_tx failed: ${log}`);
  }
  return result.hash;
}

/**
 * Sign and broadcast a `/bank.MsgSend` on a tm2 network (GNOT on gnoland-1).
 * Returns the transaction hash (hex/base64 as reported by the node).
 */
export async function sendTm2Tokens(params: Tm2SendParams): Promise<string> {
  assertPositiveIntegerAmount(params.amount);

  const network = getNetwork(params.networkId);
  const denom = params.denom || network.feeDenom;
  const rpcUrl = params.rpcUrl || network.rpcUrls[0];
  const accountIndex = params.accountIndex ?? 0;
  const gasWanted = params.gasWanted ?? TM2_DEFAULT_GAS_WANTED;

  const wallet = await Wallet.fromMnemonic(params.mnemonic, {
    addressPrefix: network.bech32Prefix,
    accountIndex,
  });
  const provider = await JSONRPCProvider.create(rpcUrl);
  wallet.connect(provider);

  const fromAddress = await wallet.getAddress();
  const amountCoin = `${params.amount}${denom}`;

  let gasFee = params.gasFee;
  if (!gasFee) {
    const estimate = await estimateTm2SendFee(params.networkId, rpcUrl, gasWanted);
    gasFee = `${estimate.amount}${estimate.denom}`;
  }

  const sendMsg = {
    from_address: fromAddress,
    to_address: params.toAddress,
    amount: amountCoin,
  };

  const tx: Tx = {
    messages: [
      {
        type_url: MSG_SEND_TYPE_URL,
        value: encodeMsgSend(sendMsg),
      },
    ],
    fee: {
      gas_wanted: gasWanted,
      gas_fee: gasFee,
    },
    memo: params.memo ?? '',
    signatures: [],
  };

  const signed = await wallet.signTransaction(tx, decodeTxMessagesForSign);
  const result = (await wallet.sendTransaction(
    signed,
    TransactionEndpoint.BROADCAST_TX_COMMIT
  )) as BroadcastTxCommitResult;

  return extractCommitHash(result);
}
