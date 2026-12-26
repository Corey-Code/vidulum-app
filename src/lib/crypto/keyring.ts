import { ensureBuffer } from '../buffer-polyfill';
import { DirectSecp256k1HdWallet, makeCosmoshubPath } from '@cosmjs/proto-signing';
import {
  AminoSignResponse,
  StdSignDoc,
  makeSignDoc as makeAminoSignDoc,
  Secp256k1HdWallet,
} from '@cosmjs/amino';
import { DirectSignResponse } from '@cosmjs/proto-signing';
import { toBech32, fromBech32 } from '@cosmjs/encoding';
import { sha256 } from '@noble/hashes/sha256';
import * as secp256k1 from '@noble/secp256k1';
import * as bip39 from 'bip39';
import {
  deriveBitcoinKeyPairFromSeed,
  getBitcoinAddress,
  getBitcoinDerivationPath,
  getUtxoAddress,
  getUtxoDerivationPath,
  BitcoinNetwork,
  UtxoNetworkId,
  UTXO_NETWORKS,
  UtxoAddressStyle,
  UtxoDerivationMode,
  resolveUtxoAddressStyle,
} from './bitcoin';
import { deriveEvmKeyPair, getEvmDerivationPath } from './evm';
import { deriveSolanaKeyPair, getSolanaDerivationPath } from './solana';
import { deriveEd25519KeyPair, getEd25519DerivationPath } from './ed25519';
import {
  deriveEthSecpBech32Address,
  ethHexToBech32,
  isEthSecpCosmosPrefix,
} from '@/lib/cosmos/ethsecp256k1';
import { networkRegistry } from '@/lib/networks';
import type { KeyringCapability } from '@/types/session';

// Ensure Buffer is available at module load time
const BufferImpl = ensureBuffer();

export interface KeyringAccount {
  id: string;
  name: string;
  address: string;
  pubKey: Uint8Array;
  algo: string;
  hdPath: string;
  accountIndex: number; // Track which HD index this account uses
}

// Bitcoin account with additional fields
export interface BitcoinKeyringAccount {
  id: string;
  name: string;
  address: string;
  publicKey: Uint8Array;
  privateKey: Uint8Array;
  network: BitcoinNetwork;
  addressType: 'p2wpkh' | 'p2sh-p2wpkh' | 'p2pkh';
  hdPath: string;
  accountIndex: number;
}

// EVM account
export interface EvmKeyringAccount {
  id: string;
  name: string;
  address: string;
  publicKey: Uint8Array;
  privateKey: Uint8Array;
  chainId: number;
  hdPath: string;
  accountIndex: number;
}

// SVM (Solana) account
export interface SvmKeyringAccount {
  id: string;
  name: string;
  address: string; // Base58-encoded public key
  publicKey: Uint8Array;
  privateKey: Uint8Array;
  cluster: string; // mainnet-beta, testnet, devnet
  hdPath: string;
  accountIndex: number;
}

// Ed25519 account+nonce family (Vyrion, etc.)
export interface Ed25519KeyringAccount {
  id: string;
  name: string;
  address: string;
  publicKey: Uint8Array;
  privateKey: Uint8Array;
  networkId: string;
  addrVersion: number;
  hdPath: string;
  accountIndex: number;
}

export class Keyring {
  private wallet: DirectSecp256k1HdWallet | null = null;
  private aminoWallet: Secp256k1HdWallet | null = null;
  private accounts: KeyringAccount[] = [];
  private bitcoinAccounts: Map<string, BitcoinKeyringAccount> = new Map(); // `networkId-accountIndex` -> account
  private evmAccounts: Map<string, EvmKeyringAccount> = new Map(); // `networkId-accountIndex` -> account
  private svmAccounts: Map<string, SvmKeyringAccount> = new Map(); // `networkId-accountIndex` -> account
  private ed25519Accounts: Map<string, Ed25519KeyringAccount> = new Map();
  /** Cached ethsecp bech32 addresses (`prefix-accountIndex` → `inj1…` / `evmos1…`). */
  private ethSecpAddresses: Map<string, string> = new Map();
  private mnemonic: string = '';
  private prefix: string = 'bze';

  // Helper to create composite key for account maps
  private getAccountKey(
    networkId: string,
    accountIndex: number,
    style: UtxoAddressStyle = 'vidulum'
  ): string {
    return style === 'vidulum'
      ? `${networkId}-${accountIndex}`
      : `${networkId}-${accountIndex}-${style}`;
  }

  async createFromMnemonic(
    mnemonic: string,
    prefix: string = 'bze',
    accountIndices: number[] = [0]
  ): Promise<void> {
    this.mnemonic = mnemonic;
    this.prefix = prefix;

    // Create HD paths for all account indices
    const hdPaths = accountIndices.map((index) => makeCosmoshubPath(index));

    // Create both Direct and Amino wallets
    this.wallet = await DirectSecp256k1HdWallet.fromMnemonic(mnemonic, {
      prefix,
      hdPaths,
    });

    this.aminoWallet = await Secp256k1HdWallet.fromMnemonic(mnemonic, {
      prefix,
      hdPaths,
    });

    await this.loadAccounts(accountIndices);
  }

