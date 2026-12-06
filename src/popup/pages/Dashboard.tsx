import React, { useEffect, useState, useRef } from 'react';
import {
  Box,
  VStack,
  HStack,
  Text,
  Button,
  IconButton,
  Menu,
  MenuButton,
  MenuList,
  MenuItem,
  MenuDivider,
  useToast,
  useDisclosure,
  Input,
  Textarea,
  Divider,
  Spinner,
  Switch,
  Tabs,
  TabList,
  Tab,
  Tooltip,
} from '@chakra-ui/react';
import {
  CopyIcon,
  ExternalLinkIcon,
  ChevronDownIcon,
  AddIcon,
  CheckIcon,
  EditIcon,
  RepeatIcon,
  ChevronLeftIcon,
  ChevronRightIcon,
} from '@chakra-ui/icons';
import browser from 'webextension-polyfill';
import { useWalletStore } from '@/store/walletStore';
import { demoAddressForPrefix, demoChainAddress } from '@/lib/demo/session';
import { useChainStore } from '@/store/chainStore';
import type { AddAccountFlow } from '@/types/flows';
import { UI_CHAINS, SUPPORTED_CHAINS, getNetworkType } from '@/lib/cosmos/chains';
import { Keyring } from '@/lib/crypto/keyring';
import { isEthSecpCosmosPrefix } from '@/lib/cosmos/ethsecp256k1';
import {
  fetchChainAssets,
  RegistryAsset,
  getTokenColor,
  parseBeeZeeLPToken,
} from '@/lib/assets/chainRegistry';
import { getAdvertisedCosmosGovernanceUrl, getExplorerAccountUrl, networkRegistry } from '@/lib/networks';
import {
  utxoStyleToggleApplies,
  resolveUtxoAddressStyle,
} from '@/lib/crypto/bitcoin';
import SendModal from '../components/SendModal';
import SwapModal from '../components/SwapModal';
import NetworkManagerModal from '../components/NetworkManagerModal';
import IBCTransferModal from '../components/IBCTransferModal';
import { useNetworkStore } from '@/store/networkStore';
import { fetchIBCConnections, IBCChannel } from '@/lib/cosmos/ibc-connections';
import { VDL_SWAP_TITLE } from '@/lib/swap/vdlSwapConfig';
import { CTL_DENOM, FMC_DENOM, GGE_DENOM, VDL_DENOM } from '@/lib/bze/denomRewards';

interface DashboardProps {
  onNavigateToStaking?: () => void;
  onNavigateToStakeHub?: () => void;
  onNavigateToSettings?: () => void;
  onNavigateToEarn?: () => void;
  onNavigateToSwap?: () => void;
  onNavigateToGovernance?: () => void;
}

const CUSTOM_ASSET_NAMES_KEY = 'custom_asset_names';

type CustomAssetNamesByChain = Record<string, Record<string, string>>;

interface TokenConfig {
  symbol: string;
  name: string;
  decimals: number;
  color: string;
  logoUrl?: string;
  priceUsd: number;
  isUnknownIbc?: boolean;
  hasCustomName?: boolean;
}

