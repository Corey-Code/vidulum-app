/**
 * Map WalletConnect session_request methods onto Vidulum's existing signers.
 *
 * Cosmos → Keyring signAmino / signDirect / accounts
 * EVM    → viem wallet client from keyring EVM keys (same as Swap)
 * Solana → @solana/web3.js Keypair (same as Swap / send)
 */

import {
  createWalletClient,
  defineChain,
  hexToNumber,
  hexToString,
  http,
  isHex,
  type Hex,
  type TransactionRequest,
} from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import { Keypair, Transaction, VersionedTransaction } from '@solana/web3.js';
import { ed25519 } from '@noble/curves/ed25519.js';
import * as secp256k1 from '@noble/secp256k1';
import { ensureBuffer } from '@/lib/buffer-polyfill';
import { isEthSecpCosmosNetwork } from '@/lib/cosmos/ethsecp256k1';
import { Keyring } from '@/lib/crypto/keyring';
import {
  getHealthyEndpoint,
  networkRegistry,
  type CosmosNetworkConfig,
  type EvmNetworkConfig,
} from '@/lib/networks';
import { isSupportedWcMethod } from './namespaces';

ensureBuffer();

export type SignerContext = {
  keyring: Keyring;
  accountIndex: number;
};

function toHexPrivateKey(privateKey: Uint8Array): Hex {
  return `0x${Array.from(privateKey)
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('')}` as Hex;
}

function parseCaipChainId(chainId: string): { namespace: string; reference: string } {
  const [namespace, ...rest] = chainId.split(':');
  return { namespace, reference: rest.join(':') };
}

async function ensureEvmAccount(
  keyring: Keyring,
  network: EvmNetworkConfig,
  accountIndex: number
) {
  let evmAccount = keyring.getEvmAccount(network.id, accountIndex);
  if (!evmAccount || evmAccount.privateKey.length === 0) {
    evmAccount = await keyring.deriveEvmAccount(network.id, network.chainId, accountIndex);
  }
  if (!evmAccount?.privateKey?.length) {
    throw new Error(`Could not derive EVM key for chain ${network.chainId}`);
  }
  return evmAccount;
}

function findEvmNetwork(chainRef: string): EvmNetworkConfig {
  const chainIdNum = Number(chainRef);
  const network = networkRegistry
    .getByType('evm')
    .find((n) => n.chainId === chainIdNum || n.id === chainRef) as EvmNetworkConfig | undefined;
  if (!network) {
    throw new Error(`Unsupported EVM chain: ${chainRef}`);
  }
  return network;
}

function findCosmosNetwork(chainRef: string): CosmosNetworkConfig {
  const network =
    (networkRegistry.get(chainRef) as CosmosNetworkConfig | undefined) ||
    (networkRegistry.getByType('cosmos').find((n) => n.id === chainRef) as
      | CosmosNetworkConfig
      | undefined);
  if (!network || network.type !== 'cosmos') {
    throw new Error(`Unsupported Cosmos chain: ${chainRef}`);
  }
  return network;
}

function cosmosAddressFor(
  keyring: Keyring,
  network: CosmosNetworkConfig,
  accountIndex: number
): string {
  const accounts = keyring.getAccounts();
  const account = accounts.find((a) => a.accountIndex === accountIndex) || accounts[0];
  if (!account) throw new Error('No account available');
  const ethSecp = keyring.getEthSecpAddress(network.bech32Prefix, accountIndex);
  if (ethSecp) return ethSecp;
  return Keyring.convertAddress(account.address, network.bech32Prefix);
}

