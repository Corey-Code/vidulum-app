/**
 * HTH wattxchange indexer adapter tests (mocked fetch — no live network).
 */

import {
  HthClient,
  HTH_INDEXER_BASE_URL,
  HTH_NETWORK_ID,
  __resetHthClientForTests,
  getHthClient,
  hthToSats,
  isHthNetworkId,
} from '@/lib/bitcoin/hth-client';
import { getBitcoinClient } from '@/lib/bitcoin/client';

describe('HTH indexer client', () => {
  const fetchMock = jest.fn();

  beforeEach(() => {
    __resetHthClientForTests();
    fetchMock.mockReset();
    global.fetch = fetchMock as unknown as typeof fetch;
  });

  it('recognizes hth-mainnet and routes getBitcoinClient to HthClient', () => {
    expect(isHthNetworkId(HTH_NETWORK_ID)).toBe(true);
    expect(isHthNetworkId('noso-mainnet')).toBe(false);
    expect(getBitcoinClient('hth-mainnet')).toBeInstanceOf(HthClient);
    expect(getHthClient()).toBe(getBitcoinClient('hth-mainnet'));
  });

  it('converts HTH amounts to sats', () => {
    expect(hthToSats(1)).toBe(100_000_000);
    expect(hthToSats(9.765625)).toBe(976_562_500);
    expect(hthToSats(650257.99923727)).toBe(65_025_799_923_727);
  });

  it('getBalance uses /api/address and returns sats', async () => {
    fetchMock.mockResolvedValue({
      ok: true,
      json: async () => ({
        address: 'haRYBPSfJ3DKo8khFw7Z7ZzFcv5c4gABQQ',
        balance: 1.5,
        received: 2,
        sent: 0.5,
        txCount: 3,
        utxoCount: 2,
      }),
    });

    const client = getHthClient();
    await expect(
      client.getBalance('haRYBPSfJ3DKo8khFw7Z7ZzFcv5c4gABQQ')
    ).resolves.toBe(150_000_000);

    expect(fetchMock).toHaveBeenCalledWith(
      `${HTH_INDEXER_BASE_URL}/api/address/haRYBPSfJ3DKo8khFw7Z7ZzFcv5c4gABQQ`,
      expect.objectContaining({
        headers: expect.objectContaining({ accept: 'application/json' }),
      })
    );
  });

  it('getBlockHeight reads /api/status', async () => {
    fetchMock.mockResolvedValue({
      ok: true,
      json: async () => ({ chain: 'HTH', blocks: 3084654, indexedHeight: 3084654 }),
    });

    await expect(getHthClient().getBlockHeight()).resolves.toBe(3084654);
  });

  it('getTransactions maps address history', async () => {
    fetchMock.mockResolvedValue({
      ok: true,
      json: async () => ({
        address: 'hExample',
        items: [
          {
            height: 10,
            txid: 'ab'.repeat(32),
            delta: 1,
            time: 1700000000,
            kind: 'coinbase',
          },
        ],
      }),
    });

    const txs = await getHthClient().getTransactions('hExample');
    expect(txs).toHaveLength(1);
    expect(txs[0].txid).toBe('ab'.repeat(32));
    expect(txs[0].status.confirmed).toBe(true);
    expect(txs[0].status.block_height).toBe(10);
  });

  it('getUTXOs and broadcastTransaction refuse missing indexer features', async () => {
    const client = getHthClient();
    await expect(client.getUTXOs('hExample')).rejects.toThrow(/UTXO lists/i);
    await expect(client.broadcastTransaction('00')).rejects.toThrow(/broadcast/i);
  });

  it('getFeeEstimates returns conservative defaults without calling the network', async () => {
    const fees = await getHthClient().getFeeEstimates();
    expect(fees.halfHourFee).toBeGreaterThan(0);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('exposes empty apiUrls so Esplora failover is never pointed at wattxchange', () => {
    expect(getHthClient().getApiUrls()).toEqual([]);
    expect(getHthClient().getNetwork().id).toBe('hth-mainnet');
    expect(getHthClient().getNetwork().apiUrls).toEqual([]);
  });
});