  async addAccount(name: string): Promise<KeyringAccount> {
    if (!this.mnemonic) {
      throw new Error('Wallet not initialized');
    }

    // Find the next available account index
    const existingIndices = this.accounts.map((acc) => acc.accountIndex);
    const nextIndex = existingIndices.length > 0 ? Math.max(...existingIndices) + 1 : 1;

    // Recreate wallets with all existing indices plus the new one
    const allIndices = [...existingIndices, nextIndex];
    const hdPaths = allIndices.map((index) => makeCosmoshubPath(index));

    this.wallet = await DirectSecp256k1HdWallet.fromMnemonic(this.mnemonic, {
      prefix: this.prefix,
      hdPaths,
    });

    this.aminoWallet = await Secp256k1HdWallet.fromMnemonic(this.mnemonic, {
      prefix: this.prefix,
      hdPaths,
    });

    // Get the new account from the wallet
    const cosmosAccounts = await this.wallet.getAccounts();
    const newCosmosAccount = cosmosAccounts[cosmosAccounts.length - 1];

    const newAccount: KeyringAccount = {
      id: `account-${nextIndex}`,
      name,
      address: newCosmosAccount.address,
      pubKey: newCosmosAccount.pubkey,
      algo: newCosmosAccount.algo,
      hdPath: `m/44'/118'/0'/0/${nextIndex}`,
      accountIndex: nextIndex,
    };

    this.accounts.push(newAccount);
    return newAccount;
  }

  getMnemonic(): string {
    return this.mnemonic;
  }

  async importFromMnemonic(
    mnemonic: string,
    name: string,
    prefix: string = 'bze'
  ): Promise<KeyringAccount> {
    await this.createFromMnemonic(mnemonic, prefix);
    if (this.accounts.length === 0) {
      throw new Error('No accounts generated from mnemonic');
    }

    const account = this.accounts[0];
    account.name = name;
    return account;
  }

  private async loadAccounts(accountIndices: number[]): Promise<void> {
    if (!this.wallet) {
      throw new Error('Wallet not initialized');
    }

    const cosmosAccounts = await this.wallet.getAccounts();
    this.accounts = cosmosAccounts.map((acc, i) => ({
      id: `account-${accountIndices[i]}`,
      name: `Account ${accountIndices[i] + 1}`,
      address: acc.address,
      pubKey: acc.pubkey,
      algo: acc.algo,
      hdPath: `m/44'/118'/0'/0/${accountIndices[i]}`,
      accountIndex: accountIndices[i],
    }));
  }

  async signAmino(signerAddress: string, signDoc: StdSignDoc): Promise<AminoSignResponse> {
    if (!this.aminoWallet) {
      throw new Error('Wallet not initialized');
    }

    return await this.aminoWallet.signAmino(signerAddress, signDoc);
  }

  async signDirect(
    signerAddress: string,
    signDoc: {
      bodyBytes: Uint8Array;
      authInfoBytes: Uint8Array;
      chainId: string;
      accountNumber: bigint;
    }
  ): Promise<DirectSignResponse> {
    if (!this.wallet) {
      throw new Error('Wallet not initialized');
    }

    return await this.wallet.signDirect(signerAddress, {
      ...signDoc,
      accountNumber: BigInt(signDoc.accountNumber),
    });
  }

  async signArbitrary(
    signerAddress: string,
    data: string | Uint8Array
  ): Promise<{ signature: string; pub_key: { type: string; value: string } }> {
    if (!this.wallet) {
      throw new Error('Wallet not initialized');
    }

    const dataBytes = typeof data === 'string' ? new TextEncoder().encode(data) : data;

    const account = this.accounts.find((acc) => acc.address === signerAddress);
    if (!account) {
      throw new Error('Account not found');
    }

    // Create a fake sign doc for arbitrary signing
    const signDoc = makeAminoSignDoc(
      [],
      { gas: '0', amount: [] },
      '',
      new TextEncoder().encode(dataBytes.toString()).toString(),
      0,
      0
    );

    const response = await this.signAmino(signerAddress, signDoc);

    return {
      signature: response.signature.signature,
      pub_key: {
        type: 'tendermint/PubKeySecp256k1',
        value: BufferImpl.from(account.pubKey).toString('base64'),
      },
    };
  }

  /**
   * Verify an arbitrary message signature (ADR-036)
   * This verifies that the signature was created by the public key in the signature
   */
  async verifyArbitrary(
    signerAddress: string,
    data: string | Uint8Array,
    signature: { signature: string; pub_key: { type: string; value: string } }
  ): Promise<boolean> {
    try {
      // Decode the signature and public key from base64
      const signatureBytes = BufferImpl.from(signature.signature, 'base64');
      const pubKeyBytes = BufferImpl.from(signature.pub_key.value, 'base64');

      // Verify the public key matches the signer address
      // Derive address from public key and compare
      const account = this.accounts.find((acc) => acc.address === signerAddress);
      if (account) {
        // If we have the account, verify the pubkey matches
        const storedPubKeyBase64 = BufferImpl.from(account.pubKey).toString('base64');
        if (storedPubKeyBase64 !== signature.pub_key.value) {
          return false;
        }
      }

      // Create the same sign doc that was used for signing
      const dataBytes = typeof data === 'string' ? new TextEncoder().encode(data) : data;
      const signDoc = makeAminoSignDoc(
        [],
        { gas: '0', amount: [] },
        '',
        new TextEncoder().encode(dataBytes.toString()).toString(),
        0,
        0
      );

      // Serialize and hash the sign doc (same as what was signed)
      const signDocBytes = new TextEncoder().encode(JSON.stringify(signDoc));
      const messageHash = sha256(signDocBytes);

      // Verify the signature using secp256k1
      const isValid = secp256k1.verify(signatureBytes, messageHash, pubKeyBytes);

      return isValid;
    } catch (error) {
      return false;
    }
  }

