import { create } from 'zustand';
import browser from 'webextension-polyfill';
import {
  Keyring,
  KeyringAccount,
  BitcoinKeyringAccount,
  EvmKeyringAccount,
  SvmKeyringAccount,
  Ed25519KeyringAccount,
} from '@/lib/crypto/keyring';
import { EncryptedStorage } from '@/lib/storage/encrypted-storage';
import { MnemonicManager } from '@/lib/crypto/mnemonic';
import { cosmosClient } from '@/lib/cosmos/client';
import { SUPPORTED_CHAINS } from '@/lib/cosmos/chains';
import { coin } from '@cosmjs/stargate';
import { networkRegistry } from '@/lib/networks';
import { MessageType } from '@/types/messages';
import { randomExportPassword } from '@/lib/crypto/export-password';
import { DirectSecp256k1HdWallet, makeCosmoshubPath } from '@cosmjs/proto-signing';
import {
  UtxoAddressStyle,
  resolveUtxoAddressStyle,
} from '@/lib/crypto/bitcoin';
import {
  isEthSecpCosmosNetwork,
  isEthSecpCosmosPrefix,
  sendEthSecpTokens,
  signAndBroadcastEthSecp,
} from '@/lib/cosmos/ethsecp256k1';
import {
  DEMO_MNEMONIC,
  applyDemoMessages,
  demoAddressForPrefix,
  demoChainAddress,
  demoTxHash,
  isDemoSession,
  setDemoSession,
  spendDemo,
} from '@/lib/demo/session';
import { useChainStore } from '@/store/chainStore';
import {
  lifecycleFlagsFromPhase,
  unlockedCapability,
  type WalletPhase,
} from '@/types/session';

/**
 * Apply a wallet lifecycle phase atomically: phase + legacy booleans + demo mirror.
 * Keyring is cleared unless phase is unlocked.
 */
function withPhase(
  phase: WalletPhase,
  keyring: Keyring | null = null,
  extra: Record<string, unknown> = {}
) {
  setDemoSession(phase.status === 'demo');
  const flags = lifecycleFlagsFromPhase(phase);
  return {
    phase,
    ...flags,
    keyring: phase.status === 'unlocked' ? keyring : null,
    ...extra,
  };
}

/** In-memory only: never written to session/local storage. */
let unlockedSessionPassword: string | null = null;

function rememberSessionPassword(password: string): void {
  unlockedSessionPassword = password;
}

function forgetSessionPassword(): void {
  unlockedSessionPassword = null;
}

async function persistUnlockedSession(keyring: Keyring, password: string): Promise<string> {
  rememberSessionPassword(password);
  const serializedWallet = await keyring.serialize(password);
  const encryptedWallet = await EncryptedStorage.encryptSessionSecret(serializedWallet, password);
  const sessionId = crypto.randomUUID();
  await EncryptedStorage.setSession(sessionId, encryptedWallet);
  await EncryptedStorage.setLastActivity();
  return encryptedWallet;
}

/**
 * Sync keyring state with background service worker
 * This ensures dApps can use the wallet when popup has unlocked
 * Note: Only works in extension builds, skipped in web builds
 *
 * The user password stays in popup memory. The live keyring is exported with a
 * one-time password so the background can keep signing after this first sync.
 */
async function syncKeyringWithBackground(keyring: Keyring): Promise<void> {
  // Skip in web builds - no background service worker
  if (__IS_WEB_BUILD__) {
    return;
  }

  try {
    const exportPassword = randomExportPassword();
    const serializedKeyring = await keyring.serialize(exportPassword);
    const response = await browser.runtime.sendMessage({
      type: MessageType.SYNC_KEYRING,
      payload: { serializedKeyring, exportPassword },
    });
    if (response?.success) {
      console.log('Background service worker synced');
    } else {
      console.warn('Background sync failed:', response?.error);
    }
  } catch (error) {
    console.warn('Failed to sync with background:', error);
    // Non-fatal - popup can still work, but dApps won't work until background is synced
  }
}

/**
 * Restore popup keyring from the background service worker's in-memory session.
 * Used when session storage holds a password-encrypted payload and the popup
 * no longer has the user password in memory (e.g. popup reopen).
 *
 * The CosmJS export and its one-time password arrive in two trusted messages
 * so a single response cannot recover the mnemonic.
 */
async function restoreKeyringFromBackground(): Promise<Keyring | null> {
  // Skip in web builds - no background service worker
  if (__IS_WEB_BUILD__) {
    return null;
  }

  try {
    const exportResponse = await browser.runtime.sendMessage({
      type: MessageType.GET_BACKGROUND_KEYRING,
    });
    const serializedKeyring = exportResponse?.data?.serializedKeyring;
    const handoffId = exportResponse?.data?.handoffId;
    if (
      !exportResponse?.success ||
      typeof serializedKeyring !== 'string' ||
      typeof handoffId !== 'string'
    ) {
      return null;
    }

    const secretResponse = await browser.runtime.sendMessage({
      type: MessageType.GET_BACKGROUND_KEYRING_SECRET,
      payload: { handoffId },
    });
    const exportPassword = secretResponse?.data?.exportPassword;
    if (!secretResponse?.success || typeof exportPassword !== 'string') {
      return null;
    }

    const keyring = new Keyring();
    await keyring.restoreFromSerialized(serializedKeyring, exportPassword);
    return keyring;
  } catch (error) {
    console.warn('Failed to restore keyring from background:', error);
    return null;
  }
}

/**
 * Notify background to lock
 * Note: Only works in extension builds, skipped in web builds
 */
async function lockBackground(): Promise<void> {
  // Skip in web builds - no background service worker
  if (__IS_WEB_BUILD__) {
    return;
  }

  try {
    await browser.runtime.sendMessage({
      type: MessageType.LOCK_WALLET,
    });
  } catch (error) {
    console.warn('Failed to notify background of lock:', error);
  }
}

/**
 * Pre-derive all addresses (Cosmos, Bitcoin, EVM, SVM) for all accounts
 * Called on wallet create/import/unlock to ensure all addresses are ready
 * Also handles new networks added after wallet was created
 */
async function preDeriveAllAccounts(keyring: Keyring): Promise<void> {
  const accounts = keyring.getAccounts();
  const bitcoinNetworks = networkRegistry.getEnabledByType('bitcoin');
  const evmNetworks = networkRegistry.getEnabledByType('evm');
  const svmNetworks = networkRegistry.getEnabledByType('svm');
  const ed25519Networks = networkRegistry.getEnabledByType('ed25519');
  const ethSecpCosmosNetworks = networkRegistry
    .getEnabledByType('cosmos')
    .filter((network) => isEthSecpCosmosNetwork(network));

  for (const account of accounts) {
    const accountIndex = account.accountIndex;

    // Derive all Bitcoin/UTXO addresses
    for (const network of bitcoinNetworks) {
      // Skip if already derived
      if (keyring.getBitcoinAddress(network.id, accountIndex)) continue;

      try {
        await keyring.deriveBitcoinAccount(
          network.id,
          network.network,
          accountIndex,
          network.addressType
        );
      } catch (error) {
        console.warn(`Could not derive ${network.id} address for account ${accountIndex}:`, error);
      }
    }

    // Derive all EVM addresses
    for (const network of evmNetworks) {
      // Skip if already derived
      if (keyring.getEvmAddress(network.id, accountIndex)) continue;

      try {
        await keyring.deriveEvmAccount(network.id, network.chainId, accountIndex);
      } catch (error) {
        console.warn(`Could not derive ${network.id} address for account ${accountIndex}:`, error);
      }
    }

    // Derive ethsecp Cosmos addresses (Injective / Evmos) from coin-type-60 keys
    for (const network of ethSecpCosmosNetworks) {
      if (keyring.getEthSecpAddress(network.bech32Prefix, accountIndex)) continue;
      try {
        await keyring.deriveEthSecpAddress(network.bech32Prefix, accountIndex);
      } catch (error) {
        console.warn(
          `Could not derive ethsecp ${network.id} address for account ${accountIndex}:`,
          error
        );
      }
    }

    // Derive all SVM (Solana) addresses
    for (const network of svmNetworks) {
      // Skip if already derived
      if (keyring.getSvmAddress(network.id, accountIndex)) continue;

      try {
        await keyring.deriveSvmAccount(network.id, network.cluster, accountIndex);
      } catch (error) {
        console.warn(`Could not derive ${network.id} address for account ${accountIndex}:`, error);
      }
    }

    // Derive all Ed25519 (Vyrion) addresses
    for (const network of ed25519Networks) {
      if (keyring.getEd25519Address(network.id, accountIndex)) continue;

      try {
        await keyring.deriveEd25519Account(network.id, accountIndex);
      } catch (error) {
        console.warn(`Could not derive ${network.id} address for account ${accountIndex}:`, error);
      }
    }
  }
}

