/**
 * Networks Module
 *
 * Central export point for all network-related functionality.
 */

// Types
export type {
  NetworkType,
  BaseNetworkConfig,
  CosmosNetworkConfig,
  BitcoinNetworkConfig,
  EvmNetworkConfig,
  SvmNetworkConfig,
  Tm2NetworkConfig,
  Ed25519NetworkConfig,
  NetworkConfig,
  EndpointHealth,
} from './types';

// Network configurations (manual overrides only - most come from auto-generated registries)
export { BEEZEE_TESTNET, COSMOS_NETWORKS } from './cosmos';

export {
  BITCOIN_MAINNET,
  BITCOIN_TESTNET,
  BITCOIN_NETWORKS,
  HTH_MAINNET,
  NOSO_MAINNET,
} from './bitcoin';

export { EVM_NETWORKS } from './evm';

// SVM (Solana) Networks
export {
  SVM_NETWORKS,
  SOLANA_MAINNET,
  SOLANA_DEVNET,
  SOLANA_TESTNET,
  ECLIPSE_MAINNET,
  getSvmNetworkById,
  getEnabledSvmNetworks,
} from './solana';

export {
  TM2_NETWORKS,
  GNOLAND_MAINNET,
  getTm2NetworkById,
  getEnabledTm2Networks,
} from './tm2';

export {
  ED25519_NETWORKS,
  VYRION_MAINNET,
  VYRION_PROVISIONAL_COIN_TYPE,
  VYRION_MAINNET_NETWORK_ID,
  VYRION_ADDR_VERSION,
  getEd25519NetworkById,
  getEnabledEd25519Networks,
} from './ed25519';

export {
  SUPPORTED_NETWORK_CATALOG,
  SUPPORTED_NETWORK_CATALOG_REVIEWED_AT,
  DEPRECATED_SVM_ENDPOINT_HOSTS,
  getSupportedNetworkFamilyLabel,
  getSupportedNetworkFamilySummary,
  getSupportedNetworksByFamily,
  formatCatalogReviewMonth,
  type SupportedNetworkFamily,
  type SupportedNetworkEntry,
} from './supported-catalog';

export {
  svmEndpointHaystack,
  usesDeprecatedSvmHost,
  filterPublicSvmRpcUrls,
  selectPublicSvmExplorer,
  type SvmExplorerCandidate,
} from './svm-endpoints';

export {
  DEPRECATED_UTXO_ENDPOINT_HOSTS,
  INCOMPATIBLE_UTXO_API_HOSTS,
  ESPLORA_UTXO_NETWORK_IDS,
  utxoEndpointHaystack,
  usesDeprecatedUtxoHost,
  usesIncompatibleUtxoApiHost,
} from './utxo-endpoints';

export {
  DEPRECATED_EVM_ENDPOINT_HOSTS,
  evmEndpointHaystack,
  usesDeprecatedEvmHost,
  filterPublicEvmRpcUrls,
  selectPublicEvmExplorer,
  type EvmExplorerCandidate,
} from './evm-endpoints';

export {
  DEPRECATED_COSMOS_ENDPOINT_HOSTS,
  cosmosEndpointHaystack,
  usesDeprecatedCosmosHost,
  filterPublicCosmosEndpoints,
  selectPublicCosmosExplorer,
  getAdvertisedCosmosGovernanceUrl,
  type CosmosExplorerCandidate,
} from './cosmos-endpoints';

export {
  COSMOS_REGISTRY_CHAINS,
  getChainByName,
  getChainById,
  getEnabledChains,
  type CosmosRegistryConfig,
} from './cosmos-registry';

// EVM Registry (auto-generated from ethereum-lists/chains)
export {
  EVM_REGISTRY_CHAINS,
  getEvmChainById,
  getEvmChainByShortName,
  getEvmChainByInternalId,
  getEnabledEvmChains,
  getMainnetEvmChains,
  getTestnetEvmChains,
  type EvmRegistryConfig,
} from './evm-registry';

// Registry and helpers
export {
  networkRegistry,
  getExplorerAccountUrl,
  getExplorerTxUrl,
  isCosmosNetwork,
  isBitcoinNetwork,
  isEvmNetwork,
  isSvmNetwork,
  isTm2Network,
  isEd25519Network,
  getUINetworks,
} from './registry';

// Failover utilities
export {
  fetchWithFailover,
  withFailover,
  getHealthyEndpoint,
  getSortedEndpoints,
  resetEndpointHealth,
  getEndpointHealthStatus,
  clearAllEndpointHealth,
  type FailoverConfig,
  type FailoverStatusCallback,
} from './failover';

// Chain Registry Clients (dynamic chain fetching)
export { chainRegistryClient } from './chain-registry-client';
export { evmRegistryClient } from './evm-registry-client';