  getAccounts(): KeyringAccount[] {
    return [...this.accounts];
  }

  getAccount(address: string): KeyringAccount | undefined {
    return this.accounts.find((acc) => acc.address === address);
  }

  // Convert an address from one bech32 prefix to another
  // Works because all Cosmos chains with coinType 118 use the same underlying key.
  // Do NOT use this for ethsecp prefixes (inj/evmos) — those use coin type 60.
  static convertAddress(address: string, newPrefix: string): string {
    if (isEthSecpCosmosPrefix(newPrefix)) {
      throw new Error(
        `Prefix ${newPrefix} uses ethsecp256k1 (coin type 60); use deriveEthSecpAddress instead of convertAddress`
      );
    }
    try {
      const { prefix: fromPrefix, data } = fromBech32(address);
      if (isEthSecpCosmosPrefix(fromPrefix)) {
        throw new Error(
          `Cannot rewrite ethsecp address ${address} via coin-type-118 convertAddress`
        );
      }
      return toBech32(newPrefix, data);
    } catch (error) {
      if (error instanceof Error) throw error;
      throw new Error('Invalid address format');
    }
  }

  private ethSecpCacheKey(prefix: string, accountIndex: number): string {
    return `${prefix}-${accountIndex}`;
  }

  /**
   * Sync lookup for a cached ethsecp bech32 address (Injective / Evmos).
   * Falls back to rewriting any already-derived EVM 0x address for this index.
   */
  getEthSecpAddress(prefix: string, accountIndex: number = 0): string | undefined {
    const cached = this.ethSecpAddresses.get(this.ethSecpCacheKey(prefix, accountIndex));
    if (cached) return cached;

    for (const evmAccount of this.evmAccounts.values()) {
      if (evmAccount.accountIndex === accountIndex && evmAccount.address?.startsWith('0x')) {
        try {
          const address = ethHexToBech32(evmAccount.address, prefix);
          this.ethSecpAddresses.set(this.ethSecpCacheKey(prefix, accountIndex), address);
          return address;
        } catch {
          // continue searching other cached EVM accounts
        }
      }
    }
    return undefined;
  }

  /**
   * Derive and cache an ethsecp bech32 address from the mnemonic (coin type 60).
   */
  async deriveEthSecpAddress(prefix: string, accountIndex: number = 0): Promise<string> {
    const existing = this.getEthSecpAddress(prefix, accountIndex);
    if (existing) return existing;

    if (!this.mnemonic) {
      throw new Error('Mnemonic not available - wallet may need to be unlocked');
    }

    const address = await deriveEthSecpBech32Address(this.mnemonic, prefix, accountIndex);
    this.ethSecpAddresses.set(this.ethSecpCacheKey(prefix, accountIndex), address);
    return address;
  }

  // Get address for a specific chain prefix
  getAddressForChain(accountIndex: number, prefix: string): string | undefined {
    if (isEthSecpCosmosPrefix(prefix)) {
      return this.getEthSecpAddress(prefix, accountIndex);
    }

    const account = this.accounts.find((acc) => acc.accountIndex === accountIndex);
    if (!account) return undefined;

    // If same prefix, return stored address
    if (account.address.startsWith(prefix)) {
      return account.address;
    }

    // Convert to new prefix
    return Keyring.convertAddress(account.address, prefix);
  }

  getWallet(): DirectSecp256k1HdWallet {
    if (!this.wallet) {
      throw new Error('Wallet not initialized');
    }
    return this.wallet;
  }

  /**
   * Get a wallet instance with a specific chain prefix for signing transactions
   * This creates a new wallet with the same mnemonic but different prefix
   * @param prefix - The bech32 prefix for the chain
   * @param accountIndex - Optional specific account index to include (ensures this account is derived)
   */
  async getWalletForChain(prefix: string, accountIndex?: number): Promise<DirectSecp256k1HdWallet> {
    // Session restore keeps a CosmJS Direct wallet that can still sign for the
    // base prefix, but does not keep the mnemonic in memory. Reuse it whenever
    // the requested prefix matches and the account is already loaded — otherwise
    // Stake VDL / Offers / native stake fail with "Mnemonic not available"
    // after a refresh even though the UI shows unlocked.
    if (!this.mnemonic) {
      if (this.wallet && prefix === this.prefix) {
        if (
          accountIndex !== undefined &&
          !this.accounts.some((acc) => acc.accountIndex === accountIndex)
        ) {
          throw new Error('Mnemonic not available - wallet may need to be unlocked');
        }
        return this.wallet;
      }
      throw new Error('Mnemonic not available - wallet may need to be unlocked');
    }

    // If the prefix matches our current wallet and no specific account requested, return it
    if (prefix === this.prefix && this.wallet && accountIndex === undefined) {
      return this.wallet;
    }

    // Same-prefix + known account: no need to re-derive from mnemonic
    if (
      prefix === this.prefix &&
      this.wallet &&
      accountIndex !== undefined &&
      this.accounts.some((acc) => acc.accountIndex === accountIndex)
    ) {
      return this.wallet;
    }

    // Create HD paths for all account indices we have
    let accountIndices = this.accounts.map((acc) => acc.accountIndex);

    // Ensure the requested accountIndex is included
    if (accountIndex !== undefined && !accountIndices.includes(accountIndex)) {
      accountIndices = [...accountIndices, accountIndex];
    }

    // If no accounts, default to account 0
    if (accountIndices.length === 0) {
      accountIndices = [0];
    }

    const hdPaths = accountIndices.map((index) => makeCosmoshubPath(index));

    // Create a new wallet with the requested prefix
    const wallet = await DirectSecp256k1HdWallet.fromMnemonic(this.mnemonic, {
      prefix,
      hdPaths,
    });

    return wallet;
  }

