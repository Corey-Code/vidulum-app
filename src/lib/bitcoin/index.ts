/**
 * Bitcoin Module
 *
 * Re-exports all Bitcoin-related functionality.
 */

export {
  // Client
  BitcoinClient,
  getBitcoinClient,
  type UtxoApiClient,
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
  HthClient,
  getHthClient,
  isHthNetworkId,
  HTH_NETWORK_ID,
  HTH_INDEXER_BASE_URL,
  hthToSats,
} from './hth-client';

export {
  // Transaction building and signing
  buildTransaction,
  createSendTransaction,
  estimateFee,
  type TransactionInput,
  type TransactionOutput,
  type SignedTransaction,
  type BuildTransactionOptions,
} from './transaction';