function makeDemoAccount(index: number, name: string, id: string): KeyringAccount {
  return {
    id,
    name,
    address: demoAddressForPrefix('bze', index),
    pubKey: new Uint8Array(33),
    algo: 'secp256k1',
    hdPath: `m/44'/118'/0'/0/${index}`,
    accountIndex: index,
  };
}

function pushDemoAccount(name: string, idPrefix: string): KeyringAccount {
  const { accounts } = useWalletStore.getState();
  const account = makeDemoAccount(accounts.length, name, `${idPrefix}-${accounts.length}`);
  useWalletStore.setState({
    accounts: [...accounts, account],
    selectedAccount: account,
  });
  return account;
}

interface WalletState {
  // State
  /** Authoritative wallet lifecycle. Legacy booleans below are derived via withPhase(). */
  phase: WalletPhase;
  /** @deprecated Prefer phase.status === 'demo' */
  isDemo: boolean;
  /** @deprecated Prefer phase.status locked|unlocked|demo */
  isInitialized: boolean;
  /** @deprecated Prefer phase.status === 'locked' | 'booting' */
  isLocked: boolean;
  accounts: KeyringAccount[];
  selectedAccount: KeyringAccount | null;
  selectedChainId: string;
  autoLockMinutes: number;
  keyring: Keyring | null;
  utxoAddressStyle: Record<string, UtxoAddressStyle>;

  // Actions
  initialize: () => Promise<void>;
  createWallet: (password: string, accountName?: string) => Promise<string>;
  importWallet: (mnemonic: string, password: string, accountName?: string) => Promise<void>;
  unlock: (password: string) => Promise<void>;
  lock: () => Promise<void>;
  resetWallet: () => Promise<void>;
  startDemo: () => void;
  exitDemo: () => void;
  selectAccount: (accountId: string) => void;
  selectChain: (chainId: string) => void;
  setAutoLockMinutes: (minutes: number) => Promise<void>;
  updateActivity: () => void;
  renameAccount: (address: string, newName: string) => Promise<void>;
  addAccount: (name: string) => Promise<KeyringAccount>;
  createAccountWithNewMnemonic: (
    name: string,
    password: string
  ) => Promise<{ account: KeyringAccount; mnemonic: string }>;
  importAccountFromMnemonic: (
    mnemonic: string,
    name: string,
    password: string
  ) => Promise<KeyringAccount>;
  // Derive a new account from a specific source wallet (main or imported)
  deriveAccountFromSource: (
    sourceCosmosAddress: string | null, // null = main wallet
    name: string,
    password: string
  ) => Promise<KeyringAccount>;
  // Get wallets that can be used as derivation source (main + imported with their own mnemonic)
  getSourceWallets: () => Array<{ address: string; name: string; isMain: boolean }>;

  // DApp connections live in background SessionManager (chrome.storage), not the popup store.

  // Transaction signing
  signAmino: (signerAddress: string, signDoc: any) => Promise<any>;
  signDirect: (signerAddress: string, signDoc: any) => Promise<any>;
  signArbitrary: (signerAddress: string, data: string | Uint8Array) => Promise<any>;

  // Send tokens
  sendTokens: (
    chainId: string,
    fromAddress: string,
    toAddress: string,
    amount: string,
    denom: string,
    memo?: string
  ) => Promise<string>; // Returns tx hash

  // Sign and broadcast arbitrary Cosmos messages
  signAndBroadcast: (
    chainId: string,
    messages: Array<{ typeUrl: string; value: any }>,
    fee?: { amount: Array<{ denom: string; amount: string }>; gas: string },
    memo?: string
  ) => Promise<string>; // Returns tx hash

  // Sign and broadcast with password (for cross-chain operations when mnemonic not in memory)
  signAndBroadcastWithPassword: (
    chainId: string,
    messages: Array<{ typeUrl: string; value: any }>,
    password: string,
    fee?: { amount: Array<{ denom: string; amount: string }>; gas: string },
    memo?: string
  ) => Promise<string>; // Returns tx hash

  // Check if mnemonic is available in memory (for cross-chain signing)
  hasMnemonicInMemory: () => boolean;

  // Get address for a specific chain (converts bech32 prefix)
  getAddressForChain: (chainPrefix: string) => string | null;
  /** Derive/cache ethsecp bech32 address (Injective inj1…) for the selected account. */
  ensureEthSecpAddress: (chainPrefix: string, accountIndex?: number) => Promise<string | null>;

  // Session management
  updateSession: () => Promise<void>;
  getUtxoAddressStyle: (networkId: string) => UtxoAddressStyle;
  setUtxoAddressStyle: (networkId: string, style: UtxoAddressStyle) => Promise<void>;

  // Bitcoin-specific methods
  // cosmosAddress is used to identify imported accounts (which have their own mnemonics)
  getBitcoinAddress: (
    networkId: string,
    accountIndex?: number,
    cosmosAddress?: string
  ) => Promise<string | null>;
  deriveBitcoinAccount: (
    networkId: string,
    accountIndex?: number
  ) => Promise<BitcoinKeyringAccount | null>;

  // EVM-specific methods
  // cosmosAddress is used to identify imported accounts (which have their own mnemonics)
  getEvmAddress: (
    networkId: string,
    accountIndex?: number,
    cosmosAddress?: string
  ) => Promise<string | null>;
  deriveEvmAccount: (networkId: string, accountIndex?: number) => Promise<EvmKeyringAccount | null>;

  // SVM (Solana)-specific methods
  // cosmosAddress is used to identify imported accounts (which have their own mnemonics)
  getSvmAddress: (
    networkId: string,
    accountIndex?: number,
    cosmosAddress?: string
  ) => Promise<string | null>;
  deriveSvmAccount: (networkId: string, accountIndex?: number) => Promise<SvmKeyringAccount | null>;

  // Ed25519 (Vyrion)-specific methods
  getEd25519Address: (
    networkId: string,
    accountIndex?: number,
    cosmosAddress?: string
  ) => Promise<string | null>;
  deriveEd25519Account: (
    networkId: string,
    accountIndex?: number
  ) => Promise<Ed25519KeyringAccount | null>;
}