  /**
   * Get a combined signer (Amino + Direct) for a specific chain prefix.
   * Some integrations (e.g. Skip Go Widget) require both signAmino and signDirect
   * to be available on the same signer object.
   * @param prefix - The bech32 prefix for the chain
   * @param accountIndex - Optional specific account index to include
   */
  async getCombinedSignerForChain(
    prefix: string,
    accountIndex?: number
  ): Promise<{ getAccounts: () => Promise<readonly import('@cosmjs/amino').AccountData[]>; signAmino: Secp256k1HdWallet['signAmino']; signDirect: DirectSecp256k1HdWallet['signDirect'] }> {
    // Preferred path: derive prefix-specific wallets from mnemonic when available.
    if (this.mnemonic) {
      let accountIndices = this.accounts.map((acc) => acc.accountIndex);
      if (accountIndex !== undefined && !accountIndices.includes(accountIndex)) {
        accountIndices = [...accountIndices, accountIndex];
      }
      if (accountIndices.length === 0) {
        accountIndices = [0];
      }
      const hdPaths = accountIndices.map((index) => makeCosmoshubPath(index));

      const [aminoWallet, directWallet] = await Promise.all([
        Secp256k1HdWallet.fromMnemonic(this.mnemonic, { prefix, hdPaths }),
        DirectSecp256k1HdWallet.fromMnemonic(this.mnemonic, { prefix, hdPaths }),
      ]);

      return {
        getAccounts: () => directWallet.getAccounts(),
        signAmino: (signerAddress: string, signDoc: StdSignDoc) =>
          aminoWallet.signAmino(signerAddress, signDoc),
        signDirect: (signerAddress: string, signDoc: Parameters<DirectSecp256k1HdWallet['signDirect']>[1]) =>
          directWallet.signDirect(signerAddress, signDoc),
      };
    }

    // Fallback path: wallet restored from serialized session without mnemonic.
    // In this mode, reuse existing wallets and map signer addresses between prefixes.
    if (!this.wallet || !this.aminoWallet) {
      throw new Error('Wallet not initialized');
    }

    const basePrefix = this.prefix;
    const mapToBasePrefix = (address: string) =>
      prefix === basePrefix ? address : Keyring.convertAddress(address, basePrefix);
    const mapToTargetPrefix = (address: string) =>
      prefix === basePrefix ? address : Keyring.convertAddress(address, prefix);

    return {
      getAccounts: async () => {
        const accounts = await this.wallet!.getAccounts();
        return accounts.map((account) => ({
          ...account,
          address: mapToTargetPrefix(account.address),
        }));
      },
      signAmino: (signerAddress: string, signDoc: StdSignDoc) =>
        this.aminoWallet!.signAmino(mapToBasePrefix(signerAddress), signDoc),
      signDirect: (signerAddress: string, signDoc: Parameters<DirectSecp256k1HdWallet['signDirect']>[1]) =>
        this.wallet!.signDirect(mapToBasePrefix(signerAddress), signDoc),
    };
  }

  // ============================================================================
  // Bitcoin Support
  // ============================================================================

  /**
   * Derive a UTXO account from the mnemonic
   * Supports Bitcoin, Zcash, Flux, Ravencoin, and other UTXO chains
   */
  async deriveBitcoinAccount(
    networkId: string,
    network: BitcoinNetwork = 'mainnet',
    accountIndex: number = 0,
    addressType: 'p2wpkh' | 'p2sh-p2wpkh' | 'p2pkh' | 'transparent' = 'p2wpkh',
    derivationMode: UtxoDerivationMode = 'keplr'
  ): Promise<BitcoinKeyringAccount> {
    if (!this.mnemonic) {
      throw new Error('Wallet not initialized');
    }

    const style: UtxoAddressStyle = derivationMode === 'bip44' ? 'standard' : 'vidulum';

    // Check if already derived using composite key
    const accountKey = this.getAccountKey(networkId, accountIndex, style);
    const existing = this.bitcoinAccounts.get(accountKey);

    // Return existing if it has valid keys (non-empty)
    if (existing && existing.privateKey.length > 0) {
      return existing;
    }

    // Derive keys - ensure seed is a proper Uint8Array
    const seedBuffer = await bip39.mnemonicToSeed(this.mnemonic);
    const seed = new Uint8Array(seedBuffer);

    let path: string;
    let address: string;

    // Check if this is a known UTXO network with specific parameters
    if (networkId in UTXO_NETWORKS) {
      // Use UTXO-specific derivation path and address generation
      const utxoNetworkId = networkId as UtxoNetworkId;
      // Pass addressType to get correct BIP purpose (84 for native SegWit, 44 for legacy, etc.)
      path = getUtxoDerivationPath(
        utxoNetworkId,
        accountIndex,
        0,
        false,
        addressType,
        derivationMode
      );
      const keyPair = await deriveBitcoinKeyPairFromSeed(seed, path);
      address = getUtxoAddress(keyPair.publicKey, utxoNetworkId, addressType);

      const account: BitcoinKeyringAccount = {
        id: `utxo-${networkId}-${accountIndex}`,
        name: `${UTXO_NETWORKS[utxoNetworkId].name} Account ${accountIndex + 1}`,
        address,
        publicKey: keyPair.publicKey,
        privateKey: keyPair.privateKey,
        network,
        addressType: addressType === 'transparent' ? 'p2pkh' : addressType,
        hdPath: path,
        accountIndex,
      };

      this.bitcoinAccounts.set(accountKey, account);
      return account;
    } else {
      // Fallback to Bitcoin-style derivation for unknown networks
      path = getBitcoinDerivationPath(
        accountIndex,
        0,
        false,
        addressType === 'transparent' ? 'p2pkh' : addressType,
        network,
        derivationMode
      );
      const keyPair = await deriveBitcoinKeyPairFromSeed(seed, path);
      address = getBitcoinAddress(
        keyPair.publicKey,
        addressType === 'transparent' ? 'p2pkh' : addressType,
        network
      );

      const account: BitcoinKeyringAccount = {
        id: `bitcoin-${networkId}-${accountIndex}`,
        name: `Bitcoin Account ${accountIndex + 1}`,
        address,
        publicKey: keyPair.publicKey,
        privateKey: keyPair.privateKey,
        network,
        addressType: addressType === 'transparent' ? 'p2pkh' : addressType,
        hdPath: path,
        accountIndex,
      };

      this.bitcoinAccounts.set(accountKey, account);
      return account;
    }
  }