async function handleCosmosRequest(
  method: string,
  params: unknown,
  chainRef: string,
  ctx: SignerContext
): Promise<unknown> {
  const network = findCosmosNetwork(chainRef);
  const address = cosmosAddressFor(ctx.keyring, network, ctx.accountIndex);

  switch (method) {
    case 'cosmos_getAccounts': {
      const accounts = ctx.keyring.getAccounts();
      const account = accounts.find((a) => a.accountIndex === ctx.accountIndex) || accounts[0];
      if (!account) throw new Error('No accounts');

      // eth-secp chains (Injective / Evmos) must return the coin-type-60 pubkey that
      // matches the bech32 address; the cosmos hub pubkey would fail WCCosmosWallet consumers.
      let pubkey = Buffer.from(account.pubKey).toString('base64');
      let algo = account.algo || 'secp256k1';
      if (isEthSecpCosmosNetwork(network)) {
        const evmAccount = ctx.keyring.getEvmAccount(network.id, ctx.accountIndex);
        const priv = evmAccount?.privateKey;
        if (priv?.length) {
          const ethPub = secp256k1.getPublicKey(priv, true);
          pubkey = Buffer.from(ethPub).toString('base64');
          algo = 'secp256k1';
        }
      }

      return [
        {
          address,
          algo,
          pubkey,
        },
      ];
    }
    case 'cosmos_signAmino': {
      const p = params as { signerAddress?: string; signDoc?: unknown } | unknown[];
      const signerAddress = Array.isArray(p)
        ? String(p[0])
        : String((p as { signerAddress?: string }).signerAddress || address);
      const signDoc = Array.isArray(p) ? p[1] : (p as { signDoc: unknown }).signDoc;
      const result = await ctx.keyring.signAmino(signerAddress, signDoc as never);
      return {
        signed: result.signed,
        signature: result.signature,
      };
    }
    case 'cosmos_signDirect': {
      const p = params as {
        signerAddress?: string;
        signDoc?: {
          bodyBytes: number[] | Uint8Array;
          authInfoBytes: number[] | Uint8Array;
          chainId: string;
          accountNumber: string | number | bigint;
        };
      };
      const signerAddress = String(p.signerAddress || address);
      const sd = p.signDoc;
      if (!sd) throw new Error('Missing signDoc');
      const directSignDoc = {
        bodyBytes: sd.bodyBytes instanceof Uint8Array ? sd.bodyBytes : new Uint8Array(sd.bodyBytes),
        authInfoBytes:
          sd.authInfoBytes instanceof Uint8Array
            ? sd.authInfoBytes
            : new Uint8Array(sd.authInfoBytes),
        chainId: sd.chainId,
        accountNumber: BigInt(sd.accountNumber),
      };
      const result = await ctx.keyring.signDirect(signerAddress, directSignDoc);
      return {
        signed: {
          bodyBytes: Array.from(result.signed.bodyBytes),
          authInfoBytes: Array.from(result.signed.authInfoBytes),
          chainId: result.signed.chainId,
          accountNumber: result.signed.accountNumber.toString(),
        },
        signature: result.signature,
      };
    }
    default:
      throw new Error(`Unsupported Cosmos method: ${method}`);
  }
}

async function handleEip155Request(
  method: string,
  params: unknown,
  chainRef: string,
  ctx: SignerContext
): Promise<unknown> {
  const network = findEvmNetwork(chainRef);
  const evmAccount = await ensureEvmAccount(ctx.keyring, network, ctx.accountIndex);
  const account = privateKeyToAccount(toHexPrivateKey(evmAccount.privateKey));
  const rpc = getHealthyEndpoint(network.rpcUrls) || network.rpcUrls[0];
  const chain = defineChain({
    id: network.chainId,
    name: network.name,
    nativeCurrency: network.nativeCurrency,
    rpcUrls: {
      default: { http: [rpc] },
      public: { http: [rpc] },
    },
  });
  const walletClient = createWalletClient({
    account,
    chain,
    transport: http(rpc),
  });

  switch (method) {
    case 'eth_accounts':
    case 'eth_requestAccounts':
      return [account.address];
    case 'eth_chainId':
      return `0x${network.chainId.toString(16)}`;
    case 'personal_sign': {
      const p = params as [string, string] | { data: string; address?: string };
      let message: string;
      if (Array.isArray(p)) {
        message = p[0];
      } else {
        message = p.data;
      }
      const raw = isHex(message) ? hexToString(message) : message;
      return walletClient.signMessage({ message: raw });
    }
    case 'eth_sign': {
      const p = params as [string, string];
      const data = p[1];
      return walletClient.signMessage({
        message: isHex(data) ? { raw: data as Hex } : data,
      });
    }
    case 'eth_signTypedData':
    case 'eth_signTypedData_v4': {
      const p = params as [string, string | object];
      const typed =
        typeof p[1] === 'string'
          ? (JSON.parse(p[1]) as {
              domain: Record<string, unknown>;
              types: Record<string, unknown>;
              message: Record<string, unknown>;
              primaryType?: string;
            })
          : (p[1] as {
              domain: Record<string, unknown>;
              types: Record<string, Array<{ name: string; type: string }>>;
              message: Record<string, unknown>;
              primaryType?: string;
            });
      const { domain, types, message, primaryType } = typed;
      const typesWithoutEip712 = { ...types } as Record<
        string,
        Array<{ name: string; type: string }>
      >;
      delete typesWithoutEip712.EIP712Domain;
      return walletClient.signTypedData({
        domain: domain as never,
        types: typesWithoutEip712,
        primaryType: (primaryType || Object.keys(typesWithoutEip712)[0]) as never,
        message: message as never,
      });
    }
    case 'eth_sendTransaction': {
      const p = params as [TransactionRequest] | TransactionRequest;
      const tx = Array.isArray(p) ? p[0] : p;
      const toValue = (v: unknown): bigint | undefined => {
        if (v === undefined || v === null) return undefined;
        if (typeof v === 'bigint') return v;
        if (typeof v === 'string' && isHex(v)) return BigInt(hexToNumber(v as Hex));
        return BigInt(Number(v));
      };
      const hash = await walletClient.sendTransaction({
        to: tx.to,
        data: tx.data,
        value: toValue(tx.value),
        gas: toValue(tx.gas),
        chain,
        account,
      });
      return hash;
    }
    default:
      throw new Error(`Unsupported EIP-155 method: ${method}`);
  }
}

