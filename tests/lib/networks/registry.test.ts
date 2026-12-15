/**
 * Network Registry Tests
 *
 * Tests for network configuration and registry functionality
 */

import {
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
  BITCOIN_MAINNET,
  SOLANA_MAINNET,
  SOLANA_DEVNET,
  GNOLAND_MAINNET,
  VYRION_MAINNET,
  getSvmNetworkById,
  getEnabledSvmNetworks,
  getTm2NetworkById,
  getEnabledTm2Networks,
  getEd25519NetworkById,
  getEnabledEd25519Networks,
} from '@/lib/networks';

describe('Network Registry', () => {
  describe('networkRegistry', () => {
    it('should have registered Cosmos networks', () => {
      const cosmos = networkRegistry.getByType('cosmos');
      expect(cosmos.length).toBeGreaterThan(0);
      expect(cosmos.some((n) => n.id === 'beezee-1')).toBe(true);
    });

    it('should have registered Bitcoin networks', () => {
      const bitcoin = networkRegistry.getByType('bitcoin');
      expect(bitcoin.length).toBeGreaterThan(0);
      expect(bitcoin.some((n) => n.id === 'bitcoin-mainnet')).toBe(true);
    });

    it('should have registered EVM networks', () => {
      const evm = networkRegistry.getByType('evm');
      expect(evm.length).toBeGreaterThan(0);
      expect(evm.some((n) => n.chainId === 1)).toBe(true); // Ethereum mainnet
    });

    it('should have registered SVM networks', () => {
      const svm = networkRegistry.getByType('svm');
      expect(svm.length).toBeGreaterThan(0);
      expect(svm.some((n) => n.id === 'solana-mainnet')).toBe(true);
    });

    it('should have registered tm2 (Gno.land) networks', () => {
      const tm2 = networkRegistry.getByType('tm2');
      expect(tm2.length).toBeGreaterThan(0);
      expect(tm2.some((n) => n.id === 'gnoland-1')).toBe(true);
    });

    it('should have registered Ed25519 (Vyrion) networks', () => {
      const ed = networkRegistry.getByType('ed25519');
      expect(ed.length).toBeGreaterThan(0);
      expect(ed.some((n) => n.id === 'vyrion-mainnet')).toBe(true);
    });

    it('should get network by ID', () => {
      const beezee = networkRegistry.get('beezee-1');
      expect(beezee).toBeDefined();
      expect(beezee?.name).toBe('BeeZee');
    });

    it('should return undefined for unknown network', () => {
      const unknown = networkRegistry.get('unknown-network');
      expect(unknown).toBeUndefined();
    });

    it('should get Cosmos network with correct type', () => {
      const cosmos = networkRegistry.getCosmos('beezee-1');
      expect(cosmos).toBeDefined();
      expect(cosmos?.type).toBe('cosmos');
      expect(cosmos?.rpc).toBeInstanceOf(Array);
      expect(cosmos?.rest).toBeInstanceOf(Array);
    });

    it('should get Bitcoin network with correct type', () => {
      const bitcoin = networkRegistry.getBitcoin('bitcoin-mainnet');
      expect(bitcoin).toBeDefined();
      expect(bitcoin?.type).toBe('bitcoin');
      expect(bitcoin?.apiUrls).toBeInstanceOf(Array);
    });

    it('should get EVM network with correct type', () => {
      const evm = networkRegistry.getEvm('eth-mainnet');
      expect(evm).toBeDefined();
      expect(evm?.type).toBe('evm');
      expect(evm?.rpcUrls).toBeInstanceOf(Array);
    });

    it('should get SVM network with correct type', () => {
      const svm = networkRegistry.getSvm('solana-mainnet');
      expect(svm).toBeDefined();
      expect(svm?.type).toBe('svm');
      expect(svm?.rpcUrls).toBeInstanceOf(Array);
      expect(svm?.cluster).toBe('mainnet-beta');
    });

    it('should get tm2 network with correct type', () => {
      const tm2 = networkRegistry.getTm2('gnoland-1');
      expect(tm2).toBeDefined();
      expect(tm2?.type).toBe('tm2');
      expect(tm2?.rpcUrls).toBeInstanceOf(Array);
      expect(tm2?.bech32Prefix).toBe('g');
      expect(tm2?.feeDenom).toBe('ugnot');
      expect(tm2?.coinType).toBe(118);
    });

    it('should return null for wrong network type getter', () => {
      expect(networkRegistry.getCosmos('bitcoin-mainnet')).toBeUndefined();
      expect(networkRegistry.getBitcoin('beezee-1')).toBeUndefined();
      expect(networkRegistry.getEvm('beezee-1')).toBeUndefined();
      expect(networkRegistry.getSvm('beezee-1')).toBeUndefined();
      expect(networkRegistry.getTm2('beezee-1')).toBeUndefined();
      expect(networkRegistry.getCosmos('gnoland-1')).toBeUndefined();
    });

    it('should check if network is enabled', () => {
      expect(networkRegistry.isEnabled('beezee-1')).toBe(true);
      expect(networkRegistry.isEnabled('bzetestnet-2')).toBe(false);
    });

    it('should get only enabled networks', () => {
      const enabled = networkRegistry.getEnabled();
      const allEnabled = enabled.every((n) => n.enabled);
      expect(allEnabled).toBe(true);
    });

    it('should get enabled networks by type', () => {
      const enabledCosmos = networkRegistry.getEnabledByType('cosmos');
      expect(enabledCosmos.every((n) => n.enabled && n.type === 'cosmos')).toBe(true);
    });
  });

  describe('Network Configurations', () => {
    describe('Cosmos Networks', () => {
      it('should have valid BeeZee mainnet config', () => {
        const beezee = networkRegistry.getCosmos('beezee-1')!;
        expect(beezee.id).toBe('beezee-1');
        expect(beezee.type).toBe('cosmos');
        expect(beezee.rpc.length).toBeGreaterThan(0);
        expect(beezee.rest.length).toBeGreaterThan(0);
        expect(beezee.bech32Prefix).toBe('bze');
        expect(beezee.feeDenom).toBe('ubze');
        expect(beezee.coinType).toBe(118);
      });

      it('should have multiple RPC endpoints for failover', () => {
        const beezee = networkRegistry.getCosmos('beezee-1')!;
        expect(beezee.rpc.length).toBeGreaterThanOrEqual(1);
        beezee.rpc.forEach((endpoint) => {
          expect(endpoint).toMatch(/^https?:\/\//);
        });
      });

      it('should have multiple REST endpoints for failover', () => {
        const beezee = networkRegistry.getCosmos('beezee-1')!;
        expect(beezee.rest.length).toBeGreaterThanOrEqual(1);
        beezee.rest.forEach((endpoint) => {
          expect(endpoint).toMatch(/^https?:\/\//);
        });
      });
    });

    describe('Bitcoin Networks', () => {
      it('should have valid Bitcoin mainnet config', () => {
        expect(BITCOIN_MAINNET.id).toBe('bitcoin-mainnet');
        expect(BITCOIN_MAINNET.type).toBe('bitcoin');
        expect(BITCOIN_MAINNET.apiUrls.length).toBeGreaterThan(0);
        expect(BITCOIN_MAINNET.network).toBe('mainnet');
        expect(BITCOIN_MAINNET.coinType).toBe(0);
        expect(BITCOIN_MAINNET.decimals).toBe(8);
      });

      it('should have valid address prefixes', () => {
        expect(BITCOIN_MAINNET.addressPrefix).toBeDefined();
        expect(BITCOIN_MAINNET.addressPrefix?.bech32).toBe('bc');
      });

      it('should have multiple API endpoints for failover', () => {
        expect(BITCOIN_MAINNET.apiUrls.length).toBeGreaterThanOrEqual(1);
        BITCOIN_MAINNET.apiUrls.forEach((endpoint) => {
          expect(endpoint).toMatch(/^https?:\/\//);
        });
      });
    });

    describe('EVM Networks', () => {
      it('should have valid Ethereum mainnet config', () => {
        const ethereum = networkRegistry.getEvm('eth-mainnet')!;
        expect(ethereum.id).toBe('eth-mainnet');
        expect(ethereum.type).toBe('evm');
        expect(ethereum.rpcUrls.length).toBeGreaterThan(0);
        expect(ethereum.chainId).toBe(1);
        expect(ethereum.coinType).toBe(60);
        expect(ethereum.decimals).toBe(18);
      });

      it('should have valid native currency', () => {
        const ethereum = networkRegistry.getEvm('eth-mainnet')!;
        expect(ethereum.nativeCurrency).toBeDefined();
        expect(ethereum.nativeCurrency.symbol).toBe('ETH');
        expect(ethereum.nativeCurrency.decimals).toBe(18);
      });

      it('should have multiple RPC endpoints for failover', () => {
        const ethereum = networkRegistry.getEvm('eth-mainnet')!;
        expect(ethereum.rpcUrls.length).toBeGreaterThanOrEqual(1);
        ethereum.rpcUrls.forEach((endpoint) => {
          expect(endpoint).toMatch(/^https?:\/\//);
        });
      });

      it('should have valid Altcoinchain mainnet config', () => {
        const alt = networkRegistry.getEvm('alt-mainnet')!;
        expect(alt.id).toBe('alt-mainnet');
        expect(alt.type).toBe('evm');
        expect(alt.chainId).toBe(2330);
        expect(alt.symbol).toBe('ALT');
        expect(alt.coinType).toBe(60);
        expect(alt.decimals).toBe(18);
        expect(alt.enabled).toBe(true);
        expect(alt.nativeCurrency.symbol).toBe('ALT');
        expect(alt.rpcUrls).toEqual([
          'https://2330.rpc.thirdweb.com',
          'https://altcoinchain.rpc.thirdweb.com',
        ]);
        expect(alt.explorerUrl).toBe('https://alt-exp.wattxchange.app');
      });
    });
  });

  describe('Explorer URL Helpers', () => {
    it('should generate account URL for Cosmos chain', () => {
      const url = getExplorerAccountUrl('beezee-1', 'bze1abc123');
      expect(url).toContain('bze1abc123');
      expect(url).toMatch(/^https?:\/\//);
    });

    it('should generate transaction URL for Cosmos chain', () => {
      const url = getExplorerTxUrl('beezee-1', 'ABC123TXHASH');
      expect(url).toContain('ABC123TXHASH');
      expect(url).toMatch(/^https?:\/\//);
    });

    it('should generate account URL for Bitcoin', () => {
      const url = getExplorerAccountUrl('bitcoin-mainnet', 'bc1qtest');
      expect(url).toContain('bc1qtest');
    });

    it('should generate transaction URL for Bitcoin', () => {
      const url = getExplorerTxUrl('bitcoin-mainnet', 'txhash123');
      expect(url).toContain('txhash123');
    });

    it('should generate account URL for EVM', () => {
      const url = getExplorerAccountUrl('eth-mainnet', '0x1234567890abcdef');
      expect(url).toContain('0x1234567890abcdef');
    });

    it('should return null for unknown network', () => {
      expect(getExplorerAccountUrl('unknown', 'addr')).toBeNull();
      expect(getExplorerTxUrl('unknown', 'hash')).toBeNull();
    });

    it('should handle absolute URLs in explorerAccountPath', () => {
      // Create a mock network with absolute URL
      const mockNetwork = {
        id: 'test-absolute',
        name: 'Test Absolute',
        type: 'cosmos' as const,
        enabled: true,
        symbol: 'TEST',
        decimals: 6,
        coinType: 118,
        rpc: ['https://rpc.test.com'],
        rest: ['https://rest.test.com'],
        bech32Prefix: 'test',
        feeDenom: 'utest',
        gasPrice: '0.025',
        features: [],
        explorerUrl: 'https://explorer-base.com',
        explorerAccountPath: 'https://mintscan.io/test/accounts/{address}',
      };

      networkRegistry.register(mockNetwork);
      const url = getExplorerAccountUrl('test-absolute', 'test1abc123');

      expect(url).toBe('https://mintscan.io/test/accounts/test1abc123');
      expect(url).toMatch(/^https:\/\//);
      // Should not have double host
      expect(url.split('https://').length - 1).toBe(1);
    });

    it('should handle absolute URLs in explorerTxPath', () => {
      // Create a mock network with absolute URL
      const mockNetwork = {
        id: 'test-absolute-tx',
        name: 'Test Absolute TX',
        type: 'cosmos' as const,
        enabled: true,
        symbol: 'TEST',
        decimals: 6,
        coinType: 118,
        rpc: ['https://rpc.test.com'],
        rest: ['https://rest.test.com'],
        bech32Prefix: 'test',
        feeDenom: 'utest',
        gasPrice: '0.025',
        features: [],
        explorerUrl: 'https://explorer-base.com',
        explorerTxPath: 'https://mintscan.io/test/transactions/{txHash}',
      };

      networkRegistry.register(mockNetwork);
      const url = getExplorerTxUrl('test-absolute-tx', 'ABCD1234TXHASH');

      expect(url).toBe('https://mintscan.io/test/transactions/ABCD1234TXHASH');
      expect(url).toMatch(/^https:\/\//);
      // Should not have double host
      expect(url.split('https://').length - 1).toBe(1);
    });

    it('should handle relative paths with explorerUrl', () => {
      // Test with Ethereum which uses relative paths
      const url = getExplorerAccountUrl('eth-mainnet', '0xtest');
      expect(url).toContain('etherscan.io');
      expect(url).toContain('/address/0xtest');
      expect(url).toMatch(/^https:\/\//);
      // Should not have double host
      expect(url.split('https://').length - 1).toBe(1);
    });
  });

  describe('Network Type Guards', () => {
    it('should identify Cosmos network', () => {
      const beezee = networkRegistry.get('beezee-1')!;
      expect(isCosmosNetwork(beezee)).toBe(true);
      expect(isBitcoinNetwork(beezee)).toBe(false);
      expect(isEvmNetwork(beezee)).toBe(false);
    });

    it('should identify Bitcoin network', () => {
      const bitcoin = networkRegistry.get('bitcoin-mainnet')!;
      expect(isCosmosNetwork(bitcoin)).toBe(false);
      expect(isBitcoinNetwork(bitcoin)).toBe(true);
      expect(isEvmNetwork(bitcoin)).toBe(false);
    });

    it('should identify EVM network', () => {
      const ethereum = networkRegistry.get('eth-mainnet')!;
      expect(isCosmosNetwork(ethereum)).toBe(false);
      expect(isBitcoinNetwork(ethereum)).toBe(false);
      expect(isEvmNetwork(ethereum)).toBe(true);
    });

    it('should identify SVM network', () => {
      const solana = networkRegistry.get('solana-mainnet')!;
      expect(isCosmosNetwork(solana)).toBe(false);
      expect(isBitcoinNetwork(solana)).toBe(false);
      expect(isEvmNetwork(solana)).toBe(false);
      expect(isSvmNetwork(solana)).toBe(true);
      expect(isTm2Network(solana)).toBe(false);
    });

    it('should identify tm2 (Gno.land) network', () => {
      const gno = networkRegistry.get('gnoland-1')!;
      expect(isCosmosNetwork(gno)).toBe(false);
      expect(isBitcoinNetwork(gno)).toBe(false);
      expect(isEvmNetwork(gno)).toBe(false);
      expect(isSvmNetwork(gno)).toBe(false);
      expect(isTm2Network(gno)).toBe(true);
      expect(isEd25519Network(gno)).toBe(false);
    });

    it('should identify Ed25519 (Vyrion) network', () => {
      const vyrion = networkRegistry.get('vyrion-mainnet')!;
      expect(isEd25519Network(vyrion)).toBe(true);
      expect(isCosmosNetwork(vyrion)).toBe(false);
      expect(isBitcoinNetwork(vyrion)).toBe(false);
      expect(isEvmNetwork(vyrion)).toBe(false);
      expect(isSvmNetwork(vyrion)).toBe(false);
      expect(isTm2Network(vyrion)).toBe(false);
    });
  });

  describe('getUINetworks', () => {
    it('should return enabled networks for UI', () => {
      const uiNetworks = getUINetworks();
      expect(uiNetworks.length).toBeGreaterThan(0);
    });

    it('should include required UI fields', () => {
      const uiNetworks = getUINetworks();
      uiNetworks.forEach((network) => {
        expect(network.id).toBeDefined();
        expect(network.name).toBeDefined();
        expect(network.symbol).toBeDefined();
        expect(network.type).toBeDefined();
      });
    });

    it('should include prefix for Cosmos and tm2 chains only', () => {
      const uiNetworks = getUINetworks();
      uiNetworks.forEach((network) => {
        if (network.type === 'cosmos' || network.type === 'tm2') {
          expect(network.prefix).toBeDefined();
        } else {
          expect(network.prefix).toBeUndefined();
        }
      });
    });
  });

  describe('SVM Networks', () => {
    describe('Network Configurations', () => {
      it('should have valid Solana mainnet config', () => {
        expect(SOLANA_MAINNET).toBeDefined();
        expect(SOLANA_MAINNET.id).toBe('solana-mainnet');
        expect(SOLANA_MAINNET.name).toBe('Solana');
        expect(SOLANA_MAINNET.symbol).toBe('SOL');
        expect(SOLANA_MAINNET.type).toBe('svm');
        expect(SOLANA_MAINNET.cluster).toBe('mainnet-beta');
        expect(SOLANA_MAINNET.isMainnet).toBe(true);
        expect(SOLANA_MAINNET.rpcUrls.length).toBeGreaterThan(0);
      });

      it('should have valid Solana devnet config', () => {
        expect(SOLANA_DEVNET).toBeDefined();
        expect(SOLANA_DEVNET.id).toBe('solana-devnet');
        expect(SOLANA_DEVNET.cluster).toBe('devnet');
        expect(SOLANA_DEVNET.isMainnet).toBe(false);
      });

      it('should have explorer URLs for Solana mainnet', () => {
        expect(SOLANA_MAINNET.explorerUrl).toBeDefined();
        expect(SOLANA_MAINNET.explorerAccountPath).toBeDefined();
        expect(SOLANA_MAINNET.explorerTxPath).toBeDefined();
      });
    });

    describe('getSvmNetworkById', () => {
      it('should get Solana mainnet by id', () => {
        const network = getSvmNetworkById('solana-mainnet');
        expect(network).toBeDefined();
        expect(network?.name).toBe('Solana');
      });

      it('should get Solana devnet by id', () => {
        const network = getSvmNetworkById('solana-devnet');
        expect(network).toBeDefined();
        expect(network?.cluster).toBe('devnet');
      });

      it('should return undefined for unknown id', () => {
        const network = getSvmNetworkById('unknown-network');
        expect(network).toBeUndefined();
      });
    });

    describe('getEnabledSvmNetworks', () => {
      it('should return only enabled SVM networks', () => {
        const enabled = getEnabledSvmNetworks();
        expect(enabled.length).toBeGreaterThan(0);
        enabled.forEach((network) => {
          expect(network.enabled).toBe(true);
          expect(network.type).toBe('svm');
        });
      });

      it('should include Solana mainnet in enabled networks', () => {
        const enabled = getEnabledSvmNetworks();
        expect(enabled.some((n) => n.id === 'solana-mainnet')).toBe(true);
      });
    });

    describe('Explorer URLs', () => {
      it('should generate correct account explorer URL for Solana', () => {
        const address = '11111111111111111111111111111111';
        const url = getExplorerAccountUrl('solana-mainnet', address);
        expect(url).toBeDefined();
        expect(url).toContain(address);
      });

      it('should generate correct tx explorer URL for Solana', () => {
        const txHash = '5VERv8NMvzbJMEkV8xnrLkEaWRtSz9CosKDYjCJjBRnbJLgp';
        const url = getExplorerTxUrl('solana-mainnet', txHash);
        expect(url).toBeDefined();
        expect(url).toContain(txHash);
      });
    });
  });

  describe('Tendermint2 / Gno.land Networks', () => {
    it('should have valid Gno.land mainnet config', () => {
      expect(GNOLAND_MAINNET.id).toBe('gnoland-1');
      expect(GNOLAND_MAINNET.type).toBe('tm2');
      expect(GNOLAND_MAINNET.symbol).toBe('GNOT');
      expect(GNOLAND_MAINNET.decimals).toBe(6);
      expect(GNOLAND_MAINNET.bech32Prefix).toBe('g');
      expect(GNOLAND_MAINNET.feeDenom).toBe('ugnot');
      expect(GNOLAND_MAINNET.coinType).toBe(118);
      expect(GNOLAND_MAINNET.rpcUrls[0]).toMatch(/rpc\.gno\.land/);
      expect(GNOLAND_MAINNET.enabled).toBe(true);
    });

    it('should resolve helpers', () => {
      expect(getTm2NetworkById('gnoland-1')?.name).toBe('Gno.land');
      expect(getTm2NetworkById('unknown')).toBeUndefined();
      expect(getEnabledTm2Networks().some((n) => n.id === 'gnoland-1')).toBe(true);
    });

    it('should generate GnoScan explorer URLs', () => {
      const address = 'g1ct00m8t88chjcfaysafhsk9fdz43qyr9d2tccd';
      const accountUrl = getExplorerAccountUrl('gnoland-1', address);
      expect(accountUrl).toBe(`https://gnoscan.io/account/${address}`);
      const txUrl = getExplorerTxUrl('gnoland-1', 'ABC123');
      expect(txUrl).toContain('gnoscan.io');
      expect(txUrl).toContain('ABC123');
    });
  });

  describe('Ed25519 / Vyrion Networks', () => {
    it('should have valid Vyrion mainnet config', () => {
      expect(VYRION_MAINNET.id).toBe('vyrion-mainnet');
      expect(VYRION_MAINNET.type).toBe('ed25519');
      expect(VYRION_MAINNET.symbol).toBe('VYRN');
      expect(VYRION_MAINNET.decimals).toBe(8);
      expect(VYRION_MAINNET.addrVersion).toBe(70);
      expect(VYRION_MAINNET.networkId).toBe(1448694321);
      expect(VYRION_MAINNET.apiUrls[0]).toBe('https://vyrionnet.com/api/v1');
      expect(VYRION_MAINNET.enabled).toBe(true);
    });

    it('should resolve helpers', () => {
      expect(getEd25519NetworkById('vyrion-mainnet')?.name).toBe('Vyrion');
      expect(getEd25519NetworkById('unknown')).toBeUndefined();
      expect(getEnabledEd25519Networks().some((n) => n.id === 'vyrion-mainnet')).toBe(true);
      expect(networkRegistry.getEd25519('vyrion-mainnet')?.symbol).toBe('VYRN');
    });

    it('should generate vyrionnet explorer URLs', () => {
      const address = 'VXuG3Km3Y4PAx5FYHUUxY2QyTS8jwpQa75';
      const accountUrl = getExplorerAccountUrl('vyrion-mainnet', address);
      expect(accountUrl).toContain('vyrionnet.com');
      expect(accountUrl).toContain(address);
      const txUrl = getExplorerTxUrl('vyrion-mainnet', 'abc123');
      expect(txUrl).toContain('vyrionnet.com');
      expect(txUrl).toContain('abc123');
    });
  });
});