  /**
   * Get Bitcoin account for a network and account index
   */
  getBitcoinAccount(
    networkId: string,
    accountIndex: number = 0,
    style: UtxoAddressStyle = 'vidulum'
  ): BitcoinKeyringAccount | undefined {
    const accountKey = this.getAccountKey(networkId, accountIndex, style);
    return this.bitcoinAccounts.get(accountKey);
  }

  /**
   * Get all Bitcoin accounts
   */
  getAllBitcoinAccounts(): BitcoinKeyringAccount[] {
    return Array.from(this.bitcoinAccounts.values());
  }

  /**
   * Get Bitcoin address for a network and account index
   */
  getBitcoinAddress(
    networkId: string,
    accountIndex: number = 0,
    style: UtxoAddressStyle = 'vidulum'
  ): string | undefined {
    const accountKey = this.getAccountKey(networkId, accountIndex, style);
    return this.bitcoinAccounts.get(accountKey)?.address;
  }

  /**
   * Get Bitcoin private key for signing (use carefully!)
   * Will re-derive keys if they were restored from session without keys
   */
  async getBitcoinPrivateKey(
    networkId: string,
    accountIndex: number = 0,
    style: UtxoAddressStyle = 'vidulum'
  ): Promise<Uint8Array | undefined> {
    const accountKey = this.getAccountKey(networkId, accountIndex, style);
    let account = this.bitcoinAccounts.get(accountKey);

    // If account doesn't exist or keys are empty, try to derive
    if ((!account || account.privateKey.length === 0) && this.mnemonic) {
      const network = networkRegistry.getBitcoin(networkId);
      if (network) {
        const { addressType, derivationMode } = resolveUtxoAddressStyle(
          network.addressType as 'p2wpkh' | 'p2sh-p2wpkh' | 'p2pkh' | 'transparent',
          style
        );
        const reDerived = await this.deriveBitcoinAccount(
          networkId,
          network.network,
          accountIndex,
          addressType === 'taproot' ? 'p2wpkh' : addressType,
          derivationMode
        );
        return reDerived?.privateKey;
      }
    }

    return account?.privateKey;
  }

  /**
   * Get Bitcoin public key
   * Will re-derive keys if they were restored from session without keys
   */
  async getBitcoinPublicKey(
    networkId: string,
    accountIndex: number = 0,
    style: UtxoAddressStyle = 'vidulum'
  ): Promise<Uint8Array | undefined> {
    const accountKey = this.getAccountKey(networkId, accountIndex, style);
    let account = this.bitcoinAccounts.get(accountKey);

    // If account doesn't exist or keys are empty, try to derive
    if ((!account || account.publicKey.length === 0) && this.mnemonic) {
      const network = networkRegistry.getBitcoin(networkId);
      if (network) {
        const { addressType, derivationMode } = resolveUtxoAddressStyle(
          network.addressType as 'p2wpkh' | 'p2sh-p2wpkh' | 'p2pkh' | 'transparent',
          style
        );
        const reDerived = await this.deriveBitcoinAccount(
          networkId,
          network.network,
          accountIndex,
          addressType === 'taproot' ? 'p2wpkh' : addressType,
          derivationMode
        );
        return reDerived?.publicKey;
      }
    }

    return account?.publicKey;
  }

  // ============================================================================
  // EVM Support
  // ============================================================================

  /**
   * Derive an EVM account from the mnemonic
   */
  async deriveEvmAccount(
    networkId: string,
    chainId: number,
    accountIndex: number = 0
  ): Promise<EvmKeyringAccount> {
    if (!this.mnemonic) {
      throw new Error('Wallet not initialized');
    }

    // Check if already derived using composite key
    const accountKey = this.getAccountKey(networkId, accountIndex);
    const existing = this.evmAccounts.get(accountKey);
    if (existing) {
      return existing;
    }

    // Derive EVM keys
    const keyPair = await deriveEvmKeyPair(this.mnemonic, accountIndex, 0);
    const path = getEvmDerivationPath(accountIndex, 0);

    const account: EvmKeyringAccount = {
      id: `evm-${networkId}-${accountIndex}`,
      name: `EVM Account ${accountIndex + 1}`,
      address: keyPair.address,
      publicKey: keyPair.publicKey,
      privateKey: keyPair.privateKey,
      chainId,
      hdPath: path,
      accountIndex,
    };

    this.evmAccounts.set(accountKey, account);
    return account;
  }