export const useWalletStore = create<WalletState>((set, get) => ({
  phase: { status: 'booting' },
  isDemo: false,
  isInitialized: false,
  isLocked: true,
  accounts: [],
  selectedAccount: null,
  selectedChainId: 'beezee-1',
  autoLockMinutes: 15,
  keyring: null,
  utxoAddressStyle: {},

  initialize: async () => {
    if (get().phase.status === 'demo' || get().isDemo || isDemoSession()) return;

    const hasWallet = await EncryptedStorage.hasWallet();
    const sessionState = await EncryptedStorage.getSessionState();
    const preferences = await EncryptedStorage.getPreferences();

    console.log('=== Wallet Initialize ===');
    console.log('hasWallet:', hasWallet);
    console.log('sessionState:', sessionState);

    if (sessionState === 'expired') {
      console.log('Auto-locking due to inactivity');
      await EncryptedStorage.clearSession();
      set(
        withPhase(hasWallet ? { status: 'locked' } : { status: 'none' }, null, {
          autoLockMinutes: preferences.autoLockMinutes ?? 15,
          utxoAddressStyle: preferences.utxoAddressStyle ?? {},
        })
      );
      return;
    }

    // If we have an active session, restore only when the payload can be decrypted
    // with the in-memory user password, or from the background's in-memory keyring.
    if (sessionState === 'active') {
      const serializedWallet = await EncryptedStorage.getSerializedWallet();
      try {
        let keyring: Keyring | null = null;
        let sessionPassword = unlockedSessionPassword;

        if (await EncryptedStorage.wipeLegacyPasswordlessSession()) {
          // Legacy empty-password blob discarded; fall through to background restore or lock.
        } else if (serializedWallet && sessionPassword) {
          const plaintext = await EncryptedStorage.decryptSessionSecret(
            serializedWallet,
            sessionPassword
          );
          keyring = new Keyring();
          await keyring.restoreFromSerialized(plaintext, sessionPassword);
        }

        if (!keyring) {
          keyring = await restoreKeyringFromBackground();
          sessionPassword = unlockedSessionPassword;
        }

        if (keyring) {
          const walletData = await EncryptedStorage.loadWalletMetadata();
          const keyringAccounts = keyring.getAccounts();

          if (walletData) {
            walletData.accounts.forEach((storedAcc, i) => {
              if (keyringAccounts[i]) {
                keyringAccounts[i].name = storedAcc.name;
              }
            });
          }

          const importedAccounts = await EncryptedStorage.getImportedAccounts();
          const allAccounts = [...keyringAccounts, ...importedAccounts];

          const seenAddresses = new Set<string>();
          const uniqueAccounts = allAccounts.filter((acc) => {
            if (seenAddresses.has(acc.address)) {
              console.log('Removing duplicate account:', acc.name, acc.address);
              return false;
            }
            seenAddresses.add(acc.address);
            return true;
          });

          let selectedAccount = uniqueAccounts[0] || null;
          if (preferences.selectedAccountId) {
            const savedAccount = uniqueAccounts.find(
              (acc) => acc.id === preferences.selectedAccountId
            );
            if (savedAccount) {
              selectedAccount = savedAccount;
            }
          }

          console.log('Restored wallet from session, accounts:', uniqueAccounts.length);

          if (sessionPassword) {
            syncKeyringWithBackground(keyring);
          }

          const capability = unlockedCapability(keyring.getCapability());
          set(
            withPhase({ status: 'unlocked', capability }, keyring, {
              accounts: uniqueAccounts,
              selectedAccount,
              selectedChainId: preferences.selectedChainId || 'beezee-1',
              autoLockMinutes: preferences.autoLockMinutes ?? 15,
              utxoAddressStyle: preferences.utxoAddressStyle ?? {},
            })
          );
          return;
        }

        if (serializedWallet) {
          // Password-encrypted (or unknown) payload with no password in memory:
          // do not attempt empty-password restore. Keep the encrypted blob; user unlocks.
        }
      } catch (error) {
        console.error('Failed to restore wallet from session:', error);
        // Fall through to locked state
      }
    }

    // No valid session or failed to restore
    set(
      withPhase(hasWallet ? { status: 'locked' } : { status: 'none' }, null, {
        autoLockMinutes: preferences.autoLockMinutes ?? 15,
        utxoAddressStyle: preferences.utxoAddressStyle ?? {},
      })
    );
  },

  createWallet: async (password: string, accountName: string = 'Account 1') => {
    if (get().phase.status === 'demo' || get().isDemo) get().exitDemo();
    const mnemonic = await MnemonicManager.generateMnemonicAsync();
    const keyring = new Keyring();

    // Create wallet with account index 0
    await keyring.createFromMnemonic(mnemonic, 'bze', [0]);
    const accounts = keyring.getAccounts();

    if (accounts.length > 0) {
      accounts[0].name = accountName;
    }

    // Pre-derive all addresses for all accounts
    await preDeriveAllAccounts(keyring);

    await EncryptedStorage.saveWallet(mnemonic, password, accounts);

    await persistUnlockedSession(keyring, password);
    syncKeyringWithBackground(keyring);

    set(
      withPhase(
        { status: 'unlocked', capability: unlockedCapability(keyring.getCapability()) },
        keyring,
        {
          accounts,
          selectedAccount: accounts[0] || null,
        }
      )
    );

    return mnemonic;
  },

  importWallet: async (mnemonic: string, password: string, accountName: string = 'Account 1') => {
    if (get().phase.status === 'demo' || get().isDemo) get().exitDemo();
    if (!MnemonicManager.validateMnemonic(mnemonic)) {
      throw new Error('Invalid mnemonic phrase');
    }

    const keyring = new Keyring();
    // Create wallet with account index 0
    await keyring.createFromMnemonic(mnemonic, 'bze', [0]);
    const accounts = keyring.getAccounts();

    if (accounts.length > 0) {
      accounts[0].name = accountName;
    }

    // Pre-derive all addresses for all accounts
    await preDeriveAllAccounts(keyring);

    await EncryptedStorage.saveWallet(mnemonic, password, accounts);

    await persistUnlockedSession(keyring, password);
    syncKeyringWithBackground(keyring);

    set(
      withPhase(
        { status: 'unlocked', capability: unlockedCapability(keyring.getCapability()) },
        keyring,
        {
          accounts,
          selectedAccount: accounts[0] || null,
        }
      )
    );
  },

  unlock: async (password: string) => {
    const wallet = await EncryptedStorage.loadWallet(password);

    if (!wallet) {
      throw new Error('Failed to load wallet');
    }

    const keyring = new Keyring();
    // Restore keyring with all account indices from stored accounts
    const accountIndices = wallet.accounts.map((acc) => acc.accountIndex ?? 0);
    await keyring.createFromMnemonic(wallet.mnemonic, 'bze', accountIndices);

    // Set mnemonic for Bitcoin derivation
    keyring.setMnemonic(wallet.mnemonic);

    // Pre-derive all addresses for all accounts (handles new networks added after wallet creation)
    await preDeriveAllAccounts(keyring);

    // Restore account names from storage
    const keyringAccounts = keyring.getAccounts();
    wallet.accounts.forEach((storedAcc, i) => {
      if (keyringAccounts[i]) {
        keyringAccounts[i].name = storedAcc.name;
      }
    });

    // Load imported accounts
    const importedAccounts = await EncryptedStorage.getImportedAccounts();
    const allAccounts = [...keyringAccounts, ...importedAccounts];

    // Deduplicate accounts by address (keep first occurrence, which is main wallet)
    const seenAddresses = new Set<string>();
    const uniqueAccounts = allAccounts.filter((acc) => {
      if (seenAddresses.has(acc.address)) {
        console.log('Removing duplicate account:', acc.name, acc.address);
        return false;
      }
      seenAddresses.add(acc.address);
      return true;
    });

    // Restore preferences (selected account & chain)
    const preferences = await EncryptedStorage.getPreferences();
    let selectedAccount = uniqueAccounts[0] || null;
    if (preferences.selectedAccountId) {
      const savedAccount = uniqueAccounts.find((acc) => acc.id === preferences.selectedAccountId);
      if (savedAccount) {
        selectedAccount = savedAccount;
      }
    }

    const selectedChainId = preferences.selectedChainId || 'beezee-1';

    await persistUnlockedSession(keyring, password);
    syncKeyringWithBackground(keyring);

    set(
      withPhase(
        { status: 'unlocked', capability: unlockedCapability(keyring.getCapability()) },
        keyring,
        {
          accounts: uniqueAccounts,
          selectedAccount,
          selectedChainId,
          autoLockMinutes: preferences.autoLockMinutes ?? 15,
          utxoAddressStyle: preferences.utxoAddressStyle ?? {},
        }
      )
    );
  },

  lock: async () => {
    if (get().phase.status === 'demo' || get().isDemo) {
      get().exitDemo();
      return;
    }

    forgetSessionPassword();
    await EncryptedStorage.clearSession();
    const { keyring } = get();

    if (keyring) {
      keyring.clear();
    }

    // Notify background to also lock
    lockBackground();

    set(
      withPhase({ status: 'locked' }, null, {
            })
    );
  },

  resetWallet: async () => {
    forgetSessionPassword();
    const { keyring } = get();

    if (keyring) {
      keyring.clear();
    }

    await EncryptedStorage.deleteWallet();
    await lockBackground();

    set(
      withPhase({ status: 'none' }, null, {
        accounts: [],
        selectedAccount: null,
            })
    );
  },

  startDemo: () => {
    const account = makeDemoAccount(0, 'Demo Account', 'demo-0');
    set(
      withPhase({ status: 'demo' }, null, {
        accounts: [account],
        selectedAccount: account,
        selectedChainId: 'beezee-1',
            })
    );
  },

  exitDemo: () => {
    useChainStore.getState().clearBalances();
    set(
      withPhase({ status: 'none' }, null, {
        accounts: [],
        selectedAccount: null,
            })
    );
  },

  selectAccount: (accountId: string) => {
    const { accounts } = get();
    // Find by ID only - no fallback to address
    const account = accounts.find((acc) => acc.id === accountId);

    if (account) {
      console.log('Selecting account:', account.id, account.name);
      set({ selectedAccount: account });
      // Persist selection
      EncryptedStorage.savePreferences({ selectedAccountId: account.id });
    } else {
      console.warn('Account not found:', accountId);
    }
  },

  selectChain: (chainId: string) => {
    set({ selectedChainId: chainId });
    // Persist selection
    EncryptedStorage.savePreferences({ selectedChainId: chainId });
    // Update activity
    EncryptedStorage.setLastActivity();
  },

  setAutoLockMinutes: async (minutes: number) => {
    set({ autoLockMinutes: minutes });
    if (get().isDemo) return;
    await EncryptedStorage.savePreferences({ autoLockMinutes: minutes });
  },

  updateActivity: () => {
    if (get().isDemo) return;
    // Update last activity timestamp (call this on user interactions)
    EncryptedStorage.setLastActivity();
  },

  renameAccount: async (address: string, newName: string) => {
    const { accounts, selectedAccount } = get();
    const updatedAccounts = accounts.map((acc) =>
      acc.address === address ? { ...acc, name: newName } : acc
    );

    // Update selected account if it's the one being renamed
    const updatedSelected =
      selectedAccount?.address === address
        ? { ...selectedAccount, name: newName }
        : selectedAccount;

    if (get().isDemo) {
      set({
        accounts: updatedAccounts,
        selectedAccount: updatedSelected,
      });
      return;
    }

    // Persist to storage
    await EncryptedStorage.updateAccounts(updatedAccounts);

    set({
      accounts: updatedAccounts,
      selectedAccount: updatedSelected,
    });
  },

  addAccount: async (name: string) => {
    if (get().isDemo) {
      return pushDemoAccount(name, 'demo');
    }

    const { keyring, accounts, updateSession } = get();

    if (!keyring) {
      throw new Error('Wallet is locked');
    }

    // Add account using the keyring (which holds the mnemonic in memory)
    const newAccount = await keyring.addAccount(name);

    // Pre-derive all addresses for all accounts (including the new one)
    await preDeriveAllAccounts(keyring);

    // Update accounts list
    const updatedAccounts = [...accounts, newAccount];

    // Persist to storage
    await EncryptedStorage.updateAccounts(updatedAccounts);

    // Update session with newly derived addresses
    await updateSession();

    set({
      accounts: updatedAccounts,
      selectedAccount: newAccount, // Select the newly created account
    });

    return newAccount;
  },

  createAccountWithNewMnemonic: async (name: string, password: string) => {
    if (get().isDemo) {
      const account = pushDemoAccount(name, 'imported');
      return { account, mnemonic: DEMO_MNEMONIC };
    }

    const { accounts } = get();

    // Verify the password is correct for the main wallet
    const isValidPassword = await EncryptedStorage.verifyPassword(password);
    if (!isValidPassword) {
      throw new Error('Incorrect password');
    }

    // Generate a new mnemonic
    const mnemonic = await MnemonicManager.generateMnemonicAsync();

    // Create a temporary keyring to derive the account
    const tempKeyring = new Keyring();
    await tempKeyring.createFromMnemonic(mnemonic, 'bze', [0]);
    const derivedAccounts = tempKeyring.getAccounts();

    if (derivedAccounts.length === 0) {
      throw new Error('Failed to derive account from generated mnemonic');
    }

    const newAccount = derivedAccounts[0];
    newAccount.name = name;
    newAccount.id = `imported-${Date.now()}`; // Use imported- prefix so it shows in Settings

    // Check if account already exists (very unlikely with new mnemonic)
    if (accounts.some((acc) => acc.address === newAccount.address)) {
      throw new Error('Account collision - please try again');
    }

    // Pre-derive Bitcoin, EVM, and SVM addresses for this account
    const derivedAddresses: {
      bitcoin: Record<string, string>;
      evm: Record<string, string>;
      svm: Record<string, string>;
    } = {
      bitcoin: {},
      evm: {},
      svm: {},
    };

    // Derive Bitcoin addresses for ALL Bitcoin networks (so addresses are available when networks are enabled later)
    const bitcoinNetworks = networkRegistry.getByType('bitcoin');
    for (const network of bitcoinNetworks) {
      try {
        const btcAccount = await tempKeyring.deriveBitcoinAccount(
          network.id,
          network.network,
          0,
          network.addressType
        );
        if (btcAccount?.address) {
          derivedAddresses.bitcoin[network.id] = btcAccount.address;
        }
      } catch (error) {
        console.warn(`Could not derive ${network.id} address:`, error);
      }
    }

    // Derive EVM addresses for ALL EVM networks
    const evmNetworks = networkRegistry.getByType('evm');
    for (const network of evmNetworks) {
      try {
        const evmAccount = await tempKeyring.deriveEvmAccount(network.id, network.chainId, 0);
        if (evmAccount?.address) {
          derivedAddresses.evm[network.id] = evmAccount.address;
        }
      } catch (error) {
        console.warn(`Could not derive ${network.id} address:`, error);
      }
    }

    // Derive SVM addresses for ALL SVM networks
    const svmNetworks = networkRegistry.getByType('svm');
    for (const network of svmNetworks) {
      try {
        const svmAccount = await tempKeyring.deriveSvmAccount(network.id, network.cluster, 0);
        if (svmAccount?.address) {
          derivedAddresses.svm[network.id] = svmAccount.address;
        }
      } catch (error) {
        console.warn(`Could not derive ${network.id} address:`, error);
      }
    }

    // Save to storage with its own encrypted mnemonic and pre-derived addresses
    await EncryptedStorage.addImportedAccount(mnemonic, password, newAccount, derivedAddresses);

    // Add to accounts list
    const updatedAccounts = [...accounts, newAccount];
    await EncryptedStorage.updateAccounts(updatedAccounts);

    set({
      accounts: updatedAccounts,
      selectedAccount: newAccount,
    });

    return { account: newAccount, mnemonic };
  },

  // Get wallets that can be used as derivation source
  getSourceWallets: () => {
    const { accounts } = get();
    const sources: Array<{ address: string; name: string; isMain: boolean }> = [];

    // Find the main wallet account (first account without 'imported-' prefix)
    const mainAccount = accounts.find((acc) => !acc.id.startsWith('imported-'));
    if (mainAccount) {
      sources.push({
        address: mainAccount.address,
        name: 'Main Wallet',
        isMain: true,
      });
    }

    // Find all imported accounts (they have their own mnemonics)
    const importedAccounts = accounts.filter((acc) => acc.id.startsWith('imported-'));
    for (const acc of importedAccounts) {
      sources.push({
        address: acc.address,
        name: acc.name,
        isMain: false,
      });
    }

    return sources;
  },

  // Derive a new account from a specific source wallet
  deriveAccountFromSource: async (
    sourceCosmosAddress: string | null,
    name: string,
    password: string
  ) => {
    if (get().isDemo) {
      return pushDemoAccount(name, 'demo');
    }

    const { keyring, accounts, updateSession } = get();

    // Helper function to derive from main wallet
    const deriveFromMainWallet = async () => {
      // Try to use keyring if it has mnemonic
      if (keyring && keyring.getMnemonic()) {
        const newAccount = await keyring.addAccount(name);
        await preDeriveAllAccounts(keyring);
        const updatedAccounts = [...accounts, newAccount];
        await EncryptedStorage.updateAccounts(updatedAccounts);
        await updateSession();
        set({
          accounts: updatedAccounts,
          selectedAccount: newAccount,
        });
        return newAccount;
      }

      // Keyring doesn't have mnemonic - load from storage with password
      const walletData = await EncryptedStorage.loadWallet(password);
      if (!walletData) {
        throw new Error('Incorrect password or wallet not found');
      }

      // Create a temporary keyring with the loaded mnemonic
      const existingIndices = accounts
        .filter((acc) => !acc.id.startsWith('imported-'))
        .map((acc) => acc.accountIndex);
      const nextIndex = existingIndices.length > 0 ? Math.max(...existingIndices) + 1 : 1;

      const tempKeyring = new Keyring();
      await tempKeyring.createFromMnemonic(walletData.mnemonic, 'bze', [nextIndex]);
      const derivedAccounts = tempKeyring.getAccounts();

      if (derivedAccounts.length === 0) {
        throw new Error('Failed to derive new account');
      }

      const newAccount = derivedAccounts[0];
      newAccount.name = name;
      newAccount.id = `account-${nextIndex}`;
      newAccount.accountIndex = nextIndex;

      // Pre-derive Bitcoin, EVM, and SVM addresses
      const derivedAddresses: {
        bitcoin: Record<string, string>;
        evm: Record<string, string>;
        svm: Record<string, string>;
      } = { bitcoin: {}, evm: {}, svm: {} };

      const bitcoinNetworks = networkRegistry.getByType('bitcoin');
      for (const network of bitcoinNetworks) {
        try {
          const btcAccount = await tempKeyring.deriveBitcoinAccount(
            network.id,
            network.network,
            nextIndex,
            network.addressType
          );
          if (btcAccount?.address) {
            derivedAddresses.bitcoin[network.id] = btcAccount.address;
          }
        } catch (error) {
          console.warn(`Could not derive ${network.id} address:`, error);
        }
      }

      const evmNetworks = networkRegistry.getByType('evm');
      for (const network of evmNetworks) {
        try {
          const evmAccount = await tempKeyring.deriveEvmAccount(
            network.id,
            network.chainId,
            nextIndex
          );
          if (evmAccount?.address) {
            derivedAddresses.evm[network.id] = evmAccount.address;
          }
        } catch (error) {
          console.warn(`Could not derive ${network.id} address:`, error);
        }
      }

      const svmNetworks = networkRegistry.getByType('svm');
      for (const network of svmNetworks) {
        try {
          const svmAccount = await tempKeyring.deriveSvmAccount(
            network.id,
            network.cluster,
            nextIndex
          );
          if (svmAccount?.address) {
            derivedAddresses.svm[network.id] = svmAccount.address;
          }
        } catch (error) {
          console.warn(`Could not derive ${network.id} address:`, error);
        }
      }

      const updatedAccounts = [...accounts, newAccount];
      await EncryptedStorage.updateAccounts(updatedAccounts);

      set({
        accounts: updatedAccounts,
        selectedAccount: newAccount,
      });

      return newAccount;
    };

    // If source is null, derive from main wallet
    if (sourceCosmosAddress === null) {
      return await deriveFromMainWallet();
    }

    // Check if source is the main wallet by checking if it's a non-imported account
    const sourceAccount = accounts.find((acc) => acc.address === sourceCosmosAddress);
    if (!sourceAccount) {
      throw new Error('Source wallet not found');
    }

    if (!sourceAccount.id.startsWith('imported-')) {
      // Source is main wallet
      return await deriveFromMainWallet();
    }

    // Source is an imported account - need to get its mnemonic and derive next index
    const sourceMnemonic = await EncryptedStorage.getImportedAccountMnemonic(
      sourceCosmosAddress,
      password
    );

    if (!sourceMnemonic) {
      throw new Error(
        'Incorrect password for this imported wallet. Use the password you set when you imported/created this wallet.'
      );
    }

    // Count existing accounts derived from this source
    // For now, we'll track by finding accounts that share the same parent
    // Since we store imported accounts separately, we need to count how many
    // accounts have been derived from this specific mnemonic
    // We'll use a simple approach: get all indices used by this source's mnemonic
    const existingFromSource =
      await EncryptedStorage.getImportedAccountsFromSource(sourceCosmosAddress);
    const nextIndex = existingFromSource.length > 0 ? existingFromSource.length : 1; // Start from index 1 if source exists at 0

    // Create a temporary keyring with the source mnemonic
    const tempKeyring = new Keyring();
    await tempKeyring.createFromMnemonic(sourceMnemonic, 'bze', [nextIndex]);
    const derivedAccounts = tempKeyring.getAccounts();

    if (derivedAccounts.length === 0) {
      throw new Error('Failed to derive new account');
    }

    const newAccount = derivedAccounts[0];
    newAccount.name = name;
    newAccount.id = `imported-${Date.now()}`;
    newAccount.accountIndex = nextIndex;

    // Check if account already exists
    if (accounts.some((acc) => acc.address === newAccount.address)) {
      throw new Error('This account already exists in your wallet');
    }

    // Pre-derive Bitcoin, EVM, and SVM addresses
    const derivedAddresses: {
      bitcoin: Record<string, string>;
      evm: Record<string, string>;
      svm: Record<string, string>;
    } = {
      bitcoin: {},
      evm: {},
      svm: {},
    };

    const bitcoinNetworks = networkRegistry.getByType('bitcoin');
    for (const network of bitcoinNetworks) {
      try {
        const btcAccount = await tempKeyring.deriveBitcoinAccount(
          network.id,
          network.network,
          nextIndex,
          network.addressType
        );
        if (btcAccount?.address) {
          derivedAddresses.bitcoin[network.id] = btcAccount.address;
        }
      } catch (error) {
        console.warn(`Could not derive ${network.id} address:`, error);
      }
    }

    const evmNetworks = networkRegistry.getByType('evm');
    for (const network of evmNetworks) {
      try {
        const evmAccount = await tempKeyring.deriveEvmAccount(
          network.id,
          network.chainId,
          nextIndex
        );
        if (evmAccount?.address) {
          derivedAddresses.evm[network.id] = evmAccount.address;
        }
      } catch (error) {
        console.warn(`Could not derive ${network.id} address:`, error);
      }
    }

    const svmNetworks = networkRegistry.getByType('svm');
    for (const network of svmNetworks) {
      try {
        const svmAccount = await tempKeyring.deriveSvmAccount(
          network.id,
          network.cluster,
          nextIndex
        );
        if (svmAccount?.address) {
          derivedAddresses.svm[network.id] = svmAccount.address;
        }
      } catch (error) {
        console.warn(`Could not derive ${network.id} address:`, error);
      }
    }

    // Save with reference to source
    await EncryptedStorage.addImportedAccountFromSource(
      sourceMnemonic,
      password,
      newAccount,
      derivedAddresses,
      sourceCosmosAddress
    );

    const updatedAccounts = [...accounts, newAccount];
    await EncryptedStorage.updateAccounts(updatedAccounts);

    set({
      accounts: updatedAccounts,
      selectedAccount: newAccount,
    });

    return newAccount;
  },

  importAccountFromMnemonic: async (mnemonic: string, name: string, password: string) => {
    if (get().isDemo) {
      if (!mnemonic.trim()) {
        throw new Error('Enter a recovery phrase to continue the demo');
      }
      return pushDemoAccount(name, 'imported');
    }

    const { accounts } = get();

    // Verify the password is correct for the main wallet
    const isValidPassword = await EncryptedStorage.verifyPassword(password);
    if (!isValidPassword) {
      throw new Error('Incorrect password');
    }

    // Validate mnemonic
    if (!MnemonicManager.validateMnemonic(mnemonic)) {
      throw new Error('Invalid recovery phrase');
    }

    // Create a temporary keyring to derive the account
    const tempKeyring = new Keyring();
    await tempKeyring.createFromMnemonic(mnemonic, 'bze', [0]);
    const derivedAccounts = tempKeyring.getAccounts();

    if (derivedAccounts.length === 0) {
      throw new Error('Failed to derive account from mnemonic');
    }

    const importedAccount = derivedAccounts[0];
    importedAccount.name = name;
    importedAccount.id = `imported-${Date.now()}`; // Unique ID for imported accounts

    // Check if account already exists
    if (accounts.some((acc) => acc.address === importedAccount.address)) {
      throw new Error('This account is already in your wallet');
    }

    // Pre-derive Bitcoin, EVM, and SVM addresses for this imported account
    // These are stored so we can display them without needing the mnemonic
    const derivedAddresses: {
      bitcoin: Record<string, string>;
      evm: Record<string, string>;
      svm: Record<string, string>;
    } = {
      bitcoin: {},
      evm: {},
      svm: {},
    };

    // Derive Bitcoin addresses for ALL Bitcoin networks (so addresses are available when networks are enabled later)
    const bitcoinNetworks = networkRegistry.getByType('bitcoin');
    for (const network of bitcoinNetworks) {
      try {
        const btcAccount = await tempKeyring.deriveBitcoinAccount(
          network.id,
          network.network,
          0, // accountIndex 0 for the imported account
          network.addressType
        );
        if (btcAccount?.address) {
          derivedAddresses.bitcoin[network.id] = btcAccount.address;
        }
      } catch (error) {
        console.warn(`Could not derive ${network.id} address for imported account:`, error);
      }
    }

    // Derive EVM addresses for ALL EVM networks
    const evmNetworks = networkRegistry.getByType('evm');
    for (const network of evmNetworks) {
      try {
        const evmAccount = await tempKeyring.deriveEvmAccount(network.id, network.chainId, 0);
        if (evmAccount?.address) {
          derivedAddresses.evm[network.id] = evmAccount.address;
        }
      } catch (error) {
        console.warn(`Could not derive ${network.id} address for imported account:`, error);
      }
    }

    // Derive SVM addresses for ALL SVM networks
    const svmNetworks = networkRegistry.getByType('svm');
    for (const network of svmNetworks) {
      try {
        const svmAccount = await tempKeyring.deriveSvmAccount(network.id, network.cluster, 0);
        if (svmAccount?.address) {
          derivedAddresses.svm[network.id] = svmAccount.address;
        }
      } catch (error) {
        console.warn(`Could not derive ${network.id} address for imported account:`, error);
      }
    }

    // Save to storage with its own encrypted mnemonic and pre-derived addresses
    await EncryptedStorage.addImportedAccount(
      mnemonic,
      password,
      importedAccount,
      derivedAddresses
    );

    // Update state
    const updatedAccounts = [...accounts, importedAccount];
    set({
      accounts: updatedAccounts,
      selectedAccount: importedAccount,
    });

    return importedAccount;
  },


  signAmino: async (signerAddress: string, signDoc: any) => {
    if (get().isDemo) {
      throw new Error('Demo wallet cannot sign.');
    }
    const { keyring, isLocked } = get();

    if (isLocked || !keyring) {
      throw new Error('Wallet is locked');
    }

    return await keyring.signAmino(signerAddress, signDoc);
  },

  signDirect: async (signerAddress: string, signDoc: any) => {
    if (get().isDemo) {
      throw new Error('Demo wallet cannot sign.');
    }
    const { keyring, isLocked } = get();

    if (isLocked || !keyring) {
      throw new Error('Wallet is locked');
    }

    return await keyring.signDirect(signerAddress, signDoc);
  },

  signArbitrary: async (signerAddress: string, data: string | Uint8Array) => {
    if (get().isDemo) {
      throw new Error('Demo wallet cannot sign.');
    }
    const { keyring, isLocked } = get();

    if (isLocked || !keyring) {
      throw new Error('Wallet is locked');
    }

    return await keyring.signArbitrary(signerAddress, data);
  },

  sendTokens: async (
    chainId: string,
    fromAddress: string,
    toAddress: string,
    amount: string,
    denom: string,
    memo: string = ''
  ) => {
    if (get().isDemo) {
      spendDemo(chainId, denom, amount);
      return demoTxHash();
    }

    const { keyring, isLocked, selectedAccount } = get();

    if (isLocked || !keyring) {
      throw new Error('Wallet is locked');
    }

    if (!selectedAccount) {
      throw new Error('No account selected');
    }

    // Get chain info
    const chainInfo = SUPPORTED_CHAINS.get(chainId);
    if (!chainInfo) {
      throw new Error(`Chain ${chainId} not supported`);
    }

    const cosmosNetwork = networkRegistry.getCosmos(chainId);
    const chainPrefix = chainInfo.bech32Config.bech32PrefixAccAddr;

    // Injective / ethsecp chains need coin-type-60 keys + keccak signing.
    if (isEthSecpCosmosNetwork(cosmosNetwork)) {
      if (!keyring.hasMnemonic()) {
        throw new Error('Mnemonic not available - wallet may need to be unlocked');
      }
      const signerAddress = await keyring.deriveEthSecpAddress(
        chainPrefix,
        selectedAccount.accountIndex
      );
      if (fromAddress && fromAddress !== signerAddress) {
        console.warn(
          `sendTokens signer mismatch: requested ${fromAddress}, using selected account ${signerAddress}`
        );
      }
      const result = await sendEthSecpTokens({
        network: cosmosNetwork!,
        mnemonic: keyring.getMnemonic(),
        accountIndex: selectedAccount.accountIndex,
        toAddress,
        amount,
        denom,
        memo,
      });
      return result.transactionHash;
    }

    const wallet = await keyring.getWalletForChain(chainPrefix, selectedAccount.accountIndex);
    const signerAddress = Keyring.convertAddress(selectedAccount.address, chainPrefix);
    if (fromAddress && fromAddress !== signerAddress) {
      console.warn(
        `sendTokens signer mismatch: requested ${fromAddress}, using selected account ${signerAddress}`
      );
    }

    const walletAccounts = await wallet.getAccounts();
    const matchingWalletAccount = walletAccounts.find((acc) => acc.address === signerAddress);
    if (!matchingWalletAccount) throw new Error('Selected account not found in wallet');

    // Create signing client
    const signingClient = await cosmosClient.getSigningClient(chainInfo.rpc, wallet);

    // Build MsgSend
    const sendAmount = coin(amount, denom);
    const sendMsg = {
      typeUrl: '/cosmos.bank.v1beta1.MsgSend',
      value: {
        fromAddress: signerAddress,
        toAddress,
        amount: [sendAmount],
      },
    };

    // Simulate transaction to get accurate gas estimate
    const feeDenom = chainInfo.feeCurrencies[0]?.coinMinimalDenom || 'ubze';
    const gasPrice =
      parseFloat(networkRegistry.getCosmos(chainId)?.gasPrice || '') ||
      parseFloat(chainInfo.chainId === 'osmosis-1' ? '0.025' : '0.01');

    let gasLimit: number;
    let feeAmount: number;

    try {
      const simulatedGas = await signingClient.simulate(signerAddress, [sendMsg], memo);
      gasLimit = Math.max(Math.ceil(simulatedGas * 1.3), 100000);
      feeAmount = Math.max(1, Math.ceil(gasLimit * gasPrice));
      console.log(`Simulated gas: ${gasLimit}, fee: ${feeAmount} ${feeDenom}`);
    } catch (error) {
      console.warn('Simulation failed, using default gas estimate:', error);
      gasLimit = 160000;
      feeAmount = Math.max(1, Math.ceil(gasLimit * gasPrice));
    }

    const fee = {
      amount: [coin(feeAmount.toString(), feeDenom)],
      gas: gasLimit.toString(),
    };

    // Send the transaction using the correct chain-prefixed signer address
    const result = await signingClient.sendTokens(
      signerAddress,
      toAddress,
      [coin(amount, denom)],
      fee,
      memo
    );

    if (result.code !== 0) {
      throw new Error(`Transaction failed: ${result.rawLog}`);
    }

    return result.transactionHash;
  },

  signAndBroadcast: async (
    chainId: string,
    messages: Array<{ typeUrl: string; value: any }>,
    fee?: { amount: Array<{ denom: string; amount: string }>; gas: string },
    memo: string = ''
  ) => {
    // Prefer phase / session flag so demo never hits a null keyring
    if (get().isDemo || get().phase.status === 'demo' || isDemoSession()) {
      applyDemoMessages(chainId, messages);
      return demoTxHash();
    }

    const { keyring, isLocked, selectedAccount } = get();

    if (isLocked || !keyring) {
      throw new Error('Wallet is locked');
    }

    if (!selectedAccount) {
      throw new Error('No account selected');
    }

    // Get chain info
    const chainInfo = SUPPORTED_CHAINS.get(chainId);
    if (!chainInfo) {
      throw new Error(`Chain ${chainId} not supported`);
    }

    // Get the bech32 prefix for this chain
    const chainPrefix = chainInfo.bech32Config.bech32PrefixAccAddr;
    const cosmosNetwork = networkRegistry.getCosmos(chainId);

    if (isEthSecpCosmosNetwork(cosmosNetwork)) {
      if (!keyring.hasMnemonic()) {
        throw new Error('Mnemonic not available - wallet may need to be unlocked');
      }
      const gasLimit = fee?.gas ? parseInt(fee.gas, 10) : 200000;
      const feeAmount = fee?.amount?.[0]?.amount;
      const result = await signAndBroadcastEthSecp({
        network: cosmosNetwork!,
        mnemonic: keyring.getMnemonic(),
        accountIndex: selectedAccount.accountIndex,
        messages,
        memo,
        gasLimit: Number.isFinite(gasLimit) ? gasLimit : 200000,
        feeAmount,
      });
      return result.transactionHash;
    }

    // Get a wallet with the correct prefix for this chain, ensuring the selected account's index is included
    const wallet = await keyring.getWalletForChain(chainPrefix, selectedAccount.accountIndex);

    // Convert selected account address to this chain's prefix
    const signerAddress = Keyring.convertAddress(selectedAccount.address, chainPrefix);

    // Get all wallet accounts and find the one that matches
    const walletAccounts = await wallet.getAccounts();
    const matchingWalletAccount = walletAccounts.find((acc) => acc.address === signerAddress);

    if (!matchingWalletAccount) {
      throw new Error('Selected account not found in wallet');
    }

    // Create signing client
    const signingClient = await cosmosClient.getSigningClient(chainInfo.rpc, wallet);

    // Use provided fee or dynamically simulate for this message set
    let txFee = fee;
    if (!txFee) {
      const feeDenom = chainInfo.feeCurrencies[0]?.coinMinimalDenom || 'ubze';
      const gasPrice =
        parseFloat(networkRegistry.getCosmos(chainId)?.gasPrice || '') ||
        parseFloat(chainId === 'osmosis-1' ? '0.025' : '0.01');
      try {
        const simulatedGas = await signingClient.simulate(signerAddress, messages, memo);
        const gasLimit = Math.max(Math.ceil(simulatedGas * 1.3), 100000);
        const feeAmount = Math.max(1, Math.ceil(gasLimit * gasPrice));
        txFee = {
          amount: [{ denom: feeDenom, amount: feeAmount.toString() }],
          gas: gasLimit.toString(),
        };
      } catch (error) {
        console.warn('Simulation failed, using fallback fee:', error);
        const fallbackGas = 200000;
        const fallbackAmount = Math.max(1, Math.ceil(fallbackGas * gasPrice));
        txFee = {
          amount: [{ denom: feeDenom, amount: fallbackAmount.toString() }],
          gas: fallbackGas.toString(),
        };
      }
    }

    // Sign and broadcast the transaction
    const result = await signingClient.signAndBroadcast(signerAddress, messages, txFee, memo);

    if (result.code !== 0) {
      throw new Error(`Transaction failed: ${result.rawLog}`);
    }

    return result.transactionHash;
  },

  signAndBroadcastWithPassword: async (
    chainId: string,
    messages: Array<{ typeUrl: string; value: any }>,
    password: string,
    fee?: { amount: Array<{ denom: string; amount: string }>; gas: string },
    memo: string = ''
  ) => {
    if (get().isDemo || get().phase.status === 'demo' || isDemoSession()) {
      applyDemoMessages(chainId, messages);
      return demoTxHash();
    }

    const { keyring, isLocked, selectedAccount } = get();

    if (isLocked || !keyring) {
      throw new Error('Wallet is locked');
    }

    if (!selectedAccount) {
      throw new Error('No account selected');
    }

    // Get chain info
    const chainInfo = SUPPORTED_CHAINS.get(chainId);
    if (!chainInfo) {
      throw new Error(`Chain ${chainId} not supported`);
    }

    // Get the bech32 prefix for this chain
    const chainPrefix = chainInfo.bech32Config.bech32PrefixAccAddr;
    const cosmosNetwork = networkRegistry.getCosmos(chainId);

    // Ensure mnemonic is available for ethsecp and standard paths below.
    const isImportedAccount = selectedAccount.id.startsWith('imported-');
    let ethSecpMnemonic: string | null = null;

    if (isImportedAccount) {
      ethSecpMnemonic = await EncryptedStorage.getImportedAccountMnemonic(
        selectedAccount.address,
        password
      );
      if (!ethSecpMnemonic) {
        throw new Error(
          'Failed to decrypt imported account mnemonic: incorrect password or corrupted data'
        );
      }
    } else if (!keyring.hasMnemonic()) {
      const storedWallet = await EncryptedStorage.loadWallet(password);
      if (!storedWallet || !storedWallet.mnemonic) {
        throw new Error('Incorrect password or wallet not found');
      }
      keyring.setMnemonic(storedWallet.mnemonic);
      ethSecpMnemonic = storedWallet.mnemonic;
    } else {
      ethSecpMnemonic = keyring.getMnemonic();
    }

    if (isEthSecpCosmosNetwork(cosmosNetwork)) {
      const gasLimit = fee?.gas ? parseInt(fee.gas, 10) : 200000;
      const feeAmount = fee?.amount?.[0]?.amount;
      const result = await signAndBroadcastEthSecp({
        network: cosmosNetwork!,
        mnemonic: ethSecpMnemonic!,
        accountIndex: isImportedAccount ? 0 : selectedAccount.accountIndex,
        messages,
        memo,
        gasLimit: Number.isFinite(gasLimit) ? gasLimit : 200000,
        feeAmount,
      });
      return result.transactionHash;
    }

    let wallet: DirectSecp256k1HdWallet;

    if (isImportedAccount) {
      // Create wallet from imported account's mnemonic with the target chain prefix
      wallet = await DirectSecp256k1HdWallet.fromMnemonic(ethSecpMnemonic!, {
        prefix: chainPrefix,
        hdPaths: [makeCosmoshubPath(0)], // Imported accounts always use index 0
      });
    } else {
      // Get a wallet with the correct prefix for this chain
      const accountIndexToUse = selectedAccount.accountIndex ?? 0;
      wallet = await keyring.getWalletForChain(chainPrefix, accountIndexToUse);
    }

    // Convert selected account address to this chain's prefix
    const signerAddress = Keyring.convertAddress(selectedAccount.address, chainPrefix);

    // Get all wallet accounts and find the one that matches
    const walletAccounts = await wallet.getAccounts();
    const matchingWalletAccount = walletAccounts.find((acc) => acc.address === signerAddress);

    if (!matchingWalletAccount) {
      throw new Error('Selected account not found in wallet');
    }

    // Create signing client
    const signingClient = await cosmosClient.getSigningClient(chainInfo.rpc, wallet);

    // Use provided fee or dynamically simulate for this message set
    let txFee = fee;
    if (!txFee) {
      const feeDenom = chainInfo.feeCurrencies[0]?.coinMinimalDenom || 'ubze';
      const gasPrice =
        parseFloat(networkRegistry.getCosmos(chainId)?.gasPrice || '') ||
        parseFloat(chainId === 'osmosis-1' ? '0.025' : '0.01');
      try {
        const simulatedGas = await signingClient.simulate(signerAddress, messages, memo);
        const gasLimit = Math.max(Math.ceil(simulatedGas * 1.3), 100000);
        const feeAmount = Math.max(1, Math.ceil(gasLimit * gasPrice));
        txFee = {
          amount: [{ denom: feeDenom, amount: feeAmount.toString() }],
          gas: gasLimit.toString(),
        };
      } catch (error) {
        console.warn('Simulation failed, using fallback fee:', error);
        const fallbackGas = 200000;
        const fallbackAmount = Math.max(1, Math.ceil(fallbackGas * gasPrice));
        txFee = {
          amount: [{ denom: feeDenom, amount: fallbackAmount.toString() }],
          gas: fallbackGas.toString(),
        };
      }
    }

    // Sign and broadcast the transaction
    const result = await signingClient.signAndBroadcast(signerAddress, messages, txFee, memo);

    if (result.code !== 0) {
      throw new Error(`Transaction failed: ${result.rawLog}`);
    }

    return result.transactionHash;
  },

  hasMnemonicInMemory: () => {
    const { phase, keyring, isDemo } = get();
    if (phase.status === 'demo' || isDemo) return true;
    if (phase.status === 'unlocked') return phase.capability === 'full';
    return keyring?.getCapability() === 'full';
  },

  getAddressForChain: (chainPrefix: string) => {
    const { selectedAccount, isDemo, keyring } = get();
    if (!selectedAccount) return null;

    if (isDemo) {
      return demoAddressForPrefix(chainPrefix, selectedAccount.accountIndex ?? 0);
    }

    // ethsecp chains (Injective) use coin type 60 — never rewrite a coin-118 address.
    if (isEthSecpCosmosPrefix(chainPrefix)) {
      return (
        keyring?.getEthSecpAddress(chainPrefix, selectedAccount.accountIndex ?? 0) ?? null
      );
    }

    // If address already has the right prefix, return it
    if (selectedAccount.address.startsWith(chainPrefix)) {
      return selectedAccount.address;
    }

    // Convert to new prefix using Keyring utility
    try {
      return Keyring.convertAddress(selectedAccount.address, chainPrefix);
    } catch {
      return null;
    }
  },

  ensureEthSecpAddress: async (chainPrefix: string, accountIndex?: number) => {
    const { selectedAccount, isDemo, keyring, updateSession } = get();
    if (!selectedAccount) return null;
    if (!isEthSecpCosmosPrefix(chainPrefix)) return null;

    const idx = accountIndex ?? selectedAccount.accountIndex ?? 0;
    if (isDemo) {
      return demoAddressForPrefix(chainPrefix, idx);
    }
    if (!keyring) return null;

    const cached = keyring.getEthSecpAddress(chainPrefix, idx);
    if (cached) return cached;

    try {
      const address = await keyring.deriveEthSecpAddress(chainPrefix, idx);
      await updateSession();
      return address;
    } catch (error) {
      console.error('Failed to derive ethsecp address:', error);
      return null;
    }
  },

  // Helper to update session after deriving new addresses
  updateSession: async () => {
    const { keyring } = get();
    if (!keyring) return;

    try {
      if (!unlockedSessionPassword) {
        return;
      }
      const serializedWallet = await keyring.serialize(unlockedSessionPassword);
      const encryptedWallet = await EncryptedStorage.encryptSessionSecret(
        serializedWallet,
        unlockedSessionPassword
      );
      await EncryptedStorage.updateSerializedWallet(encryptedWallet);
    } catch (error) {
      console.error('Failed to update session:', error);
    }
  },

  getUtxoAddressStyle: (networkId: string) => {
    return get().utxoAddressStyle[networkId] ?? 'vidulum';
  },

  setUtxoAddressStyle: async (networkId: string, style: UtxoAddressStyle) => {
    const next = { ...get().utxoAddressStyle, [networkId]: style };
    set({ utxoAddressStyle: next });
    if (get().isDemo) return;
    await EncryptedStorage.savePreferences({ utxoAddressStyle: next });
  },

  // Bitcoin-specific methods
  getBitcoinAddress: async (networkId: string, accountIndex?: number, cosmosAddress?: string) => {
    if (get().isDemo) return demoChainAddress(networkId, accountIndex);
    const { keyring, selectedAccount, accounts, updateSession } = get();
    if (!keyring) return null;

    // Determine which account we're getting the address for
    const targetCosmosAddress = cosmosAddress ?? selectedAccount?.address;

    // Check if this is an imported account (ID starts with 'imported-')
    const targetAccount = accounts.find((acc) => acc.address === targetCosmosAddress);
    const isImportedAccount = targetAccount?.id?.startsWith('imported-');

    // For imported accounts, retrieve pre-derived addresses from storage
    if (isImportedAccount && targetCosmosAddress) {
      const derivedAddresses =
        await EncryptedStorage.getImportedAccountDerivedAddresses(targetCosmosAddress);
      if (derivedAddresses?.bitcoin?.[networkId]) {
        return derivedAddresses.bitcoin[networkId];
      }
      // If no pre-derived address found, return null (can't derive without password)
      console.warn(`No pre-derived Bitcoin address for imported account on ${networkId}`);
      return null;
    }

    // For main wallet accounts, use the keyring
    // Use provided accountIndex or fall back to selected account's index
    const idx = accountIndex ?? selectedAccount?.accountIndex ?? 0;
    const style = get().utxoAddressStyle[networkId] ?? 'vidulum';

    // Try to get existing Bitcoin account (may have address from session restore)
    let btcAccount = keyring.getBitcoinAccount(networkId, idx, style);

    // Return cached address if available (from session restore or previous derivation)
    if (btcAccount?.address) {
      // If mnemonic is available and we have a stale session (no private key),
      // the next derivation call will automatically re-derive with keys
      return btcAccount.address;
    }

    // Try to derive if mnemonic is available
    if (keyring.hasMnemonic()) {
      const network = networkRegistry.getBitcoin(networkId);
      if (!network) return null;
      const { addressType, derivationMode } = resolveUtxoAddressStyle(
        network.addressType,
        style
      );

      try {
        btcAccount = await keyring.deriveBitcoinAccount(
          networkId,
          network.network,
          idx,
          addressType === 'taproot' ? 'p2wpkh' : addressType,
          derivationMode
        );
        // Update session with newly derived address
        await updateSession();
      } catch (error) {
        console.error('Failed to derive Bitcoin address:', error);
        return null;
      }
    }

    return btcAccount?.address || null;
  },

  deriveBitcoinAccount: async (networkId: string, accountIndex?: number) => {
    const { keyring, selectedAccount, updateSession } = get();
    if (!keyring) return null;

    const network = networkRegistry.getBitcoin(networkId);
    if (!network) return null;

    // Use provided accountIndex or fall back to selected account's index
    const idx = accountIndex ?? selectedAccount?.accountIndex ?? 0;
    const style = get().utxoAddressStyle[networkId] ?? 'vidulum';
    const { addressType, derivationMode } = resolveUtxoAddressStyle(
      network.addressType,
      style
    );

    try {
      const account = await keyring.deriveBitcoinAccount(
        networkId,
        network.network,
        idx,
        addressType === 'taproot' ? 'p2wpkh' : addressType,
        derivationMode
      );
      // Update session with newly derived address
      await updateSession();
      return account;
    } catch (error) {
      console.error('Failed to derive Bitcoin account:', error);
      return null;
    }
  },

  // EVM-specific methods
  getEvmAddress: async (networkId: string, accountIndex?: number, cosmosAddress?: string) => {
    if (get().isDemo) return demoChainAddress(networkId, accountIndex);
    const { keyring, selectedAccount, accounts, updateSession } = get();
    if (!keyring) return null;

    // Determine which account we're getting the address for
    const targetCosmosAddress = cosmosAddress ?? selectedAccount?.address;

    // Check if this is an imported account (ID starts with 'imported-')
    const targetAccount = accounts.find((acc) => acc.address === targetCosmosAddress);
    const isImportedAccount = targetAccount?.id?.startsWith('imported-');

    // For imported accounts, retrieve pre-derived addresses from storage
    if (isImportedAccount && targetCosmosAddress) {
      const derivedAddresses =
        await EncryptedStorage.getImportedAccountDerivedAddresses(targetCosmosAddress);
      if (derivedAddresses?.evm?.[networkId]) {
        return derivedAddresses.evm[networkId];
      }
      // If no pre-derived address found, return null (can't derive without password)
      console.warn(`No pre-derived EVM address for imported account on ${networkId}`);
      return null;
    }

    // For main wallet accounts, use the keyring
    // Use provided accountIndex or fall back to selected account's index
    const idx = accountIndex ?? selectedAccount?.accountIndex ?? 0;

    // Try to get existing EVM account (may have address from session restore)
    let evmAccount = keyring.getEvmAccount(networkId, idx);

    // Return cached address if available
    if (evmAccount?.address) {
      return evmAccount.address;
    }

    // Try to derive if mnemonic is available
    if (keyring.hasMnemonic()) {
      const network = networkRegistry.getEvm(networkId);
      if (!network) return null;

      try {
        evmAccount = await keyring.deriveEvmAccount(networkId, network.chainId, idx);
        // Update session with newly derived address
        await updateSession();
      } catch (error) {
        console.error('Failed to derive EVM address:', error);
        return null;
      }
    }

    return evmAccount?.address || null;
  },

  deriveEvmAccount: async (networkId: string, accountIndex?: number) => {
    const { keyring, selectedAccount, updateSession } = get();
    if (!keyring) return null;

    const network = networkRegistry.getEvm(networkId);
    if (!network) return null;

    // Use provided accountIndex or fall back to selected account's index
    const idx = accountIndex ?? selectedAccount?.accountIndex ?? 0;

    try {
      const account = await keyring.deriveEvmAccount(networkId, network.chainId, idx);
      // Update session with newly derived address
      await updateSession();
      return account;
    } catch (error) {
      console.error('Failed to derive EVM account:', error);
      return null;
    }
  },

  // SVM (Solana)-specific methods
  getSvmAddress: async (networkId: string, accountIndex?: number, cosmosAddress?: string) => {
    if (get().isDemo) return demoChainAddress(networkId, accountIndex);
    const { keyring, selectedAccount, accounts, updateSession } = get();
    if (!keyring) return null;

    // Determine which account we're getting the address for
    const targetCosmosAddress = cosmosAddress ?? selectedAccount?.address;

    // Check if this is an imported account (ID starts with 'imported-')
    const targetAccount = accounts.find((acc) => acc.address === targetCosmosAddress);
    const isImportedAccount = targetAccount?.id?.startsWith('imported-');

    // For imported accounts, retrieve pre-derived addresses from storage
    if (isImportedAccount && targetCosmosAddress) {
      const derivedAddresses =
        await EncryptedStorage.getImportedAccountDerivedAddresses(targetCosmosAddress);
      if (derivedAddresses?.svm?.[networkId]) {
        return derivedAddresses.svm[networkId];
      }
      // If no pre-derived address found, return null (can't derive without password)
      console.warn(`No pre-derived SVM address for imported account on ${networkId}`);
      return null;
    }

    // For main wallet accounts, use the keyring
    // Use provided accountIndex or fall back to selected account's index
    const idx = accountIndex ?? selectedAccount?.accountIndex ?? 0;

    // Try to get existing SVM account (may have address from session restore)
    let svmAccount = keyring.getSvmAccount(networkId, idx);

    // Return cached address if available (from session restore or previous derivation)
    if (svmAccount?.address) {
      return svmAccount.address;
    }

    // Try to derive if mnemonic is available
    if (keyring.hasMnemonic()) {
      const network = networkRegistry.getSvm(networkId);
      if (!network) return null;

      try {
        svmAccount = await keyring.deriveSvmAccount(networkId, network.cluster, idx);
        // Update session with newly derived address
        await updateSession();
      } catch (error) {
        console.error('Failed to derive SVM address:', error);
        return null;
      }
    }

    return svmAccount?.address || null;
  },

  deriveSvmAccount: async (networkId: string, accountIndex?: number) => {
    const { keyring, selectedAccount, updateSession } = get();
    if (!keyring) return null;

    const network = networkRegistry.getSvm(networkId);
    if (!network) return null;

    // Use provided accountIndex or fall back to selected account's index
    const idx = accountIndex ?? selectedAccount?.accountIndex ?? 0;

    try {
      const account = await keyring.deriveSvmAccount(networkId, network.cluster, idx);
      // Update session with newly derived address
      await updateSession();
      return account;
    } catch (error) {
      console.error('Failed to derive SVM account:', error);
      return null;
    }
  },

  getEd25519Address: async (networkId: string, accountIndex?: number, cosmosAddress?: string) => {
    if (get().isDemo) return demoChainAddress(networkId, accountIndex);
    const { keyring, selectedAccount, accounts, updateSession } = get();
    if (!keyring) return null;

    const targetCosmosAddress = cosmosAddress ?? selectedAccount?.address;
    const targetAccount = accounts.find((acc) => acc.address === targetCosmosAddress);
    const isImportedAccount = targetAccount?.id?.startsWith('imported-');

    if (isImportedAccount && targetCosmosAddress) {
      const derivedAddresses =
        await EncryptedStorage.getImportedAccountDerivedAddresses(targetCosmosAddress);
      if (derivedAddresses?.ed25519?.[networkId]) {
        return derivedAddresses.ed25519[networkId];
      }
      console.warn(`No pre-derived Ed25519 address for imported account on ${networkId}`);
      return null;
    }

    const idx = accountIndex ?? selectedAccount?.accountIndex ?? 0;
    let edAccount = keyring.getEd25519Account(networkId, idx);

    if (edAccount?.address) {
      return edAccount.address;
    }

    if (keyring.hasMnemonic()) {
      const network = networkRegistry.getEd25519(networkId);
      if (!network) return null;

      try {
        edAccount = await keyring.deriveEd25519Account(networkId, idx);
        await updateSession();
      } catch (error) {
        console.error('Failed to derive Ed25519 address:', error);
        return null;
      }
    }

    return edAccount?.address || null;
  },

  deriveEd25519Account: async (networkId: string, accountIndex?: number) => {
    const { keyring, selectedAccount, updateSession } = get();
    if (!keyring) return null;

    const network = networkRegistry.getEd25519(networkId);
    if (!network) return null;

    const idx = accountIndex ?? selectedAccount?.accountIndex ?? 0;

    try {
      const account = await keyring.deriveEd25519Account(networkId, idx);
      await updateSession();
      return account;
    } catch (error) {
      console.error('Failed to derive Ed25519 account:', error);
      return null;
    }
  },
}));
