import { create } from 'zustand';
import { ChainInfo, Balance } from '@/types/wallet';
import { SUPPORTED_CHAINS, getNetworkType } from '@/lib/cosmos/chains';
import { cosmosClient } from '@/lib/cosmos/client';
import { getChainWebSocket, disconnectAllWebSockets } from '@/lib/cosmos/websocket';
import { getBitcoinClient } from '@/lib/bitcoin/client';
import { getEvmClient } from '@/lib/evm/client';
import { getTm2Client } from '@/lib/tm2';
import { getSolanaClient } from '@/lib/solana';
import { getEd25519Client } from '@/lib/ed25519';
import { networkRegistry } from '@/lib/networks';
import { demoBalances, isDemoSession } from '@/lib/demo/session';

export interface LoadingStatus {
  isLoading: boolean;
  message: string;
  endpointAttempt?: number;
  totalEndpoints?: number;
}

interface ChainState {
  chains: Map<string, ChainInfo>;
  balances: Map<string, Map<string, Balance[]>>; // chainId -> address -> balances
  subscriptions: Map<string, string>; // "chainId:address" -> subscriptionId
  debounceTimeouts: Map<string, ReturnType<typeof setTimeout>>; // "chainId:address" -> timeout handle
  isSubscribed: boolean;
  loadingStatus: LoadingStatus;

  getChain: (chainId: string) => ChainInfo | undefined;
  addChain: (chain: ChainInfo) => void;
  removeChain: (chainId: string) => void;

  fetchBalance: (networkId: string, address: string) => Promise<Balance[]>;
  getBalance: (networkId: string, address: string) => Balance[] | undefined;
  clearBalances: () => void;
  setLoadingStatus: (status: LoadingStatus) => void;

  // WebSocket subscription management
  subscribeToBalanceUpdates: (chainId: string, address: string) => void;
  unsubscribeFromBalanceUpdates: (chainId: string, address: string) => void;
  unsubscribeAll: () => void;
}