  /**
   * Get EVM account for a network and account index
   */
  getEvmAccount(networkId: string, accountIndex: number = 0): EvmKeyringAccount | undefined {
    const accountKey = this.getAccountKey(networkId, accountIndex);
    return this.evmAccounts.get(accountKey);
  }

  /**
   * Get all EVM accounts
   */
  getAllEvmAccounts(): EvmKeyringAccount[] {
    return Array.from(this.evmAccounts.values());
  }

  /**
   * Get EVM address for a network and account index
   */
  getEvmAddress(networkId: string, accountIndex: number = 0): string | undefined {
    const accountKey = this.getAccountKey(networkId, accountIndex);
    return this.evmAccounts.get(accountKey)?.address;
  }

  /**
   * Get EVM private key for signing (use carefully!)
   */
  getEvmPrivateKey(networkId: string, accountIndex: number = 0): Uint8Array | undefined {
    const accountKey = this.getAccountKey(networkId, accountIndex);
    return this.evmAccounts.get(accountKey)?.privateKey;
  }

  /**
   * Get EVM public key
   */
  getEvmPublicKey(networkId: string, accountIndex: number = 0): Uint8Array | undefined {
    const accountKey = this.getAccountKey(networkId, accountIndex);
    return this.evmAccounts.get(accountKey)?.publicKey;
  }

  // ============================================================================
  // SVM (Solana) Support
  // ============================================================================

  /**
   * Derive an SVM (Solana) account from the mnemonic
   */
  async deriveSvmAccount(
    networkId: string,
    cluster: string,
    accountIndex: number = 0
  ): Promise<SvmKeyringAccount> {
    if (!this.mnemonic) {
      throw new Error('Wallet not initialized');
    }

    // Check if already derived using composite key
    const accountKey = this.getAccountKey(networkId, accountIndex);
    const existing = this.svmAccounts.get(accountKey);
    if (existing && existing.privateKey.length > 0) {
      return existing;
    }

    // Derive Solana keys using Ed25519
    const keyPair = await deriveSolanaKeyPair(this.mnemonic, accountIndex);
    const path = getSolanaDerivationPath(accountIndex);

    const account: SvmKeyringAccount = {
      id: `svm-${networkId}-${accountIndex}`,
      name: `Solana Account ${accountIndex + 1}`,
      address: keyPair.address,
      publicKey: keyPair.publicKey,
      privateKey: keyPair.privateKey,
      cluster,
      hdPath: path,
      accountIndex,
    };

    this.svmAccounts.set(accountKey, account);
    return account;
  }

  /**
   * Get SVM account for a network and account index
   */
  getSvmAccount(networkId: string, accountIndex: number = 0): SvmKeyringAccount | undefined {
    const accountKey = this.getAccountKey(networkId, accountIndex);
    return this.svmAccounts.get(accountKey);
  }

  /**
   * Get all SVM accounts
   */
  getAllSvmAccounts(): SvmKeyringAccount[] {
    return Array.from(this.svmAccounts.values());
  }

  /**
   * Get SVM address for a network and account index
   */
  getSvmAddress(networkId: string, accountIndex: number = 0): string | undefined {
    const accountKey = this.getAccountKey(networkId, accountIndex);
    return this.svmAccounts.get(accountKey)?.address;
  }

  /**
   * Get SVM private key for signing (use carefully!)
   */
  async getSvmPrivateKey(
    networkId: string,
    accountIndex: number = 0
  ): Promise<Uint8Array | undefined> {
    const accountKey = this.getAccountKey(networkId, accountIndex);
    let account = this.svmAccounts.get(accountKey);

    // If account doesn't exist or keys are empty, try to derive
    if ((!account || account.privateKey.length === 0) && this.mnemonic) {
      const network = networkRegistry.getSvm(networkId);
      if (network) {
        const reDerived = await this.deriveSvmAccount(networkId, network.cluster, accountIndex);
        return reDerived?.privateKey;
      }
    }

    return account?.privateKey;
  }

  /**
   * Get SVM public key
   */
  async getSvmPublicKey(
    networkId: string,
    accountIndex: number = 0
  ): Promise<Uint8Array | undefined> {
    const accountKey = this.getAccountKey(networkId, accountIndex);
    let account = this.svmAccounts.get(accountKey);

    // If account doesn't exist or keys are empty, try to derive
    if ((!account || account.publicKey.length === 0) && this.mnemonic) {
      const network = networkRegistry.getSvm(networkId);
      if (network) {
        const reDerived = await this.deriveSvmAccount(networkId, network.cluster, accountIndex);
        return reDerived?.publicKey;
      }
    }

    return account?.publicKey;
  }

  // ============================================================================
  // Ed25519 (Vyrion) Support
  // ============================================================================

