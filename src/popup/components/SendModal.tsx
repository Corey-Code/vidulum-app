import React, { useState, useEffect } from 'react';
import {
  Modal,
  ModalOverlay,
  ModalContent,
  ModalHeader,
  ModalBody,
  ModalFooter,
  ModalCloseButton,
  Button,
  VStack,
  HStack,
  Text,
  Input,
  InputGroup,
  InputRightElement,
  FormControl,
  FormLabel,
  FormHelperText,
  useToast,
  Divider,
  Box,
  Menu,
  MenuButton,
  MenuList,
  MenuItem,
  Spinner,
  Badge,
} from '@chakra-ui/react';
import { ChevronDownIcon } from '@chakra-ui/icons';
import { useWalletStore } from '@/store/walletStore';
import { demoTxHash, isDemoSession, spendDemo } from '@/lib/demo/session';
import { useChainStore } from '@/store/chainStore';
import { ChainInfo } from '@/types/wallet';
import { fetchChainAssets, RegistryAsset, parseBeeZeeLPToken } from '@/lib/assets/chainRegistry';
import { simulateSendFee, FeeEstimate } from '@/lib/cosmos/fees';
import { isValidBitcoinAddress, resolveUtxoAddressStyle } from '@/lib/crypto/bitcoin';
import { getBitcoinClient, createSendTransaction, btcToSats } from '@/lib/bitcoin';
import { isValidEvmAddress } from '@/lib/crypto/evm';
import { getEvmClient, formatEther } from '@/lib/evm/client';
import { estimateTm2SendFee, isValidTm2Address, sendTm2Tokens } from '@/lib/tm2';
import { estimateSolanaSendFee, sendSolTokens } from '@/lib/solana';
import { isValidSolanaAddress } from '@/lib/crypto/solana';
import { estimateEd25519SendFee, sendEd25519Tokens } from '@/lib/ed25519';
import { isValidVyrionAddress } from '@/lib/crypto/ed25519';
import { NetworkType, networkRegistry } from '@/lib/networks';
import type { SendFlow } from '@/types/flows';

interface SendModalProps {
  isOpen: boolean;
  onClose: () => void;
  chainId: string;
  chainConfig?: ChainInfo;
  onSuccess?: () => void;
  networkType?: NetworkType;
  bitcoinAddress?: string;
  evmAddress?: string;
  svmAddress?: string;
  ed25519Address?: string;
}