export const useChainStore = create<ChainState>((set, get) => ({
  chains: new Map(SUPPORTED_CHAINS),
  balances: new Map(),
  subscriptions: new Map(),
  debounceTimeouts: new Map(),
  isSubscribed: false,
  loadingStatus: { isLoading: false, message: '' },

  getChain: (chainId: string) => {
    return get().chains.get(chainId);
  },

  addChain: (chain: ChainInfo) => {
    const { chains } = get();
    chains.set(chain.chainId, chain);
    set({ chains: new Map(chains) });
  },

  removeChain: (chainId: string) => {
    const { chains } = get();
    chains.delete(chainId);
    set({ chains: new Map(chains) });
  },

  setLoadingStatus: (status: LoadingStatus) => {
    set({ loadingStatus: status });
  },

  fetchBalance: async (networkId: string, address: string) => {
    if (isDemoSession()) {
      const balances = demoBalances(networkId);
      const { balances: currentBalances } = get();
      let chainBalances = currentBalances.get(networkId);
      if (!chainBalances) {
        chainBalances = new Map();
        currentBalances.set(networkId, chainBalances);
      }
      chainBalances.set(address, balances);
      set({ balances: new Map(currentBalances), loadingStatus: { isLoading: false, message: '' } });
      return balances;
    }

    const networkType = getNetworkType(networkId);
    const { setLoadingStatus } = get();

    let balances: Balance[];

    // Set initial loading status
    setLoadingStatus({ isLoading: true, message: 'Connecting to network...' });

    if (networkType === 'bitcoin') {
      // Fetch Bitcoin balance
      try {
        setLoadingStatus({ isLoading: true, message: 'Fetching Bitcoin balance...' });
        const client = getBitcoinClient(networkId);
        const satoshis = await client.getBalance(address);
        balances = [
          {
            denom: 'sat',
            amount: satoshis.toString(),
          },
        ];
      } catch (error) {
        console.error(`Failed to fetch Bitcoin balance:`, error);
        balances = [];
      }
    } else if (networkType === 'evm') {
      // Fetch EVM balance
      try {
        setLoadingStatus({ isLoading: true, message: 'Fetching EVM balance...' });
        const client = getEvmClient(networkId);
        const wei = await client.getBalance(address);
        balances = [
          {
            denom: 'wei',
            amount: wei.toString(),
          },
        ];
      } catch (error) {
        console.error(`Failed to fetch EVM balance:`, error);
        balances = [];
      }
    } else if (networkType === 'tm2') {
      try {
        setLoadingStatus({ isLoading: true, message: 'Fetching Gno.land balance...' });
        const client = getTm2Client(networkId);
        const coins = await client.getBalances(address);
        const feeDenom = networkRegistry.getTm2(networkId)?.feeDenom ?? 'ugnot';
        balances =
          coins.length > 0
            ? coins.map((c) => ({ denom: c.denom, amount: c.amount }))
            : [{ denom: feeDenom, amount: '0' }];
      } catch (error) {
        console.error(`Failed to fetch tm2 balance:`, error);
        balances = [];
      }
    } else if (networkType === 'svm') {
      try {
        setLoadingStatus({ isLoading: true, message: 'Fetching Solana balance...' });
        const client = getSolanaClient(networkId);
        const { lamports } = await client.getBalance(address);
        balances = [
          {
            denom: 'lamports',
            amount: lamports.toString(),
          },
        ];
      } catch (error) {
        console.error(`Failed to fetch Solana balance:`, error);
        balances = [];
      }
    } else if (networkType === 'ed25519') {
      try {
        setLoadingStatus({ isLoading: true, message: 'Fetching Vyrion balance...' });
        const client = getEd25519Client(networkId);
        const bal = await client.getBalance(address);
        balances = [
          {
            denom: 'vyrn',
            amount: bal.amount,
          },
        ];
      } catch (error) {
        console.error(`Failed to fetch Ed25519/Vyrion balance:`, error);
        balances = [];
      }
    } else {
      // Fetch Cosmos balance
      setLoadingStatus({ isLoading: true, message: 'Finding reliable endpoint...' });
      const cosmosConfig = networkRegistry.getCosmos(networkId);
      if (!cosmosConfig) {
        setLoadingStatus({ isLoading: false, message: '' });
        throw new Error(`Chain ${networkId} not found`);
      }
      balances = await cosmosClient.getBalance(
        cosmosConfig.rpc,
        address,
        cosmosConfig.rest,
        (status) => {
          setLoadingStatus({
            isLoading: true,
            message: status.message,
            endpointAttempt: status.currentEndpoint,
            totalEndpoints: status.totalEndpoints,
          });
        }
      );
    }

    // Clear loading status
    setLoadingStatus({ isLoading: false, message: '' });

    const { balances: currentBalances } = get();
    let chainBalances = currentBalances.get(networkId);

    if (!chainBalances) {
      chainBalances = new Map();
      currentBalances.set(networkId, chainBalances);
    }

    chainBalances.set(address, balances);
    set({ balances: new Map(currentBalances) });

    return balances;
  },

  getBalance: (chainId: string, address: string) => {
    const { balances } = get();
    const chainBalances = balances.get(chainId);
    return chainBalances?.get(address);
  },

  clearBalances: () => {
    set({ balances: new Map() });
  },

  subscribeToBalanceUpdates: (chainId: string, address: string) => {
    if (isDemoSession()) return;

    const chain = get().getChain(chainId);
    if (!chain) {
      console.warn(`Cannot subscribe: Chain ${chainId} not found`);
      return;
    }

    const key = `${chainId}:${address}`;
    const { subscriptions } = get();

    // Already subscribed
    if (subscriptions.has(key)) {
      return;
    }

    const ws = getChainWebSocket(chain.rpc);

    // Subscribe to transactions affecting this address
    const subscriptionId = ws.subscribeToAddress(address, async (txResult) => {
      console.log('Transaction detected for', address, txResult);

      const state = get();

      // Clear any existing debounce timeout for this key
      const existingTimeout = state.debounceTimeouts.get(key);
      if (existingTimeout) {
        clearTimeout(existingTimeout);
      }

      // Debounce balance refresh
      const timeoutHandle = setTimeout(() => {
        const currentState = get();
        // Only fetch balance if subscription still exists
        if (currentState.subscriptions.has(key)) {
          currentState.fetchBalance(chainId, address).catch(console.error);
        }
        // Clean up the timeout reference after execution
        const updatedTimeouts = new Map(currentState.debounceTimeouts);
        updatedTimeouts.delete(key);
        set({ debounceTimeouts: updatedTimeouts });
      }, 1000);

      // Update the timeout map with a fresh copy
      const updatedTimeouts = new Map(state.debounceTimeouts);
      updatedTimeouts.set(key, timeoutHandle);
      set({ debounceTimeouts: updatedTimeouts });
    });

    subscriptions.set(key, subscriptionId);
    set({ subscriptions: new Map(subscriptions), isSubscribed: subscriptions.size > 0 });

    console.log(`Subscribed to balance updates for ${address} on ${chainId}`);
  },

  unsubscribeFromBalanceUpdates: (chainId: string, address: string) => {
    const chain = get().getChain(chainId);
    if (!chain) return;

    const key = `${chainId}:${address}`;
    const { subscriptions, debounceTimeouts } = get();
    const subscriptionId = subscriptions.get(key);

    if (subscriptionId) {
      const ws = getChainWebSocket(chain.rpc);
      ws.unsubscribe(subscriptionId);

      // Clear any pending debounce timeout for this key
      const existingTimeout = debounceTimeouts.get(key);
      if (existingTimeout) {
        clearTimeout(existingTimeout);
      }

      // Update both maps
      const updatedSubscriptions = new Map(subscriptions);
      updatedSubscriptions.delete(key);
      const updatedTimeouts = new Map(debounceTimeouts);
      updatedTimeouts.delete(key);

      set({
        subscriptions: updatedSubscriptions,
        debounceTimeouts: updatedTimeouts,
        isSubscribed: updatedSubscriptions.size > 0,
      });
      console.log(`Unsubscribed from balance updates for ${address} on ${chainId}`);
    }
  },

  unsubscribeAll: () => {
    // Clear all pending debounce timeouts
    const { debounceTimeouts } = get();
    debounceTimeouts.forEach((timeout) => clearTimeout(timeout));

    disconnectAllWebSockets();
    set({ subscriptions: new Map(), debounceTimeouts: new Map(), isSubscribed: false });
    console.log('Unsubscribed from all balance updates');
  },
}));