  /**
   * Derive an Ed25519-family account (Vyrion) from the mnemonic
   */
  async deriveEd25519Account(
    networkId: string,
    accountIndex: number = 0
  ): Promise<Ed25519KeyringAccount> {
    if (!this.mnemonic) {
      throw new Error('Wallet not initialized');
    }

    const accountKey = this.getAccountKey(networkId, accountIndex);
    const existing = this.ed25519Accounts.get(accountKey);
    if (existing && existing.privateKey.length > 0) {
      return existing;
    }

    const network = networkRegistry.getEd25519(networkId);
    if (!network) {
      throw new Error(`Ed25519 network ${networkId} not found`);
    }

    const keyPair = await deriveEd25519KeyPair(this.mnemonic, accountIndex, {
      coinType: network.coinType,
      addrVersion: network.addrVersion,
    });
    const path = getEd25519DerivationPath(accountIndex, network.coinType);

    const account: Ed25519KeyringAccount = {
      id: `ed25519-${networkId}-${accountIndex}`,
      name: `${network.name} Account ${accountIndex + 1}`,
      address: keyPair.address,
      publicKey: keyPair.publicKey,
      privateKey: keyPair.privateKey,
      networkId,
      addrVersion: network.addrVersion,
      hdPath: path,
      accountIndex,
    };

    this.ed25519Accounts.set(accountKey, account);
    return account;
  }

  getEd25519Account(networkId: string, accountIndex: number = 0): Ed25519KeyringAccount | undefined {
    const accountKey = this.getAccountKey(networkId, accountIndex);
    return this.ed25519Accounts.get(accountKey);
  }

  getAllEd25519Accounts(): Ed25519KeyringAccount[] {
    return Array.from(this.ed25519Accounts.values());
  }

  getEd25519Address(networkId: string, accountIndex: number = 0): string | undefined {
    const accountKey = this.getAccountKey(networkId, accountIndex);
    return this.ed25519Accounts.get(accountKey)?.address;
  }

  async getEd25519PrivateKey(
    networkId: string,
    accountIndex: number = 0
  ): Promise<Uint8Array | undefined> {
    const accountKey = this.getAccountKey(networkId, accountIndex);
    let account = this.ed25519Accounts.get(accountKey);

    if ((!account || account.privateKey.length === 0) && this.mnemonic) {
      if (networkRegistry.getEd25519(networkId)) {
        const reDerived = await this.deriveEd25519Account(networkId, accountIndex);
        return reDerived?.privateKey;
      }
    }

    return account?.privateKey;
  }

  async getEd25519PublicKey(
    networkId: string,
    accountIndex: number = 0
  ): Promise<Uint8Array | undefined> {
    const accountKey = this.getAccountKey(networkId, accountIndex);
    let account = this.ed25519Accounts.get(accountKey);

    if ((!account || account.publicKey.length === 0) && this.mnemonic) {
      if (networkRegistry.getEd25519(networkId)) {
        const reDerived = await this.deriveEd25519Account(networkId, accountIndex);
        return reDerived?.publicKey;
      }
    }

    return account?.publicKey;
  }

  // Serialize wallet for session storage (keeps wallet unlocked across popup opens).
  // CosmJS serialize encrypts the BIP39 mnemonic; the password must be the user
  // password (or another secret that is not stored next to the payload).
  async serialize(password: string): Promise<string> {
    if (!this.wallet || !this.aminoWallet) {
      throw new Error('Wallet not initialized');
    }
    if (!password) {
      throw new Error('Password is required to serialize wallet session');
    }
    const serialized = await this.wallet.serialize(password);
    const aminoSerialized = await this.aminoWallet.serialize(password);

    // Serialize Bitcoin accounts (excluding private keys for safety in session)
    const bitcoinAccountsData: Array<{
      accountKey: string; // composite key: networkId-accountIndex
      address: string;
      network: BitcoinNetwork;
      addressType: 'p2wpkh' | 'p2sh-p2wpkh' | 'p2pkh';
      accountIndex: number;
    }> = [];

    for (const [accountKey, account] of this.bitcoinAccounts) {
      bitcoinAccountsData.push({
        accountKey,
        address: account.address,
        network: account.network,
        addressType: account.addressType,
        accountIndex: account.accountIndex,
      });
    }

    // Serialize EVM accounts (excluding private keys for safety in session)
    const evmAccountsData: Array<{
      accountKey: string; // composite key: networkId-accountIndex
      address: string;
      chainId: number;
      accountIndex: number;
    }> = [];

    for (const [accountKey, account] of this.evmAccounts) {
      evmAccountsData.push({
        accountKey,
        address: account.address,
        chainId: account.chainId,
        accountIndex: account.accountIndex,
      });
    }

    // Serialize SVM accounts (excluding private keys for safety in session)
    const svmAccountsData: Array<{
      accountKey: string; // composite key: networkId-accountIndex
      address: string;
      cluster: string;
      accountIndex: number;
    }> = [];

    for (const [accountKey, account] of this.svmAccounts) {
      svmAccountsData.push({
        accountKey,
        address: account.address,
        cluster: account.cluster,
        accountIndex: account.accountIndex,
      });
    }

    const ed25519AccountsData: Array<{
      accountKey: string;
      address: string;
      networkId: string;
      addrVersion: number;
      accountIndex: number;
    }> = [];

    for (const [accountKey, account] of this.ed25519Accounts) {
      ed25519AccountsData.push({
        accountKey,
        address: account.address,
        networkId: account.networkId,
        addrVersion: account.addrVersion,
        accountIndex: account.accountIndex,
      });
    }

    const data = {
      serialized,
      aminoSerialized,
      accountIndices: this.accounts.map((acc) => acc.accountIndex),
      prefix: this.prefix,
      bitcoinAccounts: bitcoinAccountsData,
      evmAccounts: evmAccountsData,
      svmAccounts: svmAccountsData,
      ed25519Accounts: ed25519AccountsData,
      ethSecpAddresses: Array.from(this.ethSecpAddresses.entries()).map(([key, address]) => ({
        key,
        address,
      })),
      hasMnemonic: !!this.mnemonic,
    };
    return JSON.stringify(data);
  }

