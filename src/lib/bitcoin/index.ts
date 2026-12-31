/**
 * Bitcoin Module
 *
 * Re-exports all Bitcoin-related functionality.
 */

export {
  // Client
  BitcoinClient,
  getBitcoinClient,
  type UtxoChainClient,
  type UTXO,
  type BitcoinTransaction,
  type FeeEstimates,
  type AddressInfo,

  // Utilities
  calculateFee,
  estimateP2WPKHSize,
  selectUTXOs,
  satsToBTC,
  btcToSats,
} from './client';

export {
  BsvClient,
  getBsvClient,
  BSV_WHATSONCHAIN_BASE,
  BSV_DEFAULT_FEE_SAT_PER_BYTE,
} from './bsv-client';

export {
  // Transaction building and signing
  buildTransaction,
  createSendTransaction,
  estimateFee,
  createForkIdSighash,
  createBip143Sighash,
  computeForkIdSighash,
  SIGHASH_ALL_FORKID,
  type ForkIdSighashInput,
  type ForkIdSighashOutput,
  type ForkIdSighashParams,
  type TransactionInput,
  type TransactionOutput,
  type SignedTransaction,
  type BuildTransactionOptions,
} from './transaction';