const SendModal: React.FC<SendModalProps> = ({
  isOpen,
  onClose,
  chainId,
  chainConfig,
  onSuccess,
  networkType = 'cosmos',
  bitcoinAddress = '',
  evmAddress = '',
  svmAddress = '',
  ed25519Address = '',
}) => {
  const { selectedAccount, sendTokens, getAddressForChain, utxoAddressStyle } = useWalletStore();
  const { getBalance, fetchBalance } = useChainStore();

  const [recipient, setRecipient] = useState('');
  const [amount, setAmount] = useState('');
  const [memo, setMemo] = useState('');
  const [flow, setFlow] = useState<SendFlow>({ step: 'loading_assets' });
  const [selectedDenom, setSelectedDenom] = useState<string>('');
  const [registryAssets, setRegistryAssets] = useState<RegistryAsset[]>([]);
  const [estimatedFee, setEstimatedFee] = useState<FeeEstimate | null>(null);
  const [isSweepAll, setIsSweepAll] = useState(false);

  // Legacy view flags derived from SendFlow (busy folded into step)
  const loadingAssets = flow.step === 'loading_assets';
  const step: 'input' | 'confirm' =
    flow.step === 'confirm' || flow.step === 'sending' ? 'confirm' : 'input';
  const loading = flow.step === 'sending';
  const simulatingFee = flow.step === 'input' && flow.busy === 'fee';
  const calculatingMax = flow.step === 'input' && flow.busy === 'max';

  const toast = useToast();

  const isBitcoin = networkType === 'bitcoin';
  const isEvm = networkType === 'evm';
  const isTm2 = networkType === 'tm2';
  const isSvm = networkType === 'svm';
  const isEd25519 = networkType === 'ed25519';
  const networkConfig = networkRegistry.get(chainId);
  const addressPrefix =
    chainConfig?.bech32Config.bech32PrefixAccAddr ||
    (networkConfig?.type === 'tm2' ? networkConfig.bech32Prefix : undefined) ||
    'bze';

  // Get network-specific address placeholder
  const getAddressPlaceholder = (): string => {
    if (isEvm) return '0x...';
    if (isSvm) return 'Base58 address (e.g. 7EqQd...)';
    if (isEd25519) return 'V...';
    if (isTm2) return `${addressPrefix}1...`;
    if (!isBitcoin) return `${addressPrefix}1...`; // Cosmos

    // UTXO chains - check address type from network config
    if (networkConfig?.type === 'bitcoin') {
      const btcConfig = networkConfig;
      const style = utxoAddressStyle[chainId] ?? 'vidulum';
      const { addressType } = resolveUtxoAddressStyle(btcConfig.addressType, style);
      switch (addressType) {
        case 'p2wpkh': // Native SegWit (bc1..., ltc1...)
          return btcConfig.addressPrefix?.bech32
            ? `${btcConfig.addressPrefix.bech32}1...`
            : 'bc1...';
        case 'transparent': // Zcash-style (t1...)
          return 't1...';
        case 'p2pkh': // Legacy (1..., R..., L...)
          // Map pubKeyHash to first character
          const pubKeyHash = btcConfig.addressPrefix?.pubKeyHash;
          if (typeof pubKeyHash === 'number') {
            if (pubKeyHash === 0x00) return '1...'; // Bitcoin
            if (pubKeyHash === 0x30) return 'L...'; // Litecoin
            if (pubKeyHash === 0x3c) return 'R...'; // Ravencoin
          }
          return '1...';
        case 'p2sh-p2wpkh': // Nested SegWit (3..., M...)
          return '3...';
        default:
          return 'bc1...';
      }
    }
    return 'bc1...';
  };

  const addressPlaceholder = getAddressPlaceholder();
  const nativeSymbol =
    networkConfig?.symbol ||
    (isBitcoin
      ? 'BTC'
      : isEvm
        ? 'ETH'
        : isSvm
          ? 'SOL'
          : isTm2
            ? 'GNOT'
            : isEd25519
              ? 'VYRN'
              : 'BZE');
  const nativeDecimals =
    networkConfig?.decimals ||
    (isBitcoin || isEd25519 ? 8 : isEvm ? 18 : isSvm ? 9 : 6);

  // Get the correct address for this chain
  const chainAddress = isBitcoin
    ? bitcoinAddress
    : isEvm
      ? evmAddress
      : isSvm
        ? svmAddress
        : isEd25519
          ? ed25519Address
          : getAddressForChain(addressPrefix) || '';

  // Get current balance for this chain
  const balance = chainAddress ? getBalance(chainId, chainAddress) : undefined;

  // Fetch assets from chain registry
  useEffect(() => {
    const loadAssets = async () => {
      setFlow({ step: 'loading_assets' });
      try {
        const assets = await fetchChainAssets(chainId);
        setRegistryAssets(assets);
      } catch (error) {
        console.error('Failed to fetch chain registry assets:', error);
        setRegistryAssets([]);
      } finally {
        setFlow({ step: 'input' });
      }
    };
    if (isOpen) {
      loadAssets();
    }
  }, [chainId, isOpen]);

  // Fetch Bitcoin/UTXO fee estimates when Bitcoin network is selected
  useEffect(() => {
    if (isBitcoin && isOpen) {
      const fetchFees = async () => {
        try {
          // Esplora (BTC/LTC test/main) and BSV WhatsOnChain adapter expose fee estimates.
          if (
            chainId === 'bitcoin-mainnet' ||
            chainId === 'bitcoin-testnet' ||
            chainId === 'bsv-mainnet'
          ) {
            const client = getBitcoinClient(chainId);
            const fees = await client.getFeeEstimates();
            const feeAmount = fees.halfHourFee * 140;
            setEstimatedFee({
              amount: String(feeAmount),
              denom: nativeSymbol.toLowerCase(),
              formatted: `~${(feeAmount / Math.pow(10, nativeDecimals)).toFixed(
                8
              )} ${nativeSymbol}`,
            });
          } else {
            // For other UTXO chains, use a reasonable default
            const defaultFee = 10000; // 0.0001 of native token
            setEstimatedFee({
              amount: String(defaultFee),
              denom: nativeSymbol.toLowerCase(),
              formatted: `~${(defaultFee / Math.pow(10, nativeDecimals)).toFixed(
                8
              )} ${nativeSymbol}`,
            });
          }
        } catch (error) {
          console.warn('Failed to fetch UTXO fees:', error);
          // Set a reasonable default fee
          const defaultFee = 10000;
          setEstimatedFee({
            amount: String(defaultFee),
            denom: nativeSymbol.toLowerCase(),
            formatted: `~${(defaultFee / Math.pow(10, nativeDecimals)).toFixed(8)} ${nativeSymbol}`,
          });
        }
      };
      fetchFees();
    }
  }, [isBitcoin, isOpen, chainId, nativeSymbol, nativeDecimals]);

  // Fetch EVM gas price when EVM network is selected
  useEffect(() => {
    if (isEvm && isOpen) {
      const fetchGasPrice = async () => {
        try {
          const client = getEvmClient(chainId);
          const feeData = await client.getFeeData();
          // Estimate for 21000 gas (simple transfer)
          const estimatedGasCost = feeData.gasPrice * 21000n;
          setEstimatedFee({
            amount: estimatedGasCost.toString(),
            denom: 'wei',
            formatted: `~${formatEther(estimatedGasCost)} ${nativeSymbol}`,
          });
        } catch (error) {
          console.warn('Failed to fetch EVM gas price:', error);
          // Set a reasonable default
          setEstimatedFee({
            amount: '21000000000000', // ~0.000021 ETH
            denom: 'wei',
            formatted: `~0.000021 ${nativeSymbol}`,
          });
        }
      };
      fetchGasPrice();
    }
  }, [isEvm, isOpen, chainId, nativeSymbol]);

  // Estimate tm2 (Gno.land) fee in ugnot when the modal opens
  useEffect(() => {
    if (!isTm2 || !isOpen) return;

    let cancelled = false;
    const loadFee = async () => {
      setFlow({ step: 'input', busy: 'fee' });
      try {
        const estimate = await estimateTm2SendFee(chainId);
        if (!cancelled) {
          setEstimatedFee({
            amount: estimate.amount,
            denom: estimate.denom,
            formatted: estimate.formatted,
          });
        }
      } catch {
        if (!cancelled && !estimatedFee) {
          setEstimatedFee({
            amount: '100000',
            denom: 'ugnot',
            formatted: '~0.1000 GNOT',
          });
        }
      } finally {
        if (!cancelled) setFlow({ step: 'input' });
      }
    };
    loadFee();
    return () => {
      cancelled = true;
    };
  }, [isTm2, isOpen, chainId]);

  // Estimate Solana transfer fee (signature fee in SOL/lamports)
  useEffect(() => {
    if (!isSvm || !isOpen) return;
    const estimate = estimateSolanaSendFee(chainId);
    setEstimatedFee({
      amount: estimate.amount,
      denom: estimate.denom,
      formatted: estimate.formatted,
    });
  }, [isSvm, isOpen, chainId]);

  // Estimate Vyrion transfer fee
  useEffect(() => {
    if (!isEd25519 || !isOpen) return;
    let cancelled = false;
    const loadFee = async () => {
      setFlow({ step: 'input', busy: 'fee' });
      try {
        const estimate = await estimateEd25519SendFee(chainId);
        if (!cancelled) {
          setEstimatedFee({
            amount: estimate.amount,
            denom: estimate.denom,
            formatted: estimate.formatted,
          });
        }
      } catch {
        if (!cancelled && !estimatedFee) {
          setEstimatedFee({
            amount: '1490',
            denom: 'vyrn',
            formatted: '~0.00001490 VYRN',
          });
        }
      } finally {
        if (!cancelled) setFlow({ step: 'input' });
      }
    };
    loadFee();
    return () => {
      cancelled = true;
    };
  }, [isEd25519, isOpen, chainId]);

  // Simulate fee when form fields change (Cosmos only)
  useEffect(() => {
    // Skip for Bitcoin, EVM, tm2, SVM, and Ed25519 (dedicated fee estimates above)
    if (isBitcoin || isEvm || isTm2 || isSvm || isEd25519) return;

    const simulateFee = async () => {
      if (!chainConfig?.rest || !chainAddress || !recipient || !amount || !selectedDenom) {
        return;
      }

      // Validate recipient address
      if (!recipient.startsWith(addressPrefix) || recipient.length < 39) {
        return;
      }

      // Validate amount
      const amountNum = parseFloat(amount);
      if (isNaN(amountNum) || amountNum <= 0) {
        return;
      }

      // Get selected account's pubkey
      if (!selectedAccount?.pubKey) {
        return;
      }

      setFlow({ step: 'input', busy: 'fee' });
      try {
        const selectedToken = getTokenConfig(selectedDenom);
        const amountInSmallestUnit = Math.floor(
          amountNum * Math.pow(10, selectedToken.decimals)
        ).toString();

        const simResult = await simulateSendFee(
          chainConfig.rest,
          chainAddress,
          recipient,
          amountInSmallestUnit,
          selectedDenom,
          selectedAccount.pubKey,
          {
            feeDenom: chainConfig.feeCurrencies?.[0]?.coinMinimalDenom || 'ubze',
            gasPrice: parseFloat(networkRegistry.getCosmos(chainId)?.gasPrice || '0.01'),
            feeDecimals: chainConfig.feeCurrencies?.[0]?.coinDecimals || 6,
            feeSymbol: chainConfig.feeCurrencies?.[0]?.coinDenom || 'BZE',
            minGas: 100000,
            gasMultiplier: 1.3,
          }
        );

        setEstimatedFee(simResult.fee);
      } catch (error) {
        // Keep previous estimate or set higher default (150k gas * 0.01 = 1500 ubze)
        if (!estimatedFee) {
          setEstimatedFee({
            amount: '1500',
            denom: 'ubze',
            formatted: '0.001500 BZE',
          });
        }
      } finally {
        setFlow({ step: 'input' });
      }
    };

    // Debounce the simulation
    const debounceTimer = setTimeout(simulateFee, 500);
    return () => clearTimeout(debounceTimer);
  }, [
    isBitcoin,
    isEvm,
    isTm2,
    isSvm,
    chainConfig?.rest,
    chainAddress,
    recipient,
    amount,
    selectedDenom,
    selectedAccount?.pubKey,
    addressPrefix,
  ]);

  // Get token config from registry
  const getTokenConfig = (denom: string) => {
    const registryAsset = registryAssets.find((a) => a.denom === denom);
    if (registryAsset) {
      return {
        symbol: registryAsset.symbol,
        name: registryAsset.name,
        decimals: registryAsset.decimals,
      };
    }
    // Check for BeeZee LP tokens
    const beeZeeLP = parseBeeZeeLPToken(denom);
    if (beeZeeLP) {
      return {
        symbol: beeZeeLP.symbol,
        name: beeZeeLP.name,
        decimals: 6,
      };
    }
    // Fallback for unknown tokens
    return {
      symbol: denom.startsWith('ibc/') ? 'IBC' : denom.slice(0, 6).toUpperCase(),
      name: denom.startsWith('ibc/') ? 'IBC Token' : denom,
      decimals: 6,
    };
  };

  // For Bitcoin/UTXO and EVM, always show native asset even with 0 balance
  // For Cosmos, filter to only show tokens with balance > 0
  const tokensWithBalance = (() => {
    if (isBitcoin) {
      // UTXO chains always show native asset
      // Get the native denom from registry assets
      const nativeDenom =
        registryAssets.length > 0 ? registryAssets[0].denom : nativeSymbol.toLowerCase();
      const nativeBalance = balance?.find((b) => b.denom === nativeDenom || b.denom === 'sat');
      return [{ denom: nativeDenom, amount: nativeBalance?.amount || '0' }];
    }
    if (isEvm) {
      // EVM chains always show native asset
      const nativeDenom = registryAssets.length > 0 ? registryAssets[0].denom : 'wei';
      const nativeBalance = balance?.find((b) => b.denom === nativeDenom || b.denom === 'wei');
      return [{ denom: nativeDenom, amount: nativeBalance?.amount || '0' }];
    }
    if (isTm2) {
      const nativeDenom = registryAssets.length > 0 ? registryAssets[0].denom : 'ugnot';
      const nativeBalance = balance?.find((b) => b.denom === nativeDenom);
      return [{ denom: nativeDenom, amount: nativeBalance?.amount || '0' }];
    }
    if (isSvm) {
      const nativeDenom = registryAssets.length > 0 ? registryAssets[0].denom : 'lamports';
      const nativeBalance = balance?.find(
        (b) => b.denom === nativeDenom || b.denom === 'lamports'
      );
      return [{ denom: nativeDenom, amount: nativeBalance?.amount || '0' }];
    }
    if (isEd25519) {
      const nativeDenom = registryAssets.length > 0 ? registryAssets[0].denom : 'vyrn';
      const nativeBalance = balance?.find(
        (b) => b.denom === nativeDenom || b.denom === 'vyrn'
      );
      return [{ denom: nativeDenom, amount: nativeBalance?.amount || '0' }];
    }
    // Cosmos: filter to tokens with balance > 0
    return balance?.filter((b) => parseInt(b.amount) > 0) || [];
  })();

  // Get selected token info
  const selectedToken = getTokenConfig(selectedDenom);
  const selectedBalance = tokensWithBalance.find((b) => b.denom === selectedDenom);
  const availableBalance = selectedBalance
    ? parseInt(selectedBalance.amount) / Math.pow(10, selectedToken.decimals)
    : 0;

  // Reset form when modal opens/closes
  useEffect(() => {
    if (!isOpen) {
      setRecipient('');
      setAmount('');
      setMemo('');
      setFlow({ step: 'input' });
      setSelectedDenom('');
      setIsSweepAll(false);
    }
  }, [isOpen]);

  // Reset selected denom when network changes to prevent stale asset selection
  useEffect(() => {
    setSelectedDenom('');
    setIsSweepAll(false);
  }, [chainId]);

  // Auto-select native token for Bitcoin/EVM/SVM/tm2, or first token with balance for Cosmos
  useEffect(() => {
    if (
      !selectedDenom ||
      selectedDenom === 'sat' ||
      selectedDenom === 'wei' ||
      selectedDenom === 'lamports'
    ) {
      if (isBitcoin || isEvm || isTm2 || isSvm || isEd25519) {
        // Use first registry asset denom for UTXO/EVM/tm2/SVM/Ed25519 chains
        if (registryAssets.length > 0) {
          setSelectedDenom(registryAssets[0].denom);
        } else if (tokensWithBalance.length > 0) {
          setSelectedDenom(tokensWithBalance[0].denom);
        }
      } else if (tokensWithBalance.length > 0) {
        setSelectedDenom(tokensWithBalance[0].denom);
      }
    }
  }, [tokensWithBalance, selectedDenom, isBitcoin, isEvm, isTm2, isSvm, isEd25519, registryAssets]);

  const validateAddress = (address: string): boolean => {
    if (isDemoSession() && address.trim().length > 0) return true;
    if (isBitcoin) {
      const network = chainId === 'bitcoin-mainnet' ? 'mainnet' : 'testnet';
      return isValidBitcoinAddress(address, network);
    }
    if (isEvm) {
      return isValidEvmAddress(address);
    }
    if (isSvm) {
      return isValidSolanaAddress(address);
    }
    if (isTm2) {
      return isValidTm2Address(address, addressPrefix);
    }
    if (isEd25519) {
      const version =
        networkConfig?.type === 'ed25519' ? networkConfig.addrVersion : 70;
      return isValidVyrionAddress(address, version);
    }
    return address.startsWith(addressPrefix) && address.length >= 39;
  };

  const handleMaxAmount = async () => {
    // Prevent concurrent executions
    if (calculatingMax) return;

    if (isBitcoin) {
      // For Bitcoin sweep, we'll use the sweepAll mode which calculates exact fee at send time
      // based on actual UTXO count. Fetch UTXOs to display accurate fee estimate in UI.
      // Improved fee estimation based on review feedback:
      // https://github.com/Corey-Code/vidulum-app/pull/52#discussion_r2756997417
      const balanceInSats = Math.floor(availableBalance * Math.pow(10, nativeDecimals));

      if (balanceInSats <= 0) {
        setAmount('0');
        setIsSweepAll(false);
        return;
      }

      // Helper function to calculate and set max amount
      const calculateAndSetMaxAmount = (vbytes: number) => {
        // Extract fee rate from estimated fee
        // The estimatedFee.amount represents the total fee in satoshis for a baseline transaction
        // of ~140 vbytes (1 SegWit P2WPKH input + 2 P2WPKH outputs + overhead). We divide by 140
        // to derive the sats/vbyte rate, which we then apply to our actual transaction size.
        // Keep fractional rates (BSV is 0.1 sat/byte). Math.ceil would round that to 1.
        const feeRate = estimatedFee ? Number(estimatedFee.amount) / 140 : 10; // sats/vbyte
        const feeInSats = Math.ceil(feeRate * vbytes);

        // Show estimated max (actual sweep will send everything minus exact fee)
        const maxSats = Math.max(0, balanceInSats - feeInSats);
        const maxAmount = maxSats / Math.pow(10, nativeDecimals);
        setAmount(maxAmount.toFixed(8));
        setIsSweepAll(true); // Enable sweep mode for exact max
      };

      setFlow({ step: 'input', busy: 'max' });
      try {
        // Fetch actual UTXOs to calculate accurate fee estimate for UI display
        const client = getBitcoinClient(chainId);
        const utxos = await client.getConfirmedUTXOs(chainAddress);
        const utxoCount = utxos.length;

        // Determine if network supports SegWit for accurate size calculation
        const btcNetwork = networkRegistry.getBitcoin(chainId);
        const style = utxoAddressStyle[chainId] ?? 'vidulum';
        const resolved = btcNetwork
          ? resolveUtxoAddressStyle(btcNetwork.addressType, style)
          : { addressType: btcNetwork?.addressType };
        const isSegWit =
          resolved.addressType === 'p2wpkh' || resolved.addressType === 'p2sh-p2wpkh';

        // Calculate estimated transaction size based on actual UTXO count
        // For SegWit P2WPKH: ~68 vbytes per input + ~31 vbytes for output + 11 vbytes overhead
        // For legacy P2PKH: ~148 vbytes per input + ~34 vbytes for output + 10 vbytes overhead
        const inputSize = isSegWit ? 68 : 148;
        const outputSize = isSegWit ? 31 : 34;
        const overhead = isSegWit ? 11 : 10;
        const estimatedVbytes = overhead + utxoCount * inputSize + outputSize;

        calculateAndSetMaxAmount(estimatedVbytes);
      } catch (error) {
        console.warn(
          'Failed to fetch UTXOs for accurate fee calculation, using conservative single-input estimate instead:',
          error
        );
        // Fallback to single input estimate if UTXO fetch fails
        const estimatedVbytes = 110; // Conservative single SegWit input estimate
        calculateAndSetMaxAmount(estimatedVbytes);
      } finally {
        setFlow({ step: 'input' });
      }
      return;
    }

    if (isEvm) {
      // For EVM, subtract estimated gas from balance (no buffer for max)
      const feeInWei = estimatedFee ? BigInt(estimatedFee.amount) : 21000000000000n;
      const balanceInWei = BigInt(Math.floor(availableBalance * Math.pow(10, nativeDecimals)));
      const maxWei = balanceInWei > feeInWei ? balanceInWei - feeInWei : 0n;
      const maxAmount = Number(maxWei) / Math.pow(10, nativeDecimals);
      setAmount(maxAmount.toFixed(8));
      return;
    }

    if (isTm2) {
      const feeDenom = networkRegistry.getTm2(chainId)?.feeDenom || 'ugnot';
      const feeReserve = estimatedFee
        ? parseInt(estimatedFee.amount) / Math.pow(10, nativeDecimals)
        : 0.1;
      const maxAmount =
        selectedDenom === feeDenom ? Math.max(0, availableBalance - feeReserve) : availableBalance;
      setAmount(maxAmount.toFixed(6));
      return;
    }

    if (isSvm) {
      const feeReserve = estimatedFee
        ? parseInt(estimatedFee.amount) / Math.pow(10, nativeDecimals)
        : 0.000005;
      const maxAmount = Math.max(0, availableBalance - feeReserve);
      setAmount(maxAmount.toFixed(9));
      return;
    }

    if (isEd25519) {
      const feeReserve = estimatedFee
        ? parseInt(estimatedFee.amount) / Math.pow(10, nativeDecimals)
        : 0.0000149;
      const maxAmount = Math.max(0, availableBalance - feeReserve);
      setAmount(maxAmount.toFixed(8));
      return;
    }

    // Cosmos: Leave some for fees if sending native token
    const feeDenom = chainConfig?.feeCurrencies[0]?.coinMinimalDenom || 'ubze';
    // Use estimated fee or default to 0.001 (1000 ubze)
    const feeReserve = estimatedFee ? parseInt(estimatedFee.amount) / 1_000_000 : 0.001;
    const maxAmount =
      selectedDenom === feeDenom ? Math.max(0, availableBalance - feeReserve) : availableBalance;
    setAmount(maxAmount.toFixed(6));
  };

  const handleContinue = () => {
    if (!selectedDenom) {
      toast({
        title: 'Select a token',
        status: 'error',
        duration: 3000,
      });
      return;
    }

    if (!recipient) {
      toast({
        title: 'Recipient address required',
        status: 'error',
        duration: 3000,
      });
      return;
    }

    if (!validateAddress(recipient)) {
      toast({
        title: 'Invalid recipient address',
        description: isBitcoin
          ? 'Enter a valid Bitcoin address'
          : isEvm
            ? 'Enter a valid Ethereum address (0x...)'
            : isSvm
              ? 'Enter a valid Solana base58 address'
              : isEd25519
                ? 'Enter a valid Vyrion address (V…)'
                : `Address must start with "${addressPrefix}"`,
        status: 'error',
        duration: 3000,
      });
      return;
    }

    if (!amount || parseFloat(amount) <= 0) {
      toast({
        title: 'Invalid amount',
        status: 'error',
        duration: 3000,
      });
      return;
    }

    // Check if user has enough for amount + fees
    if (isBitcoin || isEvm || isTm2 || isSvm || isEd25519) {
      const amountValue = parseFloat(amount);
      const feeValue = estimatedFee
        ? parseInt(estimatedFee.amount) / Math.pow(10, nativeDecimals)
        : isTm2
          ? 0.1
          : isSvm
            ? 0.000005
            : isEd25519
              ? 0.0000149
              : 0.0001;
      const totalNeeded = amountValue + feeValue;
      const precision = isSvm ? 9 : 8;

      if (totalNeeded > availableBalance) {
        toast({
          title: 'Insufficient balance',
          description: `Need ${totalNeeded.toFixed(precision)} ${nativeSymbol} (amount + fee), but only have ${availableBalance.toFixed(precision)} ${nativeSymbol}`,
          status: 'error',
          duration: 5000,
        });
        return;
      }
    } else if (parseFloat(amount) > availableBalance) {
      toast({
        title: 'Insufficient balance',
        status: 'error',
        duration: 3000,
      });
      return;
    }

    setFlow({ step: 'confirm' });
  };

  const handleSend = async () => {
    if (!chainAddress) return;

    setFlow({ step: 'sending' });
    try {
      if (isDemoSession()) {
        const hash = demoTxHash();
        if (selectedToken && amount) {
          const smallest = Math.floor(
            parseFloat(amount) * Math.pow(10, selectedToken.decimals)
          ).toString();
          if (/^\d+$/.test(smallest)) spendDemo(chainId, selectedDenom, smallest);
        }
        toast({
          title: 'Transaction sent!',
          description: `Demo only. TX: ${hash.slice(0, 16)}...`,
          status: 'success',
          duration: 5000,
        });
        await fetchBalance(chainId, chainAddress);
        onSuccess?.();
        onClose();
        return;
      }

      if (isBitcoin) {
        // UTXO transaction signing and sending
        const btcNetwork = networkRegistry.getBitcoin(chainId);
        if (!btcNetwork) {
          throw new Error(`Network configuration not found for ${chainId}`);
        }

        // Get keyring to access private key
        const { keyring, lock } = useWalletStore.getState();
        if (!keyring) {
          throw new Error('Wallet not initialized');
        }

        // Check if mnemonic is available for key derivation
        if (!keyring.hasMnemonic()) {
          // Session was restored but mnemonic is not available
          // User needs to unlock again with password to enable signing
          toast({
            title: 'Re-authentication Required',
            description:
              'Please lock and unlock your wallet to enable Bitcoin transaction signing.',
            status: 'warning',
            duration: 7000,
          });
          // Lock the wallet to force re-unlock
          await lock();
          onClose();
          return;
        }

        const utxoStyle = utxoAddressStyle[chainId] ?? 'vidulum';
        const accountIndex = selectedAccount?.accountIndex ?? 0;
        const privateKey = await keyring.getBitcoinPrivateKey(chainId, accountIndex, utxoStyle);
        const publicKey = await keyring.getBitcoinPublicKey(chainId, accountIndex, utxoStyle);

        if (!privateKey || !publicKey || privateKey.length === 0 || publicKey.length === 0) {
          throw new Error('Failed to derive Bitcoin keys. Please try unlocking your wallet again.');
        }

        // Get UTXOs and fee estimates
        const client = getBitcoinClient(chainId);
        const [utxos, feeEstimates] = await Promise.all([
          client.getUTXOs(chainAddress),
          client.getFeeEstimates(),
        ]);

        // Convert amount to satoshis
        const amountSats = btcToSats(parseFloat(amount));

        // Use half-hour fee by default (balanced speed/cost)
        const feeRate = feeEstimates.halfHourFee;

        // Build and sign transaction
        // Use sweep mode if user clicked MAX to send entire balance
        const signedTx = await createSendTransaction(
          utxos,
          recipient,
          amountSats,
          feeRate,
          privateKey,
          publicKey,
          chainAddress, // Use sender address as change address
          btcNetwork,
          { sweepAll: isSweepAll }
        );

        // Broadcast transaction
        const txid = await client.broadcastTransaction(signedTx.txHex);

        toast({
          title: 'Transaction sent!',
          description: `TX: ${txid.slice(0, 16)}...`,
          status: 'success',
          duration: 5000,
        });

        // Refresh balance
        await fetchBalance(chainId, chainAddress);

        onSuccess?.();
        onClose();
        return;
      }

      if (isEvm) {
        // EVM sending - show coming soon message for now
        // Full implementation requires transaction signing
        toast({
          title: `${nativeSymbol} Sending`,
          description: `EVM transaction signing is coming soon. Your address is ready to receive ${nativeSymbol}.`,
          status: 'info',
          duration: 5000,
        });
        onClose();
        return;
      }

      if (isTm2) {
        const { keyring, lock } = useWalletStore.getState();
        if (!keyring) {
          throw new Error('Wallet not initialized');
        }
        if (!keyring.hasMnemonic()) {
          toast({
            title: 'Re-authentication Required',
            description:
              'Please lock and unlock your wallet to enable Gno.land transaction signing.',
            status: 'warning',
            duration: 7000,
          });
          await lock();
          onClose();
          return;
        }

        const amountInSmallestUnit = Math.floor(
          parseFloat(amount) * Math.pow(10, selectedToken.decimals)
        ).toString();

        const gasFee = estimatedFee
          ? `${estimatedFee.amount}${estimatedFee.denom}`
          : undefined;

        const txHash = await sendTm2Tokens({
          mnemonic: keyring.getMnemonic(),
          accountIndex: selectedAccount?.accountIndex ?? 0,
          networkId: chainId,
          toAddress: recipient,
          amount: amountInSmallestUnit,
          denom: selectedDenom,
          memo,
          gasFee,
        });

        toast({
          title: 'Transaction sent!',
          description: `TX: ${txHash.slice(0, 16)}...`,
          status: 'success',
          duration: 5000,
        });

        await fetchBalance(chainId, chainAddress);
        onSuccess?.();
        onClose();
        return;
      }

      if (isSvm) {
        const { keyring, lock } = useWalletStore.getState();
        if (!keyring) {
          throw new Error('Wallet not initialized');
        }
        if (!keyring.hasMnemonic()) {
          toast({
            title: 'Re-authentication Required',
            description:
              'Please lock and unlock your wallet to enable Solana transaction signing.',
            status: 'warning',
            duration: 7000,
          });
          await lock();
          onClose();
          return;
        }

        const privateKey = await keyring.getSvmPrivateKey(
          chainId,
          selectedAccount?.accountIndex ?? 0
        );
        if (!privateKey || privateKey.length === 0) {
          throw new Error(
            'Failed to derive Solana keys. Please try unlocking your wallet again.'
          );
        }

        const amountInLamports = Math.floor(
          parseFloat(amount) * Math.pow(10, selectedToken.decimals)
        ).toString();

        const txHash = await sendSolTokens({
          privateKey,
          networkId: chainId,
          toAddress: recipient,
          lamports: amountInLamports,
        });

        toast({
          title: 'Transaction sent!',
          description: `TX: ${txHash.slice(0, 16)}...`,
          status: 'success',
          duration: 5000,
        });

        await fetchBalance(chainId, chainAddress);
        onSuccess?.();
        onClose();
        return;
      }

      if (isEd25519) {
        const { keyring, lock } = useWalletStore.getState();
        if (!keyring) {
          throw new Error('Wallet not initialized');
        }
        if (!keyring.hasMnemonic()) {
          toast({
            title: 'Re-authentication Required',
            description:
              'Please lock and unlock your wallet to enable Vyrion transaction signing.',
            status: 'warning',
            duration: 7000,
          });
          await lock();
          onClose();
          return;
        }

        const accountIndex = selectedAccount?.accountIndex ?? 0;
        const privateKey = await keyring.getEd25519PrivateKey(chainId, accountIndex);
        const publicKey = await keyring.getEd25519PublicKey(chainId, accountIndex);
        if (!privateKey || privateKey.length === 0 || !publicKey || publicKey.length === 0) {
          throw new Error(
            'Failed to derive Vyrion keys. Please try unlocking your wallet again.'
          );
        }

        const amountInUnits = Math.floor(
          parseFloat(amount) * Math.pow(10, selectedToken.decimals)
        ).toString();

        const txHash = await sendEd25519Tokens({
          privateKey,
          publicKey,
          networkId: chainId,
          toAddress: recipient,
          amount: amountInUnits,
          fee: estimatedFee?.amount,
          memo: memo || undefined,
        });

        toast({
          title: 'Transaction sent!',
          description: `TX: ${txHash.slice(0, 16)}...`,
          status: 'success',
          duration: 5000,
        });

        await fetchBalance(chainId, chainAddress);
        onSuccess?.();
        onClose();
        return;
      }

      // Convert amount to smallest unit
      const amountInSmallestUnit = Math.floor(
        parseFloat(amount) * Math.pow(10, selectedToken.decimals)
      ).toString();

      const txHash = await sendTokens(
        chainId,
        chainAddress,
        recipient,
        amountInSmallestUnit,
        selectedDenom,
        memo
      );

      toast({
        title: 'Transaction sent!',
        description: `TX: ${txHash.slice(0, 16)}...`,
        status: 'success',
        duration: 5000,
      });

      // Refresh balance
      await fetchBalance(chainId, chainAddress);

      onSuccess?.();
      onClose();
    } catch (error) {
      console.error('Send error:', error);
      toast({
        title: 'Transaction failed',
        description: error instanceof Error ? error.message : 'Unknown error',
        status: 'error',
        duration: 5000,
      });
    } finally {
      setFlow({ step: 'confirm' });
    }
  };

  const feeToken = chainConfig?.feeCurrencies[0];
  const feeDisplay = isBitcoin
    ? estimatedFee?.formatted || `~0.0001 ${nativeSymbol}`
    : isEvm
      ? estimatedFee?.formatted || `~0.0001 ${nativeSymbol}`
      : isSvm
        ? estimatedFee?.formatted || `~0.000005 ${nativeSymbol} (5000 lamports)`
        : isTm2
          ? estimatedFee?.formatted || `~0.1000 ${nativeSymbol}`
          : isEd25519
            ? estimatedFee?.formatted || `~0.00001490 ${nativeSymbol}`
            : estimatedFee?.formatted || `~0.001 ${feeToken?.coinDenom || 'BZE'}`;

  return (
    <Modal isOpen={isOpen} onClose={onClose} isCentered size="md">
      <ModalOverlay bg="blackAlpha.700" />
      <ModalContent
        bg="#0a0a0a"
        color="white"
        mx={4}
        borderRadius="2xl"
        border="1px"
        borderColor="#2a2a2a"
      >
        <ModalHeader>
          <HStack spacing={2}>
            <Text>{step === 'input' ? 'Send' : 'Confirm Transaction'}</Text>
            {isBitcoin && (
              <Badge colorScheme="orange" fontSize="xs">
                {nativeSymbol}
              </Badge>
            )}
            {isEvm && (
              <Badge colorScheme="blue" fontSize="xs">
                {nativeSymbol}
              </Badge>
            )}
            {isSvm && (
              <Badge colorScheme="purple" fontSize="xs">
                {nativeSymbol}
              </Badge>
            )}
            {isEd25519 && (
              <Badge colorScheme="cyan" fontSize="xs">
                {nativeSymbol}
              </Badge>
            )}
          </HStack>
        </ModalHeader>
        <ModalCloseButton color="gray.500" _hover={{ color: 'white' }} />

        <ModalBody>
          {loadingAssets ? (
            <VStack py={8}>
              <Spinner size="lg" color="cyan.400" />
              <Text color="gray.500">Loading assets...</Text>
            </VStack>
          ) : step === 'input' ? (
            <VStack spacing={4} align="stretch">
              {/* Asset Selector */}
              <FormControl>
                <FormLabel fontSize="sm" color="gray.400">
                  Asset
                </FormLabel>
                <Menu>
                  <MenuButton
                    as={Button}
                    rightIcon={<ChevronDownIcon />}
                    w="full"
                    bg="#141414"
                    border="none"
                    borderRadius="xl"
                    _hover={{ bg: '#1a1a1a' }}
                    _active={{ bg: '#1a1a1a' }}
                    textAlign="left"
                    fontWeight="normal"
                  >
                    {selectedDenom ? (
                      <HStack justify="space-between" w="full">
                        <Text>{selectedToken.symbol}</Text>
                        <Text color="gray.500" fontSize="sm">
                          {availableBalance < 0.001 && availableBalance > 0
                            ? availableBalance.toFixed(6)
                            : availableBalance.toFixed(3)}{' '}
                          available
                        </Text>
                      </HStack>
                    ) : (
                      <Text color="gray.500">Select token</Text>
                    )}
                  </MenuButton>
                  <MenuList bg="#141414" borderColor="#2a2a2a" borderRadius="xl">
                    {tokensWithBalance.length > 0 ? (
                      tokensWithBalance.map((b) => {
                        const config = getTokenConfig(b.denom);
                        const tokenAmount = parseInt(b.amount) / Math.pow(10, config.decimals);
                        return (
                          <MenuItem
                            key={b.denom}
                            bg="transparent"
                            _hover={{ bg: 'whiteAlpha.100' }}
                            onClick={() => setSelectedDenom(b.denom)}
                          >
                            <HStack justify="space-between" w="full">
                              <VStack align="start" spacing={0}>
                                <Text fontWeight="medium">{config.symbol}</Text>
                                <Text fontSize="xs" color="gray.500">
                                  {config.name}
                                </Text>
                              </VStack>
                              <Text color="gray.400">
                                {tokenAmount < 0.001 && tokenAmount > 0
                                  ? tokenAmount.toFixed(6)
                                  : tokenAmount.toFixed(3)}
                              </Text>
                            </HStack>
                          </MenuItem>
                        );
                      })
                    ) : (
                      <MenuItem bg="transparent" isDisabled>
                        <Text color="gray.500">No tokens with balance</Text>
                      </MenuItem>
                    )}
                  </MenuList>
                </Menu>
              </FormControl>

              {/* Recipient */}
              <FormControl>
                <FormLabel fontSize="sm" color="gray.400">
                  Recipient Address
                </FormLabel>
                <Input
                  placeholder={addressPlaceholder}
                  value={recipient}
                  onChange={(e) => setRecipient(e.target.value)}
                  fontFamily="mono"
                  fontSize="sm"
                  bg="#141414"
                  border="none"
                  borderRadius="xl"
                  _placeholder={{ color: 'gray.600' }}
                  _focus={{
                    ring: 2,
                    ringColor: isBitcoin
                      ? 'orange.400'
                      : isEvm
                        ? 'blue.400'
                        : isSvm
                          ? 'purple.400'
                          : 'cyan.400',
                  }}
                />
                {isSvm && (
                  <FormHelperText fontSize="xs" color="gray.600">
                    Solana addresses are base58-encoded public keys
                  </FormHelperText>
                )}
                {isEd25519 && (
                  <FormHelperText fontSize="xs" color="gray.600">
                    Vyrion addresses start with V (Base58Check)
                  </FormHelperText>
                )}
              </FormControl>

              {/* Amount */}
              <FormControl>
                <FormLabel fontSize="sm" color="gray.400">
                  Amount
                </FormLabel>
                <InputGroup>
                  <Input
                    type="number"
                    placeholder="0.00"
                    value={amount}
                    onChange={(e) => {
                      setAmount(e.target.value);
                      // Clear sweep mode if user manually edits amount
                      if (isSweepAll) setIsSweepAll(false);
                    }}
                    step={isSvm ? '0.000000001' : '0.000001'}
                    bg="#141414"
                    border="none"
                    borderRadius="xl"
                    _placeholder={{ color: 'gray.600' }}
                    _focus={{
                      ring: 2,
                      ringColor: isSvm ? 'purple.400' : 'cyan.400',
                    }}
                  />
                  <InputRightElement width="auto" pr={2}>
                    <HStack spacing={1}>
                      <Button
                        size="xs"
                        variant="ghost"
                        color={isSvm ? 'purple.400' : 'cyan.400'}
                        _hover={{ color: isSvm ? 'purple.300' : 'cyan.300' }}
                        onClick={handleMaxAmount}
                      >
                        MAX
                      </Button>
                      <Text fontSize="sm" color="gray.500">
                        {selectedToken.symbol}
                      </Text>
                    </HStack>
                  </InputRightElement>
                </InputGroup>
              </FormControl>

              {/* Memo (optional) - Cosmos / tm2 only */}
              {!isBitcoin && !isEvm && !isSvm && (
                <FormControl>
                  <FormLabel fontSize="sm" color="gray.400">
                    Memo (optional)
                  </FormLabel>
                  <Input
                    placeholder="Optional message"
                    value={memo}
                    onChange={(e) => setMemo(e.target.value)}
                    bg="#141414"
                    border="none"
                    borderRadius="xl"
                    _placeholder={{ color: 'gray.600' }}
                    _focus={{ ring: 2, ringColor: 'cyan.400' }}
                  />
                  <FormHelperText fontSize="xs" color="gray.600">
                    Some exchanges require a memo
                  </FormHelperText>
                </FormControl>
              )}

              {/* Estimated Fee */}
              <Box p={3} bg="#141414" borderRadius="xl">
                <HStack justify="space-between">
                  <Text fontSize="sm" color="gray.500">
                    Estimated Fee
                  </Text>
                  <HStack spacing={2}>
                    {simulatingFee && <Spinner size="xs" color="cyan.400" />}
                    <Text fontSize="sm">{feeDisplay}</Text>
                  </HStack>
                </HStack>
              </Box>
            </VStack>
          ) : (
            <VStack spacing={4} align="stretch">
              {/* Transaction Summary */}
              <Box p={4} bg="#141414" borderRadius="xl">
                <VStack spacing={3} align="stretch">
                  <HStack justify="space-between">
                    <Text fontSize="sm" color="gray.500">
                      From
                    </Text>
                    <Text fontSize="sm" fontFamily="mono">
                      {chainAddress.slice(0, 12)}...
                      {chainAddress.slice(-6)}
                    </Text>
                  </HStack>

                  <HStack justify="space-between">
                    <Text fontSize="sm" color="gray.500">
                      To
                    </Text>
                    <Text fontSize="sm" fontFamily="mono">
                      {recipient.slice(0, 12)}...{recipient.slice(-6)}
                    </Text>
                  </HStack>

                  <Divider borderColor="#2a2a2a" />

                  <HStack justify="space-between">
                    <Text fontSize="sm" color="gray.500">
                      Amount
                    </Text>
                    <Text
                      fontSize="lg"
                      fontWeight="bold"
                      color={
                        isBitcoin
                          ? 'orange.400'
                          : isEvm
                            ? 'blue.400'
                            : isSvm
                              ? 'purple.400'
                              : 'cyan.400'
                      }
                    >
                      {amount} {selectedToken.symbol}
                    </Text>
                  </HStack>

                  {memo && (
                    <HStack justify="space-between">
                      <Text fontSize="sm" color="gray.500">
                        Memo
                      </Text>
                      <Text fontSize="sm">{memo}</Text>
                    </HStack>
                  )}

                  <Divider borderColor="#2a2a2a" />

                  <HStack justify="space-between">
                    <Text fontSize="sm" color="gray.500">
                      Network Fee
                    </Text>
                    <Text fontSize="sm">{feeDisplay}</Text>
                  </HStack>
                </VStack>
              </Box>

              <Text fontSize="xs" color="gray.600" textAlign="center">
                Review all details before confirming
              </Text>
            </VStack>
          )}
        </ModalBody>

        <ModalFooter>
          {step === 'input' ? (
            <HStack spacing={3} w="full">
              <Button
                variant="ghost"
                flex={1}
                onClick={onClose}
                color="gray.400"
                _hover={{ color: 'white', bg: 'whiteAlpha.100' }}
              >
                Cancel
              </Button>
              <Button
                bg={
                  isBitcoin
                    ? 'orange.500'
                    : isEvm
                      ? 'blue.500'
                      : isSvm
                        ? 'purple.500'
                        : 'cyan.500'
                }
                color="white"
                _hover={{
                  bg: isBitcoin
                    ? 'orange.600'
                    : isEvm
                      ? 'blue.600'
                      : isSvm
                        ? 'purple.600'
                        : 'cyan.600',
                }}
                flex={1}
                borderRadius="xl"
                onClick={handleContinue}
                isDisabled={!recipient || !amount || !selectedDenom}
              >
                Continue
              </Button>
            </HStack>
          ) : (
            <HStack spacing={3} w="full">
              <Button
                variant="ghost"
                flex={1}
                onClick={() => setFlow({ step: 'input' })}
                color="gray.400"
                _hover={{ color: 'white', bg: 'whiteAlpha.100' }}
              >
                Back
              </Button>
              <Button
                bg={
                  isBitcoin
                    ? 'orange.500'
                    : isEvm
                      ? 'blue.500'
                      : isSvm
                        ? 'purple.500'
                        : 'cyan.500'
                }
                color="white"
                _hover={{
                  bg: isBitcoin
                    ? 'orange.600'
                    : isEvm
                      ? 'blue.600'
                      : isSvm
                        ? 'purple.600'
                        : 'cyan.600',
                }}
                flex={1}
                borderRadius="xl"
                onClick={handleSend}
                isLoading={loading}
                loadingText="Sending..."
              >
                {isBitcoin || isEvm || isSvm || isEd25519
                  ? `Send ${nativeSymbol}`
                  : 'Confirm & Send'}
              </Button>
            </HStack>
          )}
        </ModalFooter>
      </ModalContent>
    </Modal>
  );
};

export default SendModal;