  // Restore wallet from serialized data
  async restoreFromSerialized(serializedData: string, password: string): Promise<void> {
    if (!password) {
      throw new Error('Password is required to restore wallet session');
    }
    const data = JSON.parse(serializedData);
    this.wallet = await DirectSecp256k1HdWallet.deserialize(data.serialized, password);
    this.prefix = data.prefix || 'bze';

    // Restore amino wallet if available
    if (data.aminoSerialized) {
      this.aminoWallet = await Secp256k1HdWallet.deserialize(data.aminoSerialized, password);
    } else {
      this.aminoWallet = null;
    }

    await this.loadAccounts(data.accountIndices || [0]);

    // Restore Bitcoin accounts (addresses only, no private keys)
    this.bitcoinAccounts.clear();
    if (data.bitcoinAccounts) {
      for (const btcData of data.bitcoinAccounts) {
        // Create a partial account with address info only (no keys)
        const account: BitcoinKeyringAccount = {
          id: `bitcoin-restored-${btcData.accountKey}`,
          name: `Bitcoin Account ${btcData.accountIndex + 1}`,
          address: btcData.address,
          publicKey: new Uint8Array(), // Empty - will be re-derived if needed
          privateKey: new Uint8Array(), // Empty - will be re-derived if needed
          network: btcData.network,
          addressType: btcData.addressType,
          hdPath: '',
          accountIndex: btcData.accountIndex,
        };
        this.bitcoinAccounts.set(btcData.accountKey, account);
      }
    }

    // Restore EVM accounts (addresses only, no private keys)
    this.evmAccounts.clear();
    if (data.evmAccounts) {
      for (const evmData of data.evmAccounts) {
        // Create a partial account with address info only (no keys)
        const account: EvmKeyringAccount = {
          id: `evm-restored-${evmData.accountKey}`,
          name: `EVM Account ${evmData.accountIndex + 1}`,
          address: evmData.address,
          publicKey: new Uint8Array(), // Empty - will be re-derived if needed
          privateKey: new Uint8Array(), // Empty - will be re-derived if needed
          chainId: evmData.chainId,
          hdPath: '',
          accountIndex: evmData.accountIndex,
        };
        this.evmAccounts.set(evmData.accountKey, account);
      }
    }

    // Restore SVM accounts (addresses only, no private keys)
    this.svmAccounts.clear();
    if (data.svmAccounts) {
      for (const svmData of data.svmAccounts) {
        // Create a partial account with address info only (no keys)
        const account: SvmKeyringAccount = {
          id: `svm-restored-${svmData.accountKey}`,
          name: `Solana Account ${svmData.accountIndex + 1}`,
          address: svmData.address,
          publicKey: new Uint8Array(), // Empty - will be re-derived if needed
          privateKey: new Uint8Array(), // Empty - will be re-derived if needed
          cluster: svmData.cluster,
          hdPath: '',
          accountIndex: svmData.accountIndex,
        };
        this.svmAccounts.set(svmData.accountKey, account);
      }
    }

    this.ed25519Accounts.clear();
    if (data.ed25519Accounts) {
      for (const edData of data.ed25519Accounts) {
        const account: Ed25519KeyringAccount = {
          id: `ed25519-restored-${edData.accountKey}`,
          name: `Ed25519 Account ${edData.accountIndex + 1}`,
          address: edData.address,
          publicKey: new Uint8Array(),
          privateKey: new Uint8Array(),
          networkId: edData.networkId,
          addrVersion: edData.addrVersion,
          hdPath: '',
          accountIndex: edData.accountIndex,
        };
        this.ed25519Accounts.set(edData.accountKey, account);
      }
    }

    this.ethSecpAddresses.clear();
    if (data.ethSecpAddresses) {
      for (const entry of data.ethSecpAddresses as Array<{ key: string; address: string }>) {
        this.ethSecpAddresses.set(entry.key, entry.address);
      }
    }
  }

  // Set mnemonic (called during unlock to enable Bitcoin derivation)
  setMnemonic(mnemonic: string): void {
    this.mnemonic = mnemonic;
  }

  // Check if mnemonic is available (needed for Bitcoin)
  hasMnemonic(): boolean {
    return !!this.mnemonic;
  }

  /**
   * Explicit signing/derivation readiness.
   * - empty: no cosmos wallet loaded
   * - session: cosmos wallet restored from session (addresses OK; mnemonic not in memory)
   * - full: mnemonic present — can derive BTC/EVM/SVM and re-sign with passwordless paths
   */
  getCapability(): KeyringCapability {
    if (!this.wallet) return 'empty';
    if (this.mnemonic) return 'full';
    return 'session';
  }

  clear(): void {
    this.wallet = null;
    this.aminoWallet = null;
    this.accounts = [];
    this.bitcoinAccounts.clear();
    this.evmAccounts.clear();
    this.svmAccounts.clear();
    this.ed25519Accounts.clear();
    this.ethSecpAddresses.clear();
    this.mnemonic = '';
  }
}