const Dashboard: React.FC<DashboardProps> = ({
  onNavigateToStaking,
  onNavigateToStakeHub,
  onNavigateToSettings,
  onNavigateToEarn,
  onNavigateToSwap,
  onNavigateToGovernance,
}) => {
  const {
    isDemo,
    selectedAccount,
    accounts,
    selectAccount,
    selectChain,
    selectedChainId,
    renameAccount,
    createAccountWithNewMnemonic,
    importAccountFromMnemonic,
    deriveAccountFromSource,
    getSourceWallets,
    getAddressForChain,
    ensureEthSecpAddress,
    getBitcoinAddress,
    getEvmAddress,
    getSvmAddress,
    getEd25519Address,
    updateActivity,
    setUtxoAddressStyle,
    utxoAddressStyle,
  } = useWalletStore();

  const { fetchBalance, getBalance, subscribeToBalanceUpdates, unsubscribeAll, loadingStatus } =
    useChainStore();
  const [loading, setLoading] = useState(false);
  const [updatingTokens, setUpdatingTokens] = useState<Set<string>>(new Set());
  const [showZeroBalances, setShowZeroBalances] = useState(false);
  const [chainAssets, setChainAssets] = useState<RegistryAsset[]>([]);
  const [editingAccountId, setEditingAccountId] = useState<string | null>(null);
  const [editingName, setEditingName] = useState('');
  const [customAssetNamesByChain, setCustomAssetNamesByChain] = useState<CustomAssetNamesByChain>(
    {}
  );
  const [editingTokenDenom, setEditingTokenDenom] = useState<string | null>(null);
  const [editingTokenName, setEditingTokenName] = useState('');
  const [isAccountMenuOpen, setIsAccountMenuOpen] = useState(false);
  const [addAccountFlow, setAddAccountFlow] = useState<AddAccountFlow>({ step: 'none' });
  const addAccountStep = addAccountFlow.step;
  const setAddAccountStep = (step: AddAccountFlow['step']) => {
    switch (step) {
      case 'derive-from-source':
      case 'create-new':
      case 'import-mnemonic':
        setAddAccountFlow({ step, busy: false });
        break;
      case 'show-mnemonic':
        setAddAccountFlow({
          step: 'show-mnemonic',
          mnemonic: generatedMnemonicDraft,
          confirmed: false,
        });
        break;
      default:
        setAddAccountFlow({ step });
        break;
    }
  };
  const [newAccountName, setNewAccountName] = useState('');
  const [selectedSourceWallet, setSelectedSourceWallet] = useState<string | null>(null); // null = main wallet
  const [importMnemonic, setImportMnemonic] = useState('');
  const [importPassword, setImportPassword] = useState('');
  const [generatedMnemonicDraft, setGeneratedMnemonicDraft] = useState('');
  const [createPassword, setCreatePassword] = useState('');
  const generatedMnemonic =
    addAccountFlow.step === 'show-mnemonic' ? addAccountFlow.mnemonic : generatedMnemonicDraft;
  const mnemonicConfirmed =
    addAccountFlow.step === 'show-mnemonic' ? addAccountFlow.confirmed : false;
  const addingLoading =
    (addAccountFlow.step === 'derive-from-source' && addAccountFlow.busy) ||
    (addAccountFlow.step === 'create-new' && addAccountFlow.busy) ||
    (addAccountFlow.step === 'import-mnemonic' && addAccountFlow.busy);
  const [bitcoinAddress, setBitcoinAddress] = useState<string>('');
  const [loadingBtcAddress, setLoadingBtcAddress] = useState(false);
  // Cache of Bitcoin addresses for all accounts: cosmosAddress -> networkId -> address
  // Using refs to avoid including in dependencies while maintaining cache across renders
  const bitcoinAddressCacheRef = useRef<Map<string, Map<string, string>>>(new Map());
  const [, setBitcoinAddressCacheTrigger] = useState(0); // Trigger re-render when cache updates
  // Cache of EVM addresses for all accounts: cosmosAddress -> networkId -> address
  const evmAddressCacheRef = useRef<Map<string, Map<string, string>>>(new Map());
  const [, setEvmAddressCacheTrigger] = useState(0); // Trigger re-render when cache updates
  // Cache of SVM addresses for all accounts: cosmosAddress -> networkId -> address
  const svmAddressCacheRef = useRef<Map<string, Map<string, string>>>(new Map());
  const [, setSvmAddressCacheTrigger] = useState(0); // Trigger re-render when cache updates
  // Cache of Ed25519 (Vyrion) addresses for all accounts
  const ed25519AddressCacheRef = useRef<Map<string, Map<string, string>>>(new Map());
  const [, setEd25519AddressCacheTrigger] = useState(0);
  // Network tab: 0 = All, 1 = Cosmos, 2 = UTXO, 3 = EVM, 4 = SVM, 5 = Gno, 6 = Ed25519
  const [networkTab, setNetworkTab] = useState(0);

  const toast = useToast();
  const { isOpen: isSendOpen, onOpen: onSendOpen, onClose: onSendClose } = useDisclosure();
  const { isOpen: isSwapOpen, onOpen: onSwapOpen, onClose: onSwapClose } = useDisclosure();
  const {
    isOpen: isNetworkManagerOpen,
    onOpen: onNetworkManagerOpen,
    onClose: onNetworkManagerClose,
  } = useDisclosure();
  const { isOpen: isIBCOpen, onOpen: onIBCOpen, onClose: onIBCClose } = useDisclosure();

  // IBC transfer state
  const [ibcConnections, setIbcConnections] = useState<IBCChannel[]>([]);
  const [, setLoadingIbcConnections] = useState(false);
  const [selectedIbcAsset, setSelectedIbcAsset] = useState<{
    asset: RegistryAsset;
    balance: string;
  } | null>(null);

  // Network store for preferences
  const { loadPreferences, isLoaded: networkPrefsLoaded, isNetworkEnabled } = useNetworkStore();

  // Get selected chain info
  const selectedChain = UI_CHAINS.find((c) => c.id === selectedChainId) || UI_CHAINS[0];
  const selectedChainConfig = SUPPORTED_CHAINS.get(selectedChainId);
  const selectedNetworkType = getNetworkType(selectedChainId);
  const isCosmosSelected = selectedNetworkType === 'cosmos';
  const isBitcoinSelected = selectedNetworkType === 'bitcoin';
  const isEvmSelected = selectedNetworkType === 'evm';
  const isSvmSelected = selectedNetworkType === 'svm';
  const isTm2Selected = selectedNetworkType === 'tm2';
  const isEd25519Selected = selectedNetworkType === 'ed25519';
  const btcNetwork = isBitcoinSelected ? networkRegistry.getBitcoin(selectedChainId) : undefined;
  const currentUtxoStyle = utxoAddressStyle[selectedChainId] ?? 'vidulum';
  const showUtxoStyleToggle = Boolean(
    btcNetwork &&
      utxoStyleToggleApplies(btcNetwork.addressType, selectedAccount?.accountIndex ?? 0)
  );
  const utxoStyleLabel =
    currentUtxoStyle === 'standard'
      ? btcNetwork && resolveUtxoAddressStyle(btcNetwork.addressType, 'standard').addressType ===
        'p2pkh'
        ? 'Legacy (other wallets)'
        : 'BIP44 (other wallets)'
      : btcNetwork?.addressType === 'p2wpkh'
        ? 'Native SegWit (this wallet)'
        : 'This wallet';

  // State for EVM address
  const [evmAddress, setEvmAddress] = useState<string>('');
  const [loadingEvmAddress, setLoadingEvmAddress] = useState(false);

  // State for SVM address
  const [svmAddress, setSvmAddress] = useState<string>('');
  const [loadingSvmAddress, setLoadingSvmAddress] = useState(false);

  // State for Ed25519 / Vyrion address
  const [ed25519Address, setEd25519Address] = useState<string>('');
  const [loadingEd25519Address, setLoadingEd25519Address] = useState(false);

  // Clear Bitcoin address display immediately when chain changes to prevent stale address display
  useEffect(() => {
    setBitcoinAddress('');
  }, [selectedChainId, currentUtxoStyle]);

  // Clear EVM address display immediately when chain changes
  useEffect(() => {
    setEvmAddress('');
  }, [selectedChainId]);

  // Clear Ed25519 address display immediately when chain changes
  useEffect(() => {
    setEd25519Address('');
  }, [selectedChainId]);

  // Clear SVM address display immediately when chain changes
  useEffect(() => {
    setSvmAddress('');
  }, [selectedChainId]);

  // Derive Bitcoin address when Bitcoin network is selected
  useEffect(() => {
    if (isBitcoinSelected && selectedAccount) {
      setLoadingBtcAddress(true);
      getBitcoinAddress(selectedChainId)
        .then((addr) => {
          setBitcoinAddress(addr || '');
        })
        .catch((err) => {
          console.error('Failed to get Bitcoin address:', err);
          setBitcoinAddress('');
        })
        .finally(() => {
          setLoadingBtcAddress(false);
        });
    }
  }, [isBitcoinSelected, selectedChainId, selectedAccount, getBitcoinAddress, currentUtxoStyle]);

  // Derive EVM address when EVM network is selected
  useEffect(() => {
    if (isEvmSelected && selectedAccount) {
      setLoadingEvmAddress(true);
      getEvmAddress(selectedChainId)
        .then((addr) => {
          setEvmAddress(addr || '');
        })
        .catch((err) => {
          console.error('Failed to get EVM address:', err);
          setEvmAddress('');
        })
        .finally(() => {
          setLoadingEvmAddress(false);
        });
    }
  }, [isEvmSelected, selectedChainId, selectedAccount, getEvmAddress]);

  // Derive ethsecp Cosmos addresses (Injective) when that network is selected
  useEffect(() => {
    if (
      !isCosmosSelected ||
      !selectedAccount ||
      !selectedChain.prefix ||
      !isEthSecpCosmosPrefix(selectedChain.prefix)
    ) {
      return;
    }
    if (getAddressForChain(selectedChain.prefix)) return;

    void ensureEthSecpAddress(selectedChain.prefix, selectedAccount.accountIndex).catch((err) => {
      console.error('Failed to derive ethsecp Cosmos address:', err);
    });
  }, [
    isCosmosSelected,
    selectedChain.prefix,
    selectedChainId,
    selectedAccount,
    getAddressForChain,
    ensureEthSecpAddress,
  ]);

  // Derive SVM address when SVM network is selected
  useEffect(() => {
    if (isSvmSelected && selectedAccount) {
      setLoadingSvmAddress(true);
      getSvmAddress(selectedChainId)
        .then((addr) => {
          setSvmAddress(addr || '');
        })
        .catch((err) => {
          console.error('Failed to get SVM address:', err);
          setSvmAddress('');
        })
        .finally(() => {
          setLoadingSvmAddress(false);
        });
    }
  }, [isSvmSelected, selectedChainId, selectedAccount, getSvmAddress]);

  // Derive Ed25519 address when Ed25519 network is selected
  useEffect(() => {
    if (isEd25519Selected && selectedAccount) {
      setLoadingEd25519Address(true);
      getEd25519Address(selectedChainId)
        .then((addr) => {
          setEd25519Address(addr || '');
        })
        .catch((err) => {
          console.error('Failed to get Ed25519 address:', err);
          setEd25519Address('');
        })
        .finally(() => {
          setLoadingEd25519Address(false);
        });
    }
  }, [isEd25519Selected, selectedChainId, selectedAccount, getEd25519Address]);

  // Derive Bitcoin addresses for all accounts when Bitcoin network is selected
  useEffect(() => {
    if (isBitcoinSelected && accounts.length > 0) {
      const deriveAllBitcoinAddresses = async () => {
        // Check current cache and collect addresses to derive
        const addressesToDerive: Array<{ account: (typeof accounts)[0]; cosmosAddress: string }> =
          [];

        for (const account of accounts) {
          const accountCache = bitcoinAddressCacheRef.current.get(account.address);
          if (!accountCache?.has(`${selectedChainId}:${currentUtxoStyle}`)) {
            // Mark this address for derivation
            addressesToDerive.push({ account, cosmosAddress: account.address });
          }
        }

        // Derive missing addresses
        if (addressesToDerive.length > 0) {
          const derivedAddresses = new Map<string, string>();
          for (const { account, cosmosAddress } of addressesToDerive) {
            try {
              // Pass cosmosAddress to identify imported accounts
              const addr = await getBitcoinAddress(
                selectedChainId,
                account.accountIndex,
                cosmosAddress
              );
              if (addr) {
                derivedAddresses.set(cosmosAddress, addr);
              }
            } catch (err) {
              console.error(`Failed to derive Bitcoin address for account ${cosmosAddress}:`, err);
            }
          }

          // Update cache with newly derived addresses
          if (derivedAddresses.size > 0) {
            for (const [cosmosAddress, address] of derivedAddresses) {
              const accountCache = bitcoinAddressCacheRef.current.get(cosmosAddress);
              const updatedAccountCache = accountCache
                ? new Map(accountCache)
                : new Map<string, string>();
              updatedAccountCache.set(`${selectedChainId}:${currentUtxoStyle}`, address);
              bitcoinAddressCacheRef.current.set(cosmosAddress, updatedAccountCache);
            }
            // Trigger re-render to update UI
            setBitcoinAddressCacheTrigger((prev) => prev + 1);
          }
        }
      };
      deriveAllBitcoinAddresses();
    }
  }, [isBitcoinSelected, selectedChainId, accounts, getBitcoinAddress, currentUtxoStyle]);

  // Derive EVM addresses for all accounts when EVM network is selected
  useEffect(() => {
    if (isEvmSelected && accounts.length > 0) {
      const deriveAllEvmAddresses = async () => {
        // Check current cache and collect addresses to derive
        const addressesToDerive: Array<{ account: (typeof accounts)[0]; cosmosAddress: string }> =
          [];

        for (const account of accounts) {
          const accountCache = evmAddressCacheRef.current.get(account.address);
          if (!accountCache?.has(selectedChainId)) {
            // Mark this address for derivation
            addressesToDerive.push({ account, cosmosAddress: account.address });
          }
        }

        // Derive missing addresses
        if (addressesToDerive.length > 0) {
          const derivedAddresses = new Map<string, string>();
          for (const { account, cosmosAddress } of addressesToDerive) {
            try {
              // Pass cosmosAddress to identify imported accounts
              const addr = await getEvmAddress(
                selectedChainId,
                account.accountIndex,
                cosmosAddress
              );
              if (addr) {
                derivedAddresses.set(cosmosAddress, addr);
              }
            } catch (err) {
              console.error(`Failed to derive EVM address for account ${cosmosAddress}:`, err);
            }
          }

          // Update cache with newly derived addresses
          if (derivedAddresses.size > 0) {
            for (const [cosmosAddress, address] of derivedAddresses) {
              const accountCache = evmAddressCacheRef.current.get(cosmosAddress);
              const updatedAccountCache = accountCache
                ? new Map(accountCache)
                : new Map<string, string>();
              updatedAccountCache.set(selectedChainId, address);
              evmAddressCacheRef.current.set(cosmosAddress, updatedAccountCache);
            }
            // Trigger re-render to update UI
            setEvmAddressCacheTrigger((prev) => prev + 1);
          }
        }
      };
      deriveAllEvmAddresses();
    }
  }, [isEvmSelected, selectedChainId, accounts, getEvmAddress]);

  // Derive SVM addresses for all accounts when SVM network is selected
  useEffect(() => {
    if (isSvmSelected && accounts.length > 0) {
      const deriveAllSvmAddresses = async () => {
        // Check current cache and collect addresses to derive
        const addressesToDerive: Array<{ account: (typeof accounts)[0]; cosmosAddress: string }> =
          [];

        for (const account of accounts) {
          const accountCache = svmAddressCacheRef.current.get(account.address);
          if (!accountCache?.has(selectedChainId)) {
            // Mark this address for derivation
            addressesToDerive.push({ account, cosmosAddress: account.address });
          }
        }

        // Derive missing addresses
        if (addressesToDerive.length > 0) {
          const derivedAddresses = new Map<string, string>();
          for (const { account, cosmosAddress } of addressesToDerive) {
            try {
              // Pass cosmosAddress to identify imported accounts
              const addr = await getSvmAddress(
                selectedChainId,
                account.accountIndex,
                cosmosAddress
              );
              if (addr) {
                derivedAddresses.set(cosmosAddress, addr);
              }
            } catch (err) {
              console.error(`Failed to derive SVM address for account ${cosmosAddress}:`, err);
            }
          }

          // Update cache with newly derived addresses
          if (derivedAddresses.size > 0) {
            for (const [cosmosAddress, address] of derivedAddresses) {
              const accountCache = svmAddressCacheRef.current.get(cosmosAddress);
              const updatedAccountCache = accountCache
                ? new Map(accountCache)
                : new Map<string, string>();
              updatedAccountCache.set(selectedChainId, address);
              svmAddressCacheRef.current.set(cosmosAddress, updatedAccountCache);
            }
            // Trigger re-render to update UI
            setSvmAddressCacheTrigger((prev) => prev + 1);
          }
        }
      };
      deriveAllSvmAddresses();
    }
  }, [isSvmSelected, selectedChainId, accounts, getSvmAddress]);

  // Derive Ed25519 addresses for all accounts when Ed25519 network is selected
  useEffect(() => {
    if (isEd25519Selected && accounts.length > 0) {
      const deriveAllEd25519Addresses = async () => {
        const addressesToDerive: Array<{ account: (typeof accounts)[0]; cosmosAddress: string }> =
          [];

        for (const account of accounts) {
          const accountCache = ed25519AddressCacheRef.current.get(account.address);
          if (!accountCache?.has(selectedChainId)) {
            addressesToDerive.push({ account, cosmosAddress: account.address });
          }
        }

        if (addressesToDerive.length > 0) {
          const derivedAddresses = new Map<string, string>();
          for (const { account, cosmosAddress } of addressesToDerive) {
            try {
              const addr = await getEd25519Address(
                selectedChainId,
                account.accountIndex,
                cosmosAddress
              );
              if (addr) {
                derivedAddresses.set(cosmosAddress, addr);
              }
            } catch (err) {
              console.error(`Failed to derive Ed25519 address for account ${cosmosAddress}:`, err);
            }
          }

          if (derivedAddresses.size > 0) {
            for (const [cosmosAddress, address] of derivedAddresses) {
              const accountCache = ed25519AddressCacheRef.current.get(cosmosAddress);
              const updatedAccountCache = accountCache
                ? new Map(accountCache)
                : new Map<string, string>();
              updatedAccountCache.set(selectedChainId, address);
              ed25519AddressCacheRef.current.set(cosmosAddress, updatedAccountCache);
            }
            setEd25519AddressCacheTrigger((prev) => prev + 1);
          }
        }
      };
      deriveAllEd25519Addresses();
    }
  }, [isEd25519Selected, selectedChainId, accounts, getEd25519Address]);

  // Token config with colors and mock prices
  // Load chain assets from registry when chain changes
  useEffect(() => {
    const loadAssets = async () => {
      const assets = await fetchChainAssets(selectedChainId);
      setChainAssets(assets);
    };
    loadAssets();
  }, [selectedChainId]);

  // Load IBC connections when Cosmos chain is selected
  useEffect(() => {
    if (isCosmosSelected) {
      setLoadingIbcConnections(true);
      fetchIBCConnections(selectedChainId)
        .then((connections) => {
          setIbcConnections(connections);
        })
        .catch((error) => {
          console.warn('Failed to fetch IBC connections:', error);
          setIbcConnections([]);
        })
        .finally(() => {
          setLoadingIbcConnections(false);
        });
    } else {
      setIbcConnections([]);
    }
  }, [selectedChainId, isCosmosSelected]);

  useEffect(() => {
    const loadCustomAssetNames = async () => {
      try {
        const result = await browser.storage.local.get(CUSTOM_ASSET_NAMES_KEY);
        const customNames = (result[CUSTOM_ASSET_NAMES_KEY] as CustomAssetNamesByChain) || {};
        setCustomAssetNamesByChain(customNames);
      } catch (error) {
        console.warn('Failed to load custom asset names:', error);
      }
    };

    loadCustomAssetNames();
  }, []);

  const truncateMiddle = (value: string, start = 7, end = 5) => {
    if (value.length <= start + end + 3) return value;
    return `${value.slice(0, start)}...${value.slice(-end)}`;
  };

  const persistCustomAssetName = async (denom: string, name: string) => {
    const trimmedName = name.trim();
    const current = customAssetNamesByChain[selectedChainId] || {};
    const nextForChain = { ...current };

    if (trimmedName) {
      nextForChain[denom] = trimmedName;
    } else {
      delete nextForChain[denom];
    }

    const nextAll: CustomAssetNamesByChain = {
      ...customAssetNamesByChain,
      [selectedChainId]: nextForChain,
    };

    setCustomAssetNamesByChain(nextAll);
    if (useWalletStore.getState().isDemo) return;
    await browser.storage.local.set({ [CUSTOM_ASSET_NAMES_KEY]: nextAll });
  };

  // Get token config from chain registry or fallback
  const getTokenConfig = (denom: string): TokenConfig => {
    const asset = chainAssets.find((a) => a.denom === denom);
    if (asset) {
      return {
        symbol: asset.symbol,
        name: asset.name,
        decimals: asset.decimals,
        color: getTokenColor(asset.symbol),
        logoUrl: asset.logoUrl,
        priceUsd: 0, // Price data not available from registry
      };
    }
    // Check for BeeZee LP tokens
    const beeZeeLP = parseBeeZeeLPToken(denom);
    if (beeZeeLP) {
      return {
        symbol: beeZeeLP.symbol,
        name: beeZeeLP.name,
        decimals: 6,
        color: getTokenColor(beeZeeLP.symbol),
        logoUrl: undefined,
        priceUsd: 0,
      };
    }
    console.log('Unknown token:', denom);
    const isUnknownIbc = denom.startsWith('ibc/');
    const customName = customAssetNamesByChain[selectedChainId]?.[denom];

    // Fallback for unknown tokens
    return {
      symbol: isUnknownIbc ? 'Unknown' : denom.slice(0, 6).toUpperCase(),
      name: isUnknownIbc ? customName || truncateMiddle(denom) : denom,
      decimals: 6,
      color: '#718096',
      logoUrl: undefined,
      priceUsd: 0,
      isUnknownIbc,
      hasCustomName: Boolean(customName),
    };
  };

  // Get the address for the selected chain
  const getChainAddress = () => {
    if (!selectedAccount) return '';

    // For Cosmos / tm2 (Gno.land) chains, convert address prefix
    if ((isCosmosSelected || isTm2Selected) && selectedChain.prefix) {
      return getAddressForChain(selectedChain.prefix) || '';
    }

    // For Bitcoin, use the derived Bitcoin address
    if (isBitcoinSelected) {
      if (loadingBtcAddress) return 'Loading...';
      return bitcoinAddress || 'Deriving address...';
    }

    // For EVM, use the derived EVM address
    if (isEvmSelected) {
      if (loadingEvmAddress) return 'Loading...';
      return evmAddress || 'Deriving address...';
    }

    // For SVM, use the derived SVM address
    if (isSvmSelected) {
      if (loadingSvmAddress) return 'Loading...';
      return svmAddress || 'Deriving address...';
    }

    // For Ed25519 / Vyrion
    if (isEd25519Selected) {
      if (loadingEd25519Address) return 'Loading...';
      return ed25519Address || 'Deriving address...';
    }

    return selectedAccount.address;
  };

  // Convert any account's address to the selected chain's format
  const getAccountChainAddress = (account: { address: string; accountIndex?: number }) => {
    if (isDemo) {
      const index = account.accountIndex ?? 0;
      if (
        isBitcoinSelected ||
        isEvmSelected ||
        isSvmSelected ||
        isTm2Selected ||
        isEd25519Selected
      ) {
        return demoChainAddress(selectedChainId, index);
      }
      return demoAddressForPrefix(selectedChain.prefix || 'bze', index);
    }

    // For Bitcoin, use cached derived address (keyed by cosmos address)
    if (isBitcoinSelected) {
      const accountCache = bitcoinAddressCacheRef.current.get(account.address);
      const cachedAddr = accountCache?.get(`${selectedChainId}:${currentUtxoStyle}`);
      return cachedAddr || 'Deriving...';
    }

    // For EVM, use cached derived address (keyed by cosmos address)
    if (isEvmSelected) {
      const accountCache = evmAddressCacheRef.current.get(account.address);
      const cachedAddr = accountCache?.get(selectedChainId);
      return cachedAddr || 'Deriving...';
    }

    // For SVM, use cached derived address (keyed by cosmos address)
    if (isSvmSelected) {
      const accountCache = svmAddressCacheRef.current.get(account.address);
      const cachedAddr = accountCache?.get(selectedChainId);
      return cachedAddr || 'Deriving...';
    }

    if (isEd25519Selected) {
      const accountCache = ed25519AddressCacheRef.current.get(account.address);
      const cachedAddr = accountCache?.get(selectedChainId);
      return cachedAddr || 'Deriving...';
    }

    // For Cosmos / tm2 chains, convert address prefix (ethsecp uses coin type 60 cache)
    if ((isCosmosSelected || isTm2Selected) && selectedChain.prefix) {
      if (isEthSecpCosmosPrefix(selectedChain.prefix)) {
        return (
          useWalletStore
            .getState()
            .keyring?.getEthSecpAddress(selectedChain.prefix, account.accountIndex ?? 0) ||
          'Deriving...'
        );
      }
      try {
        return Keyring.convertAddress(account.address, selectedChain.prefix);
      } catch {
        return account.address;
      }
    }

    return account.address;
  };

  const resetAddAccountFlow = () => {
    setAddAccountFlow({ step: 'none' });
    setNewAccountName('');
    setSelectedSourceWallet(null);
    setImportMnemonic('');
    setImportPassword('');
    setGeneratedMnemonicDraft('');
    setCreatePassword('');
  };

  const setAddingBusy = (busy: boolean) => {
    setAddAccountFlow((prev) => {
      if (
        prev.step === 'derive-from-source' ||
        prev.step === 'create-new' ||
        prev.step === 'import-mnemonic'
      ) {
        return { ...prev, busy };
      }
      return prev;
    });
  };

  // Update activity on mount and interactions
  useEffect(() => {
    updateActivity();
  }, []);

  // Load network preferences on mount
  useEffect(() => {
    if (!networkPrefsLoaded) {
      loadPreferences();
    }
  }, [networkPrefsLoaded, loadPreferences]);

  // Filter UI_CHAINS based on network preferences
  const enabledUIChains = UI_CHAINS.filter((chain) => isNetworkEnabled(chain.id));

  // Handle network tab change - auto-select first network of that type
  const handleNetworkTabChange = (tabIndex: number) => {
    setNetworkTab(tabIndex);

    // Auto-select first enabled network of the selected type
    if (tabIndex === 1) {
      // Cosmos tab - select first enabled Cosmos network
      const cosmosNetwork = enabledUIChains.find((n) => n.type === 'cosmos');
      if (cosmosNetwork) {
        selectChain(cosmosNetwork.id);
      }
    } else if (tabIndex === 2) {
      // UTXO tab - select first enabled Bitcoin network
      const bitcoinNetwork = enabledUIChains.find((n) => n.type === 'bitcoin');
      if (bitcoinNetwork) {
        selectChain(bitcoinNetwork.id);
      }
    } else if (tabIndex === 3) {
      // EVM tab - select first enabled EVM network
      const evmNetwork = enabledUIChains.find((n) => n.type === 'evm');
      if (evmNetwork) {
        selectChain(evmNetwork.id);
      }
    } else if (tabIndex === 4) {
      // SVM tab - select first enabled SVM network
      const svmNetwork = enabledUIChains.find((n) => n.type === 'svm');
      if (svmNetwork) {
        selectChain(svmNetwork.id);
      }
    } else if (tabIndex === 5) {
      // TM2 tab - select first enabled Tendermint2 network (Gno.land)
      const tm2Network = enabledUIChains.find((n) => n.type === 'tm2');
      if (tm2Network) {
        selectChain(tm2Network.id);
      }
    } else if (tabIndex === 6) {
      const edNetwork = enabledUIChains.find((n) => n.type === 'ed25519');
      if (edNetwork) {
        selectChain(edNetwork.id);
      }
    }
    // All tab (0) - keep current selection
  };

  // Track activity on any click
  useEffect(() => {
    const handleActivity = () => updateActivity();
    window.addEventListener('click', handleActivity);
    return () => window.removeEventListener('click', handleActivity);
  }, [updateActivity]);

  useEffect(() => {
    if (selectedAccount) {
      // For Bitcoin/EVM/SVM, only load balance when we have a valid address for the current network
      // This prevents using stale addresses from previous network selections
      if (isBitcoinSelected && !bitcoinAddress) {
        return; // Wait for Bitcoin address to be derived
      }
      if (isEvmSelected && !evmAddress) {
        return; // Wait for EVM address to be derived
      }
      if (isSvmSelected && !svmAddress) {
        return; // Wait for SVM address to be derived
      }
      if (isEd25519Selected && !ed25519Address) {
        return;
      }

      loadBalance();

      // Subscribe to real-time balance updates via WebSocket (Cosmos only)
      if (isCosmosSelected) {
        const chainAddress = getChainAddress();
        if (chainAddress) {
          subscribeToBalanceUpdates(selectedChainId, chainAddress);
        }
      }
    }

    // Cleanup subscriptions when account/chain changes or component unmounts
    return () => {
      unsubscribeAll();
    };
  }, [
    selectedAccount,
    selectedChainId,
    isCosmosSelected,
    isBitcoinSelected,
    isEvmSelected,
    isSvmSelected,
    isTm2Selected,
    isEd25519Selected,
    bitcoinAddress,
    evmAddress,
    svmAddress,
    ed25519Address,
  ]);

  const loadBalance = async () => {
    if (!selectedAccount) return;

    const chainAddress = getChainAddress();
    if (!chainAddress || chainAddress === 'Loading...' || chainAddress === 'Deriving address...') {
      return;
    }

    setLoading(true);
    try {
      await fetchBalance(selectedChainId, chainAddress);
    } catch (error) {
      console.error('Failed to fetch balance:', error);
    } finally {
      setLoading(false);
    }
  };

  // Handler for swap completion - marks tokens as updating and refreshes balance
  const handleSwapSuccess = async (fromDenom: string, toDenom: string) => {
    const chainAddress = getChainAddress();
    if (!chainAddress) return;

    // Mark both tokens as updating
    setUpdatingTokens(new Set([fromDenom, toDenom]));

    // Poll for balance updates (swaps may take a few blocks to settle)
    const maxAttempts = 10;
    const pollInterval = 2000; // 2 seconds

    for (let attempt = 0; attempt < maxAttempts; attempt++) {
      await new Promise((resolve) => setTimeout(resolve, pollInterval));

      try {
        await fetchBalance(selectedChainId, chainAddress);
      } catch (error) {
        console.error('Failed to refresh balance:', error);
      }
    }

    // Clear updating state after polling completes
    setUpdatingTokens(new Set());
  };

  const handleCopyAddress = () => {
    const address = getChainAddress();
    if (address) {
      navigator.clipboard.writeText(address);
      toast({
        title: 'Address copied',
        status: 'success',
        duration: 2000,
      });
    }
  };

  const chainAddress = getChainAddress();
  const balance = chainAddress ? getBalance(selectedChainId, chainAddress) : undefined;

  const formatAddress = (addr: string) => {
    if (!addr) return '';
    return `${addr.slice(0, 12)}…${addr.slice(-12)}`;
  };

  const explorerAccountUrl = getExplorerAccountUrl(selectedChainId, chainAddress);

  const getExplorerUrl = () => explorerAccountUrl || '#';

  return (
    <Box
      h="full"
      flex="1"
      bg="#0a0a0a"
      display="flex"
      flexDirection="column"
      color="white"
      position="relative"
    >
      {/* Scrollable Content */}
      <Box flex={1} overflowY="auto" px={5} py={5} pb={14}>
        <VStack spacing={5} align="stretch">
          {/* Buy / Sell VDL */}
          <Button
            flex={1}
            variant="outline"
            color="purple.300"
            borderColor="purple.500"
            borderWidth="1px"
            _hover={{ bg: 'purple.900', borderColor: 'purple.400' }}
            onClick={onNavigateToSwap}
          >
            <Text fontSize="lg" margin={2}>
              {VDL_SWAP_TITLE}
            </Text>
          </Button>

          {/* Account Card */}
          <Box bg="#141414" borderRadius="xl" p={4}>
            <Menu
              isOpen={isAccountMenuOpen}
              onOpen={() => setIsAccountMenuOpen(true)}
              onClose={() => {
                setIsAccountMenuOpen(false);
                setEditingAccountId(null);
                resetAddAccountFlow();
              }}
              closeOnSelect={false}
              placement="bottom-start"
            >
              <MenuButton as={Box} cursor="pointer" w="full">
                <VStack align="start" spacing={1}>
                  <HStack w="full" justify="space-between">
                    <Text color="gray.500" fontSize="sm">
                      {selectedAccount?.name || 'Select Account'}
                    </Text>
                    <ChevronDownIcon color="gray.500" />
                  </HStack>
                  <HStack spacing={3}>
                    <Text fontFamily="mono" fontSize="md">
                      {formatAddress(chainAddress)}
                    </Text>
                    <IconButton
                      aria-label="Copy address"
                      icon={<CopyIcon />}
                      size="xs"
                      variant="ghost"
                      color="gray.500"
                      _hover={{ color: 'white' }}
                      onMouseDown={(e) => {
                        e.preventDefault();
                        e.stopPropagation();
                      }}
                      onClick={(e) => {
                        e.preventDefault();
                        e.stopPropagation();
                        handleCopyAddress();
                      }}
                    />
                  </HStack>
                  {showUtxoStyleToggle && (
                    <HStack
                      spacing={2}
                      pt={1}
                      onMouseDown={(e) => {
                        e.preventDefault();
                        e.stopPropagation();
                      }}
                      onClick={(e) => {
                        e.preventDefault();
                        e.stopPropagation();
                      }}
                    >
                      <Switch
                        size="sm"
                        colorScheme="purple"
                        isChecked={currentUtxoStyle === 'standard'}
                        onChange={(e) => {
                          setUtxoAddressStyle(
                            selectedChainId,
                            e.target.checked ? 'standard' : 'vidulum'
                          );
                        }}
                      />
                      <Text color="gray.500" fontSize="xs">
                        {utxoStyleLabel}
                      </Text>
                    </HStack>
                  )}
                </VStack>
              </MenuButton>

              <MenuList
                bg="#1a1a1a"
                borderColor="#2a2a2a"
                width="325px"
                maxH="350px"
                overflowY="auto"
                overflowX="hidden"
                sx={{
                  minWidth: '325px !important',
                  '&::-webkit-scrollbar': {
                    width: '6px',
                  },
                  '&::-webkit-scrollbar-track': {
                    background: '#1a1a1a',
                  },
                  '&::-webkit-scrollbar-thumb': {
                    background: '#3a3a3a',
                    borderRadius: '3px',
                  },
                }}
              >
                {/* Add Account */}
                {addAccountStep === 'none' && (
                  <MenuItem
                    icon={<AddIcon />}
                    bg="transparent"
                    _hover={{ bg: 'whiteAlpha.100' }}
                    color="cyan.400"
                    onClick={() => setAddAccountStep('choose')}
                  >
                    Add Account
                  </MenuItem>
                )}

                {addAccountStep === 'choose' && (
                  <Box px={3} py={2}>
                    <VStack spacing={2} align="stretch">
                      <Text fontSize="sm" fontWeight="medium" color="gray.400">
                        Add Account
                      </Text>
                      <Button
                        size="sm"
                        variant="outline"
                        borderColor="#3a3a3a"
                        _hover={{ bg: 'whiteAlpha.100' }}
                        onClick={() => {
                          setAddAccountStep('select-source');
                          setNewAccountName(`Account ${accounts.length + 1}`);
                        }}
                      >
                        Derive from existing wallet
                      </Button>
                      <Button
                        size="sm"
                        variant="outline"
                        borderColor="#3a3a3a"
                        _hover={{ bg: 'whiteAlpha.100' }}
                        onClick={() => {
                          setAddAccountStep('create-new');
                          setNewAccountName(`Account ${accounts.length + 1}`);
                        }}
                      >
                        Create new wallet
                      </Button>
                      <Button
                        size="sm"
                        variant="outline"
                        borderColor="#3a3a3a"
                        _hover={{ bg: 'whiteAlpha.100' }}
                        onClick={() => setAddAccountStep('import')}
                      >
                        Import existing wallet
                      </Button>
                      <Button size="xs" variant="ghost" onClick={resetAddAccountFlow}>
                        Cancel
                      </Button>
                    </VStack>
                  </Box>
                )}

                {addAccountStep === 'select-source' && (
                  <Box px={3} py={2}>
                    <VStack spacing={2} align="stretch">
                      <Text fontSize="sm" fontWeight="medium" color="gray.400">
                        Select Source Wallet
                      </Text>
                      <Text fontSize="xs" color="gray.500">
                        Choose which wallet to derive the new account from.
                      </Text>
                      {getSourceWallets().map((source) => (
                        <Button
                          key={source.address}
                          size="sm"
                          variant="outline"
                          borderColor={
                            selectedSourceWallet === (source.isMain ? null : source.address)
                              ? 'cyan.400'
                              : '#3a3a3a'
                          }
                          bg={
                            selectedSourceWallet === (source.isMain ? null : source.address)
                              ? 'whiteAlpha.100'
                              : 'transparent'
                          }
                          _hover={{ bg: 'whiteAlpha.100' }}
                          onClick={() => {
                            setSelectedSourceWallet(source.isMain ? null : source.address);
                            setAddAccountStep('derive-from-source');
                          }}
                          justifyContent="flex-start"
                          px={3}
                        >
                          <VStack align="start" spacing={0}>
                            <Text fontSize="sm">{source.name}</Text>
                            <Text fontSize="xs" color="gray.500" fontFamily="mono">
                              {source.address.slice(0, 10)}...{source.address.slice(-6)}
                            </Text>
                          </VStack>
                        </Button>
                      ))}
                      <Button size="xs" variant="ghost" onClick={() => setAddAccountStep('choose')}>
                        Back
                      </Button>
                    </VStack>
                  </Box>
                )}

                {addAccountStep === 'derive-from-source' && (
                  <Box px={3} py={2}>
                    <VStack spacing={2} align="stretch">
                      <Text fontSize="sm" fontWeight="medium" color="gray.400">
                        Derive New Account
                      </Text>
                      <Input
                        size="sm"
                        bg="#0a0a0a"
                        borderColor="#3a3a3a"
                        placeholder="Account name"
                        value={newAccountName}
                        onChange={(e) => setNewAccountName(e.target.value)}
                        autoFocus
                      />
                      <Input
                        size="sm"
                        bg="#0a0a0a"
                        borderColor="#3a3a3a"
                        type="password"
                        placeholder="Wallet password"
                        value={importPassword}
                        onChange={(e) => setImportPassword(e.target.value)}
                      />
                      <HStack>
                        <Button
                          size="sm"
                          colorScheme="cyan"
                          flex={1}
                          isLoading={addingLoading}
                          isDisabled={!importPassword}
                          onClick={async () => {
                            setAddingBusy(true);
                            try {
                              await deriveAccountFromSource(
                                selectedSourceWallet,
                                newAccountName || `Account ${accounts.length + 1}`,
                                importPassword
                              );
                              toast({
                                title: 'Account created',
                                status: 'success',
                                duration: 2000,
                              });
                              setIsAccountMenuOpen(false);
                              resetAddAccountFlow();
                            } catch (error) {
                              toast({
                                title: 'Failed',
                                description:
                                  error instanceof Error ? error.message : 'Unknown error',
                                status: 'error',
                                duration: 3000,
                              });
                            } finally {
                              setAddingBusy(false);
                            }
                          }}
                        >
                          Create
                        </Button>
                        <Button
                          size="sm"
                          variant="ghost"
                          onClick={() => setAddAccountStep('select-source')}
                        >
                          Back
                        </Button>
                      </HStack>
                    </VStack>
                  </Box>
                )}

                {addAccountStep === 'create-new' && (
                  <Box px={3} py={2}>
                    <VStack spacing={2} align="stretch">
                      <Text fontSize="sm" fontWeight="medium" color="gray.400">
                        Create New Wallet
                      </Text>
                      <Text fontSize="xs" color="gray.500">
                        Generate a new recovery phrase for this account.
                      </Text>
                      <Input
                        size="sm"
                        bg="#0a0a0a"
                        borderColor="#3a3a3a"
                        placeholder="Account name"
                        value={newAccountName}
                        onChange={(e) => setNewAccountName(e.target.value)}
                        autoFocus
                      />
                      <Input
                        size="sm"
                        bg="#0a0a0a"
                        borderColor="#3a3a3a"
                        type="password"
                        placeholder="Wallet password"
                        value={createPassword}
                        onChange={(e) => setCreatePassword(e.target.value)}
                      />
                      <HStack>
                        <Button
                          size="sm"
                          colorScheme="cyan"
                          flex={1}
                          isLoading={addingLoading}
                          isDisabled={!createPassword}
                          onClick={async () => {
                            setAddingBusy(true);
                            try {
                              const result = await createAccountWithNewMnemonic(
                                newAccountName || `Account ${accounts.length + 1}`,
                                createPassword
                              );
                              setGeneratedMnemonicDraft(result.mnemonic);
                              setAddAccountFlow({
                                step: 'show-mnemonic',
                                mnemonic: result.mnemonic,
                                confirmed: false,
                              });
                            } catch (error) {
                              toast({
                                title: 'Failed',
                                description:
                                  error instanceof Error ? error.message : 'Unknown error',
                                status: 'error',
                                duration: 3000,
                              });
                            } finally {
                              setAddingBusy(false);
                            }
                          }}
                        >
                          Create
                        </Button>
                        <Button
                          size="sm"
                          variant="ghost"
                          onClick={() => setAddAccountStep('choose')}
                        >
                          Back
                        </Button>
                      </HStack>
                    </VStack>
                  </Box>
                )}

                {addAccountStep === 'show-mnemonic' && (
                  <Box px={3} py={2}>
                    <VStack spacing={1} align="stretch">
                      <Text fontSize="xs" fontWeight="medium" color="orange.400">
                        ⚠️ Backup Recovery Phrase
                      </Text>
                      <Box
                        p={2}
                        bg="#141414"
                        borderRadius="md"
                        border="1px"
                        borderColor="orange.400"
                        maxH="120px"
                        overflowY="auto"
                      >
                        <Text
                          fontSize="xs"
                          fontFamily="mono"
                          color="orange.300"
                          wordBreak="break-word"
                          userSelect="all"
                          lineHeight="1.4"
                        >
                          {generatedMnemonic}
                        </Text>
                      </Box>
                      <HStack spacing={2}>
                        <input
                          type="checkbox"
                          id="mnemonicConfirm"
                          checked={mnemonicConfirmed}
                          onChange={(e) => setAddAccountFlow((prev) => prev.step === 'show-mnemonic' ? { ...prev, confirmed: e.target.checked } : prev)}
                          style={{ accentColor: '#00BCD4' }}
                        />
                        <Text
                          as="label"
                          htmlFor="mnemonicConfirm"
                          fontSize="xs"
                          color="gray.400"
                          cursor="pointer"
                        >
                          I have saved my recovery phrase
                        </Text>
                      </HStack>
                      <Button
                        size="sm"
                        colorScheme="cyan"
                        isDisabled={!mnemonicConfirmed}
                        onClick={() => {
                          toast({
                            title: 'Account created',
                            status: 'success',
                            duration: 2000,
                          });
                          setIsAccountMenuOpen(false);
                          resetAddAccountFlow();
                        }}
                      >
                        Done
                      </Button>
                    </VStack>
                  </Box>
                )}

                {addAccountStep === 'import' && (
                  <Box px={3} py={2}>
                    <VStack spacing={2} align="stretch">
                      <Text fontSize="sm" fontWeight="medium" color="gray.400">
                        Import Existing Wallet
                      </Text>
                      <Button
                        size="sm"
                        variant="outline"
                        borderColor="#3a3a3a"
                        _hover={{ bg: 'whiteAlpha.100' }}
                        onClick={() => setAddAccountStep('import-key')}
                      >
                        Private key
                      </Button>
                      <Button
                        size="sm"
                        variant="outline"
                        borderColor="#3a3a3a"
                        _hover={{ bg: 'whiteAlpha.100' }}
                        onClick={() => setAddAccountStep('import-mnemonic')}
                      >
                        Recovery phrase
                      </Button>
                      <Button size="xs" variant="ghost" onClick={() => setAddAccountStep('choose')}>
                        Back
                      </Button>
                    </VStack>
                  </Box>
                )}

                {addAccountStep === 'import-key' && (
                  <Box px={3} py={2}>
                    <VStack spacing={2} align="stretch">
                      <Text fontSize="sm" color="gray.500">
                        Coming soon
                      </Text>
                      <Button size="xs" variant="ghost" onClick={() => setAddAccountStep('import')}>
                        Back
                      </Button>
                    </VStack>
                  </Box>
                )}

                {addAccountStep === 'import-mnemonic' && (
                  <Box px={3} py={2}>
                    <VStack spacing={2} align="stretch">
                      <Text fontSize="sm" fontWeight="medium" color="gray.400">
                        Import from phrase
                      </Text>
                      <Input
                        size="sm"
                        bg="#0a0a0a"
                        borderColor="#3a3a3a"
                        placeholder="Account name"
                        value={newAccountName}
                        onChange={(e) => setNewAccountName(e.target.value)}
                      />
                      <Textarea
                        size="sm"
                        bg="#0a0a0a"
                        borderColor="#3a3a3a"
                        placeholder="Recovery phrase"
                        value={importMnemonic}
                        onChange={(e) => setImportMnemonic(e.target.value)}
                        rows={3}
                        fontFamily="mono"
                        fontSize="xs"
                      />
                      <Input
                        size="sm"
                        bg="#0a0a0a"
                        borderColor="#3a3a3a"
                        type="password"
                        placeholder="Wallet password"
                        value={importPassword}
                        onChange={(e) => setImportPassword(e.target.value)}
                      />
                      <HStack>
                        <Button
                          size="sm"
                          colorScheme="cyan"
                          flex={1}
                          isLoading={addingLoading}
                          isDisabled={!importMnemonic || !importPassword}
                          onClick={async () => {
                            setAddingBusy(true);
                            try {
                              await importAccountFromMnemonic(
                                importMnemonic.trim(),
                                newAccountName || `Imported ${accounts.length + 1}`,
                                importPassword
                              );
                              toast({
                                title: 'Account imported',
                                status: 'success',
                                duration: 2000,
                              });
                              setIsAccountMenuOpen(false);
                              resetAddAccountFlow();
                            } catch (error) {
                              toast({
                                title: 'Failed',
                                description:
                                  error instanceof Error ? error.message : 'Unknown error',
                                status: 'error',
                                duration: 3000,
                              });
                            } finally {
                              setAddingBusy(false);
                            }
                          }}
                        >
                          Import
                        </Button>
                        <Button
                          size="sm"
                          variant="ghost"
                          onClick={() => setAddAccountStep('import')}
                        >
                          Back
                        </Button>
                      </HStack>
                    </VStack>
                  </Box>
                )}

                {/* Only show divider and accounts when not in add account flow */}
                {addAccountStep === 'none' && (
                  <>
                    <MenuDivider borderColor="#2a2a2a" />

                    {/* Account List */}
                    {accounts.map((account, index) => {
                      const isEditing = editingAccountId === account.id;
                      // Check if this exact account is selected by ID
                      const isSelected =
                        selectedAccount !== null && selectedAccount.id === account.id;
                      const accountAddr = getAccountChainAddress(account);

                      return (
                        <MenuItem
                          key={`${account.id}-${index}`}
                          bg={isSelected ? 'whiteAlpha.50' : 'transparent'}
                          _hover={{ bg: 'whiteAlpha.100' }}
                          _focus={{ bg: 'whiteAlpha.100' }}
                          onClick={() => {
                            if (!isEditing) {
                              selectAccount(account.id);
                              setIsAccountMenuOpen(false);
                            }
                          }}
                          closeOnSelect={false}
                        >
                          <HStack spacing={3} w="full">
                            <Box w={4} flexShrink={0}>
                              {isSelected && <CheckIcon color="cyan.400" boxSize={3} />}
                            </Box>
                            <VStack align="start" spacing={0} flex={1}>
                              {isEditing ? (
                                <HStack spacing={2}>
                                  <Input
                                    size="sm"
                                    value={editingName}
                                    onChange={(e) => setEditingName(e.target.value)}
                                    onClick={(e) => e.stopPropagation()}
                                    onKeyDown={(e) => {
                                      if (e.key === 'Enter') {
                                        renameAccount(account.address, editingName);
                                        setEditingAccountId(null);
                                        toast({
                                          title: 'Renamed',
                                          status: 'success',
                                          duration: 2000,
                                        });
                                      } else if (e.key === 'Escape') {
                                        setEditingAccountId(null);
                                      }
                                    }}
                                    autoFocus
                                    bg="#0a0a0a"
                                    borderColor="#3a3a3a"
                                  />
                                  <Box
                                    p={1}
                                    cursor="pointer"
                                    color="cyan.400"
                                    _hover={{ color: 'white' }}
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      renameAccount(account.address, editingName);
                                      setEditingAccountId(null);
                                      toast({
                                        title: 'Renamed',
                                        status: 'success',
                                        duration: 2000,
                                      });
                                    }}
                                  >
                                    <CheckIcon boxSize={3} />
                                  </Box>
                                </HStack>
                              ) : (
                                <HStack spacing={2}>
                                  <Text fontWeight="medium" fontSize="sm">
                                    {account.name}
                                  </Text>
                                  <Box
                                    p={1}
                                    cursor="pointer"
                                    color="gray.500"
                                    _hover={{ color: 'white' }}
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      setEditingAccountId(account.id);
                                      setEditingName(account.name);
                                    }}
                                  >
                                    <EditIcon boxSize={3} />
                                  </Box>
                                </HStack>
                              )}
                              <Text fontSize="xs" color="gray.500" fontFamily="mono">
                                {formatAddress(accountAddr)}
                              </Text>
                            </VStack>
                            {/* Copy address button */}
                            <Box
                              p={1}
                              borderRadius="md"
                              cursor="pointer"
                              color="gray.500"
                              _hover={{ color: 'white' }}
                              onMouseDown={(e) => {
                                e.preventDefault();
                                e.stopPropagation();
                              }}
                              onClick={(e) => {
                                e.preventDefault();
                                e.stopPropagation();
                                navigator.clipboard.writeText(accountAddr);
                                toast({
                                  title: 'Address copied',
                                  status: 'success',
                                  duration: 2000,
                                });
                              }}
                            >
                              <CopyIcon boxSize={3} />
                            </Box>
                          </HStack>
                        </MenuItem>
                      );
                    })}
                  </>
                )}
              </MenuList>
            </Menu>
          </Box>

          <Divider borderColor="#2a2a2a" />

          {/* Network Selector */}
          <Box>
            <HStack justify="space-between" align="center" mb={2}>
              <HStack spacing={2}>
                <Text color="gray.400" fontWeight="medium">
                  Network
                </Text>
                <IconButton
                  aria-label="Manage networks"
                  icon={<AddIcon />}
                  size="xs"
                  variant="ghost"
                  color="gray.500"
                  _hover={{ color: 'cyan.400', bg: 'whiteAlpha.100' }}
                  onClick={onNetworkManagerOpen}
                />
              </HStack>
            </HStack>
            <Tabs
              size="sm"
              variant="soft-rounded"
              index={networkTab}
              onChange={handleNetworkTabChange}
              mb={3}
            >
              <TabList
                bg="#141414"
                borderRadius="full"
                p={0.5}
                overflowX="auto"
                flexWrap="nowrap"
                maxW="100%"
                css={{
                  scrollbarWidth: 'thin',
                  '&::-webkit-scrollbar': { height: '3px' },
                  '&::-webkit-scrollbar-thumb': {
                    background: '#3a3a3a',
                    borderRadius: '2px',
                  },
                }}
              >
                <Tab
                  fontSize="xs"
                  px={2}
                  py={1}
                  borderRadius="full"
                  color="gray.500"
                  flexShrink={0}
                  _selected={{ bg: '#2a2a2a', color: 'white' }}
                >
                  All
                </Tab>
                <Tab
                  fontSize="xs"
                  px={2}
                  py={1}
                  borderRadius="full"
                  color="gray.500"
                  flexShrink={0}
                  _selected={{ bg: 'purple.600', color: 'white' }}
                >
                  Cosmos
                </Tab>
                <Tab
                  fontSize="xs"
                  px={2}
                  py={1}
                  borderRadius="full"
                  color="gray.500"
                  flexShrink={0}
                  _selected={{ bg: 'orange.600', color: 'white' }}
                >
                  UTXO
                </Tab>
                <Tab
                  fontSize="xs"
                  px={2}
                  py={1}
                  borderRadius="full"
                  color="gray.500"
                  flexShrink={0}
                  _selected={{ bg: 'blue.600', color: 'white' }}
                >
                  EVM
                </Tab>
                <Tab
                  fontSize="xs"
                  px={2}
                  py={1}
                  borderRadius="full"
                  color="gray.500"
                  flexShrink={0}
                  _selected={{ bg: 'green.600', color: 'white' }}
                >
                  SVM
                </Tab>
                <Tab
                  fontSize="xs"
                  px={2}
                  py={1}
                  borderRadius="full"
                  color="gray.500"
                  flexShrink={0}
                  _selected={{ bg: 'teal.600', color: 'white' }}
                >
                  Gno
                </Tab>
                <Tab
                  fontSize="xs"
                  px={2}
                  py={1}
                  borderRadius="full"
                  color="gray.500"
                  flexShrink={0}
                  _selected={{ bg: 'cyan.700', color: 'white' }}
                >
                  Ed25519
                </Tab>
              </TabList>
            </Tabs>
            <Box position="relative">
              {/* Fade gradient on right edge */}
              <Box
                position="absolute"
                right={0}
                top={0}
                bottom={0}
                w="40px"
                bg="linear-gradient(to right, transparent, #0a0a0a)"
                pointerEvents="none"
                zIndex={1}
              />
              <Box
                overflowX="auto"
                overflowY="hidden"
                maxH="88px"
                pb={4}
                pr={10}
                css={{
                  '&::-webkit-scrollbar': {
                    height: '4px',
                  },
                  '&::-webkit-scrollbar-track': {
                    background: '#1a1a1a',
                    borderRadius: '2px',
                  },
                  '&::-webkit-scrollbar-thumb': {
                    background: '#3a3a3a',
                    borderRadius: '2px',
                  },
                  '&::-webkit-scrollbar-thumb:hover': {
                    background: '#4a4a4a',
                  },
                }}
              >
                <Box
                  display="grid"
                  gridTemplateRows="repeat(2, 1fr)"
                  gridAutoFlow="column"
                  gridAutoColumns="max-content"
                  gap={2}
                  minW="max-content"
                >
                  {enabledUIChains
                    .filter((network) => {
                      // Filter based on selected tab
                      if (networkTab === 0) return true; // All: show all
                      if (networkTab === 1) return network.type === 'cosmos'; // Cosmos only
                      if (networkTab === 2) return network.type === 'bitcoin'; // UTXO only
                      if (networkTab === 3) return network.type === 'evm'; // EVM only
                      if (networkTab === 4) return network.type === 'svm'; // SVM only
                      if (networkTab === 5) return network.type === 'tm2'; // Gno.land / tm2
                      if (networkTab === 6) return network.type === 'ed25519';
                      return true;
                    })
                    .map((network) => {
                      const isActive = selectedChainId === network.id;
                      const isBitcoin = network.type === 'bitcoin';
                      const isEvm = network.type === 'evm';
                      const isSvm = network.type === 'svm';
                      const isTm2 = network.type === 'tm2';
                      const isEd25519 = network.type === 'ed25519';
                      const borderActiveColor = isBitcoin
                        ? 'orange.500'
                        : isEvm
                          ? 'blue.500'
                          : isSvm
                            ? 'green.500'
                            : isTm2
                              ? 'teal.500'
                              : isEd25519
                                ? 'cyan.600'
                                : 'cyan.500';
                      const borderHoverColor = isBitcoin
                        ? 'orange.400'
                        : isEvm
                          ? 'blue.400'
                          : isSvm
                            ? 'green.400'
                            : isTm2
                              ? 'teal.400'
                              : isEd25519
                                ? 'cyan.500'
                                : 'cyan.400';
                      return (
                        <Button
                          key={network.id}
                          size="sm"
                          variant="outline"
                          bg={isActive ? '#141414' : 'transparent'}
                          color={isActive ? 'white' : 'gray.400'}
                          borderColor={isActive ? borderActiveColor : '#3a3a3a'}
                          borderWidth={isActive ? '2px' : '1px'}
                          borderRadius="xl"
                          opacity={isActive ? 1 : 0.8}
                          whiteSpace="nowrap"
                          _hover={{
                            opacity: 1,
                            borderColor: isActive ? borderHoverColor : '#4a4a4a',
                            color: 'white',
                          }}
                          onClick={() => selectChain(network.id)}
                        >
                          <Text>{network.name}</Text>
                        </Button>
                      );
                    })}
                </Box>
              </Box>
            </Box>
          </Box>

          {/* Quick Actions */}
          <Box>
            <Text color="gray.400" fontWeight="medium" mb={3} mr={2} display={'inline-flex'}>
              Quick Actions
            </Text>
            <Menu>
              <MenuButton
                as={IconButton}
                icon={<AddIcon />}
                size="xs"
                variant="ghost"
                color="gray.500"
                borderColor="#3a3a3a"
                borderRadius="xl"
                _hover={{ color: 'cyan.400', bg: 'whiteAlpha.100' }}
                aria-label="More Quick Actions"
              />
              <MenuList bg="#1a1a1a" borderColor="#2a2a2a" minW="180px">
                <MenuItem
                  bg="transparent"
                  _hover={{ bg: 'whiteAlpha.100' }}
                  as="a"
                  href={getExplorerUrl()}
                  target="_blank"
                  isDisabled={
                    !explorerAccountUrl ||
                    !chainAddress ||
                    chainAddress === 'Loading...' ||
                    chainAddress === 'Deriving address...'
                  }
                >
                  <HStack justify="space-between" w="full">
                    <Text>Explorer</Text>
                    <ExternalLinkIcon boxSize={3} color="gray.500" />
                  </HStack>
                </MenuItem>

                {/* Cosmos-specific menu items */}
                {isCosmosSelected && (
                  <>
                    {selectedChainId === 'beezee-1' ? (
                      <MenuItem
                        bg="transparent"
                        _hover={{ bg: 'whiteAlpha.100' }}
                        onClick={onNavigateToGovernance}
                      >
                        Governance
                      </MenuItem>
                    ) : (
                      <MenuItem
                        bg="transparent"
                        _hover={{ bg: 'whiteAlpha.100' }}
                        as="a"
                        href={
                          getAdvertisedCosmosGovernanceUrl(selectedChainId) ??
                          'https://www.mintscan.io/osmosis/proposals'
                        }
                        target="_blank"
                      >
                        <HStack justify="space-between" w="full">
                          <Text>Governance</Text>
                          <ExternalLinkIcon boxSize={3} color="gray.500" />
                        </HStack>
                      </MenuItem>
                    )}
                    {selectedChainId === 'beezee-1' ? (
                      <MenuItem
                        bg="transparent"
                        _hover={{ bg: 'whiteAlpha.100' }}
                        onClick={onNavigateToStakeHub}
                      >
                        Stake
                      </MenuItem>
                    ) : (
                      <MenuItem
                        bg="transparent"
                        _hover={{ bg: 'whiteAlpha.100' }}
                        onClick={onNavigateToStaking}
                      >
                        Stake{' '}
                        {selectedChainId === 'atomone-1'
                          ? 'ATONE'
                          : selectedChainId === 'cosmoshub-4'
                            ? 'ATOM'
                            : 'OSMO'}
                      </MenuItem>
                    )}
                    {selectedChainId === 'beezee-1' && (
                      <MenuItem
                        bg="transparent"
                        _hover={{ bg: 'whiteAlpha.100' }}
                        onClick={onNavigateToEarn}
                      >
                        Offers
                      </MenuItem>
                    )}
                  </>
                )}

                {/* Bitcoin-specific menu items */}
                {isBitcoinSelected && (
                  <>
                    <MenuItem
                      bg="transparent"
                      _hover={{ bg: 'whiteAlpha.100' }}
                      as="a"
                      href={
                        selectedChainId === 'bitcoin-mainnet'
                          ? 'https://mempool.space'
                          : selectedChainId === 'bitcoin-testnet'
                            ? 'https://mempool.space/testnet'
                            : selectedChainId === 'litecoin-mainnet'
                              ? 'https://litecoinspace.org'
                              : selectedChainId === 'dogecoin-mainnet'
                                ? 'https://www.oklink.com/dogecoin'
                                : 'https://mempool.space'
                      }
                      target="_blank"
                    >
                      <HStack justify="space-between" w="full">
                        <Text>Mempool</Text>
                        <ExternalLinkIcon boxSize={3} color="gray.500" />
                      </HStack>
                    </MenuItem>
                    <MenuItem
                      bg="transparent"
                      _hover={{ bg: 'whiteAlpha.100' }}
                      as="a"
                      href={
                        selectedChainId === 'bitcoin-mainnet'
                          ? 'https://mempool.space/tx/push'
                          : selectedChainId === 'bitcoin-testnet'
                            ? 'https://mempool.space/testnet/tx/push'
                            : undefined
                      }
                      target="_blank"
                      isDisabled={!selectedChainId.startsWith('bitcoin')}
                    >
                      <HStack justify="space-between" w="full">
                        <Text>Broadcast TX</Text>
                        <ExternalLinkIcon boxSize={3} color="gray.500" />
                      </HStack>
                    </MenuItem>
                  </>
                )}

                {/* EVM-specific menu items */}
                {isEvmSelected && (
                  <>
                    <MenuItem
                      bg="transparent"
                      _hover={{ bg: 'whiteAlpha.100' }}
                      as="a"
                      href={
                        selectedChainId === 'eth-mainnet'
                          ? 'https://etherscan.io/gastracker'
                          : selectedChainId === 'base-mainnet'
                            ? 'https://basescan.org/gastracker'
                            : selectedChainId === 'polygon-mainnet'
                              ? 'https://polygonscan.com/gastracker'
                              : selectedChainId === 'arbitrum-mainnet'
                                ? 'https://arbiscan.io/gastracker'
                                : 'https://etherscan.io/gastracker'
                      }
                      target="_blank"
                    >
                      <HStack justify="space-between" w="full">
                        <Text>Gas Tracker</Text>
                        <ExternalLinkIcon boxSize={3} color="gray.500" />
                      </HStack>
                    </MenuItem>
                    <MenuItem bg="transparent" _hover={{ bg: 'whiteAlpha.100' }} isDisabled>
                      <Text color="gray.500">Token Management (coming soon)</Text>
                    </MenuItem>
                  </>
                )}
              </MenuList>
            </Menu>
            <VStack spacing={2} align="stretch">
              <HStack spacing={2}>
                <Button
                  size="sm"
                  variant="outline"
                  borderColor="#3a3a3a"
                  borderRadius="xl"
                  flex={0.5}
                  onClick={onSendOpen}
                >
                  Send
                </Button>
                {/* Swap available on BeeZee and Osmosis */}
                {isCosmosSelected && (
                  <Button
                    size="sm"
                    variant="outline"
                    borderColor="#3a3a3a"
                    borderRadius="xl"
                    flex={0.5}
                    onClick={onSwapOpen}
                    display={
                      selectedChainId !== 'beezee-1' && selectedChainId !== 'osmosis-1'
                        ? 'none'
                        : 'block'
                    }
                  >
                    Swap
                  </Button>
                )}
                {selectedChainId === 'beezee-1' && (
                  <Button
                    size="sm"
                    variant="outline"
                    borderColor="#3a3a3a"
                    borderRadius="xl"
                    flex={0.5}
                    onClick={onNavigateToGovernance}
                  >
                    Governance
                  </Button>
                )}
              </HStack>
            </VStack>
          </Box>

          {/* Balances Section */}
          <Box>
            <HStack justify="space-between" mb={3}>
              <HStack spacing={2}>
                <Text color="gray.400" fontWeight="medium">
                  Balances
                </Text>
                <IconButton
                  aria-label="Refresh balances"
                  icon={<RepeatIcon />}
                  size="xs"
                  variant="ghost"
                  color="gray.500"
                  _hover={{ color: 'cyan.400' }}
                  onClick={loadBalance}
                  isLoading={loading}
                />
              </HStack>
              <HStack spacing={2}>
                <Text color="gray.500" fontSize="xs">
                  Show zero
                </Text>
                <Switch
                  size="sm"
                  isChecked={showZeroBalances}
                  onChange={(e) => setShowZeroBalances(e.target.checked)}
                  colorScheme="cyan"
                />
              </HStack>
            </HStack>
            <VStack spacing={3} align="stretch">
              {loading ? (
                <VStack spacing={2} py={4}>
                  <Spinner size="sm" color="cyan.400" />
                  <Text color="gray.500" textAlign="center" fontSize="sm">
                    {loadingStatus.message || 'Loading...'}
                  </Text>
                  {loadingStatus.endpointAttempt && loadingStatus.endpointAttempt > 1 && (
                    <Text color="gray.600" textAlign="center" fontSize="xs">
                      Finding reliable endpoint ({loadingStatus.endpointAttempt}/
                      {loadingStatus.totalEndpoints})
                    </Text>
                  )}
                </VStack>
              ) : (
                (() => {
                  // Build a map of balances from chain
                  const balanceMap = new Map<string, string>();
                  if (balance) {
                    balance.forEach((b) => balanceMap.set(b.denom, b.amount));
                  }

                  // Create full asset list with balances from chain registry
                  const assetsWithBalances = chainAssets.map((asset) => ({
                    denom: asset.denom,
                    amount: balanceMap.get(asset.denom) || '0',
                  }));

                  // Also include any tokens from balance that aren't in registry
                  if (balance) {
                    balance.forEach((b) => {
                      if (!chainAssets.find((a) => a.denom === b.denom)) {
                        assetsWithBalances.push({ denom: b.denom, amount: b.amount });
                      }
                    });
                  }

                  // Sort assets: native first, VDL → CTL → FMC → GGE (if beezee), then by balance
                  // Get native denom from chain assets (first asset is always native)
                  const nativeDenom =
                    chainAssets.length > 0
                      ? chainAssets[0].denom
                      : selectedChainId === 'beezee-1'
                        ? 'ubze'
                        : selectedChainId === 'atomone-1'
                          ? 'uatone'
                          : selectedChainId.startsWith('bitcoin')
                            ? 'sat'
                            : 'wei';

                  const sortedAssets = [...assetsWithBalances].sort((a, b) => {
                    const aBalance = parseInt(a.amount);
                    const bBalance = parseInt(b.amount);
                    const aHasBalance = aBalance > 0;
                    const bHasBalance = bBalance > 0;

                    // Native asset with balance comes first
                    if (a.denom === nativeDenom && aHasBalance) return -1;
                    if (b.denom === nativeDenom && bHasBalance) return 1;

                    // VDL → CTL → FMC → GGE with balance (only for beezee)
                    if (selectedChainId === 'beezee-1') {
                      if (a.denom === VDL_DENOM && aHasBalance) return -1;
                      if (b.denom === VDL_DENOM && bHasBalance) return 1;
                      if (a.denom === CTL_DENOM && aHasBalance) return -1;
                      if (b.denom === CTL_DENOM && bHasBalance) return 1;
                      if (a.denom === FMC_DENOM && aHasBalance) return -1;
                      if (b.denom === FMC_DENOM && bHasBalance) return 1;
                      if (a.denom === GGE_DENOM && aHasBalance) return -1;
                      if (b.denom === GGE_DENOM && bHasBalance) return 1;
                    }

                    // Assets with balance come before zero balance
                    if (aHasBalance && !bHasBalance) return -1;
                    if (!aHasBalance && bHasBalance) return 1;

                    // Sort by balance amount (descending) for assets with balance
                    if (aHasBalance && bHasBalance) {
                      return bBalance - aBalance;
                    }

                    return 0;
                  });

                  // Filter based on toggle - but always show native asset
                  const displayAssets = showZeroBalances
                    ? sortedAssets
                    : sortedAssets.filter((a) => parseInt(a.amount) > 0 || a.denom === nativeDenom);

                  if (displayAssets.length === 0) {
                    return (
                      <Text color="gray.500" textAlign="center" py={4}>
                        {showZeroBalances ? 'No tokens configured' : 'No tokens with balance'}
                      </Text>
                    );
                  }

                  return displayAssets.map((b) => {
                    const config = getTokenConfig(b.denom);
                    const amount = parseInt(b.amount) / Math.pow(10, config.decimals);
                    const usdValue = amount * config.priceUsd;
                    const isUpdating = updatingTokens.has(b.denom);
                    const isZeroBalance = parseInt(b.amount) === 0;
                    const isEditingToken = editingTokenDenom === b.denom;
                    const tokenDisplayName =
                      config.isUnknownIbc && !config.hasCustomName
                        ? truncateMiddle(config.name)
                        : config.name;
                    const hasIbcConnections =
                      isCosmosSelected && ibcConnections.length > 0 && !isZeroBalance;

                    // Find the asset in chainAssets for IBC modal
                    const registryAsset = chainAssets.find((a) => a.denom === b.denom);

                    return (
                      <Box
                        key={b.denom}
                        bg="#141414"
                        borderRadius="xl"
                        p={4}
                        position="relative"
                        opacity={isUpdating ? 0.7 : isZeroBalance ? 0.5 : 1}
                        transition="opacity 0.2s"
                      >
                        <HStack justify="space-between">
                          <VStack align="start" spacing={0}>
                            <HStack spacing={2}>
                              <Text fontWeight="semibold">{config.symbol}</Text>
                              {isEditingToken ? (
                                <HStack spacing={1}>
                                  <Input
                                    size="xs"
                                    value={editingTokenName}
                                    onChange={(e) => setEditingTokenName(e.target.value)}
                                    placeholder="Custom token name"
                                    bg="#1c1c1c"
                                    borderColor="#303030"
                                    w="180px"
                                    autoFocus
                                    onKeyDown={async (e) => {
                                      if (e.key === 'Enter') {
                                        try {
                                          await persistCustomAssetName(b.denom, editingTokenName);
                                          setEditingTokenDenom(null);
                                          setEditingTokenName('');
                                          toast({
                                            title: 'Token name updated',
                                            status: 'success',
                                            duration: 2000,
                                          });
                                        } catch (error) {
                                          console.error('Failed to save custom token name:', error);
                                          toast({
                                            title: 'Failed to save token name',
                                            status: 'error',
                                            duration: 2000,
                                          });
                                        }
                                      } else if (e.key === 'Escape') {
                                        setEditingTokenDenom(null);
                                        setEditingTokenName('');
                                      }
                                    }}
                                  />
                                  <IconButton
                                    aria-label="Save token name"
                                    icon={<CheckIcon />}
                                    size="xs"
                                    variant="ghost"
                                    colorScheme="green"
                                    onClick={async () => {
                                      try {
                                        await persistCustomAssetName(b.denom, editingTokenName);
                                        setEditingTokenDenom(null);
                                        setEditingTokenName('');
                                        toast({
                                          title: 'Token name updated',
                                          status: 'success',
                                          duration: 2000,
                                        });
                                      } catch (error) {
                                        console.error('Failed to save custom token name:', error);
                                        toast({
                                          title: 'Failed to save token name',
                                          status: 'error',
                                          duration: 2000,
                                        });
                                      }
                                    }}
                                  />
                                </HStack>
                              ) : (
                                <HStack spacing={1}>
                                  <Tooltip
                                    label={config.name}
                                    isDisabled={tokenDisplayName === config.name}
                                    placement="top-start"
                                  >
                                    <Text color="gray.500" fontSize="sm">
                                      {tokenDisplayName}
                                    </Text>
                                  </Tooltip>
                                  {config.isUnknownIbc && (
                                    <IconButton
                                      aria-label="Rename unknown IBC asset"
                                      icon={<EditIcon boxSize={3} />}
                                      size="xs"
                                      variant="ghost"
                                      color="gray.500"
                                      _hover={{ color: 'white', bg: 'whiteAlpha.100' }}
                                      onClick={() => {
                                        setEditingTokenDenom(b.denom);
                                        setEditingTokenName(
                                          config.hasCustomName ? config.name : ''
                                        );
                                      }}
                                    />
                                  )}
                                </HStack>
                              )}
                              {isUpdating && <Spinner size="xs" color="cyan.400" />}
                            </HStack>
                            <Text
                              fontSize="lg"
                              fontWeight="medium"
                              color={isZeroBalance ? 'gray.600' : 'white'}
                            >
                              {amount < 0.001 && amount > 0
                                ? amount.toFixed(6)
                                : amount.toLocaleString(undefined, {
                                    minimumFractionDigits: 3,
                                    maximumFractionDigits: 6,
                                  })}
                            </Text>
                          </VStack>
                          <HStack spacing={3}>
                            {/* IBC Transfer Button */}
                            {hasIbcConnections && registryAsset && (
                              <Tooltip label="IBC Transfer" placement="top">
                                <Box
                                  as="button"
                                  p={1.25}
                                  borderRadius="md"
                                  bg="purple.900"
                                  color="purple.300"
                                  _hover={{ bg: 'purple.800', color: 'purple.200' }}
                                  onClick={() => {
                                    setSelectedIbcAsset({
                                      asset: registryAsset,
                                      balance: b.amount,
                                    });
                                    onIBCOpen();
                                  }}
                                  cursor="pointer"
                                  transition="all 0.2s"
                                  display={'inline-flex'}
                                >
                                  <ChevronLeftIcon />
                                  <Text fontSize={'xs'}>IBC</Text>
                                  <ChevronRightIcon />
                                </Box>
                              </Tooltip>
                            )}
                            <VStack align="end" spacing={0}>
                              <Text color={isZeroBalance ? 'gray.600' : 'gray.400'} fontSize="sm">
                                ${usdValue.toFixed(3)}
                              </Text>
                              {isUpdating && (
                                <Text color="cyan.400" fontSize="xs">
                                  updating...
                                </Text>
                              )}
                            </VStack>
                          </HStack>
                        </HStack>
                      </Box>
                    );
                  });
                })()
              )}
            </VStack>
          </Box>
        </VStack>
      </Box>

      {/* Floating Settings Button */}
      <Button
        position="sticky"
        bottom={4}
        right={4}
        alignSelf="flex-end"
        mr={4}
        mb={4}
        size="sm"
        bg="#1a1a1a"
        color="gray.400"
        border="1px solid"
        borderColor="#2a2a2a"
        _hover={{ bg: '#222222', color: 'white', borderColor: '#3a3a3a' }}
        borderRadius="lg"
        fontSize="xs"
        fontWeight="normal"
        onClick={onNavigateToSettings}
      >
        Settings
      </Button>

      {/* Send Modal */}
      <SendModal
        isOpen={isSendOpen}
        onClose={onSendClose}
        chainId={selectedChainId}
        chainConfig={selectedChainConfig}
        networkType={selectedNetworkType}
        bitcoinAddress={bitcoinAddress}
        evmAddress={evmAddress}
        svmAddress={svmAddress}
        ed25519Address={ed25519Address}
      />

      {/* Swap Modal */}
      <SwapModal
        isOpen={isSwapOpen}
        onClose={onSwapClose}
        chainId={selectedChainId}
        chainConfig={selectedChainConfig}
        onSwapSuccess={handleSwapSuccess}
      />

      {/* Network Manager Modal */}
      <NetworkManagerModal
        isOpen={isNetworkManagerOpen}
        onClose={onNetworkManagerClose}
        onNetworkChange={() => {
          // Force re-render when networks change
          loadPreferences();
        }}
      />

      {/* IBC Transfer Modal */}
      {selectedIbcAsset && (
        <IBCTransferModal
          isOpen={isIBCOpen}
          onClose={() => {
            onIBCClose();
            setSelectedIbcAsset(null);
          }}
          sourceChainId={selectedChainId}
          asset={selectedIbcAsset.asset}
          balance={selectedIbcAsset.balance}
          onSuccess={() => {
            // Refresh balance after successful transfer
            loadBalance();
          }}
        />
      )}
    </Box>
  );
};

export default Dashboard;