function decodeSolanaTransaction(encoded: string): Transaction | VersionedTransaction {
  const raw = Uint8Array.from(atob(encoded), (c) => c.charCodeAt(0));
  try {
    return VersionedTransaction.deserialize(raw);
  } catch {
    return Transaction.from(raw);
  }
}

async function handleSolanaRequest(
  method: string,
  params: unknown,
  ctx: SignerContext
): Promise<unknown> {
  const svmNetwork =
    networkRegistry.getSvm('solana-mainnet') ||
    networkRegistry.getByType('svm').find((n) => n.cluster === 'mainnet-beta') ||
    networkRegistry.getByType('svm')[0];
  if (!svmNetwork) throw new Error('No SVM network configured');

  const privateKey = await ctx.keyring.getSvmPrivateKey(svmNetwork.id, ctx.accountIndex);
  if (!privateKey?.length) {
    throw new Error('Could not derive Solana signing key');
  }
  const keypair = Keypair.fromSeed(privateKey.slice(0, 32));

  switch (method) {
    case 'solana_signMessage': {
      const p = params as { message: string } | [string];
      const message = Array.isArray(p) ? p[0] : p.message;
      const bytes = Uint8Array.from(atob(message), (c) => c.charCodeAt(0));
      const signature = ed25519.sign(bytes, keypair.secretKey.slice(0, 32));
      return {
        signature: Buffer.from(signature).toString('base64'),
        publicKey: keypair.publicKey.toBase58(),
      };
    }
    case 'solana_signTransaction': {
      const p = params as { transaction: string } | string;
      const encoded = typeof p === 'string' ? p : p.transaction;
      const tx = decodeSolanaTransaction(encoded);
      if (tx instanceof VersionedTransaction) {
        tx.sign([keypair]);
        return {
          signature: Buffer.from(tx.signatures[0]).toString('base64'),
          transaction: Buffer.from(tx.serialize()).toString('base64'),
        };
      }
      tx.partialSign(keypair);
      const sig = tx.signatures.find((s) => s.publicKey.equals(keypair.publicKey))?.signature;
      return {
        signature: sig ? Buffer.from(sig).toString('base64') : '',
        transaction: Buffer.from(
          tx.serialize({ requireAllSignatures: false, verifySignatures: false })
        ).toString('base64'),
      };
    }
    default:
      throw new Error(`Unsupported Solana method: ${method}`);
  }
}

/**
 * Execute a WC session_request against existing signers.
 * Throws on unsupported method/chain or signing failure.
 */
export async function executeWcRequest(
  chainId: string,
  method: string,
  params: unknown,
  ctx: SignerContext
): Promise<unknown> {
  if (!isSupportedWcMethod(chainId, method)) {
    throw new Error(`Unsupported WalletConnect method: ${method} on ${chainId}`);
  }

  const { namespace, reference } = parseCaipChainId(chainId);

  switch (namespace) {
    case 'cosmos':
      return handleCosmosRequest(method, params, reference, ctx);
    case 'eip155':
      return handleEip155Request(method, params, reference, ctx);
    case 'solana':
      return handleSolanaRequest(method, params, ctx);
    default:
      throw new Error(`Unsupported WalletConnect namespace: ${namespace}`);
  }
}

/** Resolve a display address for prompts (best-effort). */
export function previewRequestAddress(chainId: string, ctx: SignerContext): string | undefined {
  try {
    const { namespace, reference } = parseCaipChainId(chainId);
    if (namespace === 'cosmos') {
      return cosmosAddressFor(ctx.keyring, findCosmosNetwork(reference), ctx.accountIndex);
    }
    if (namespace === 'eip155') {
      const network = findEvmNetwork(reference);
      return ctx.keyring.getEvmAddress(network.id, ctx.accountIndex);
    }
    if (namespace === 'solana') {
      const svm = networkRegistry.getSvm('solana-mainnet');
      return svm ? ctx.keyring.getSvmAddress(svm.id, ctx.accountIndex) : undefined;
    }
  } catch {
    return undefined;
  }
  return undefined;
}
