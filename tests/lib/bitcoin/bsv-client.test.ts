/**
 * BSV WhatsOnChain adapter unit tests (mocked fetch — no live broadcast).
 */

import {
  BsvClient,
  BSV_DEFAULT_FEE_SAT_PER_BYTE,
  BSV_WHATSONCHAIN_BASE,
  getBsvClient,
} from '@/lib/bitcoin/bsv-client';
import { getBitcoinClient } from '@/lib/bitcoin/client';
import { BSV_MAINNET } from '@/lib/networks/bitcoin';

describe('BsvClient (WhatsOnChain adapter)', () => {
  const originalFetch = global.fetch;

  afterEach(() => {
    global.fetch = originalFetch;
    jest.restoreAllMocks();
  });

  it('exposes WhatsOnChain base and default fee', () => {
    expect(BSV_WHATSONCHAIN_BASE).toBe('https://api.whatsonchain.com/v1/bsv/main');
    expect(BSV_DEFAULT_FEE_SAT_PER_BYTE).toBe(0.1);
  });

  it('getBitcoinClient routes bsv-mainnet to BsvClient', () => {
    const client = getBitcoinClient('bsv-mainnet');
    expect(client).toBeInstanceOf(BsvClient);
    expect(getBsvClient()).toBe(client);
    expect(client.getNetwork().id).toBe(BSV_MAINNET.id);
    expect(client.getApiUrls()).toEqual([BSV_WHATSONCHAIN_BASE]);
  });

  it('maps balance from confirmed + unconfirmed', async () => {
    global.fetch = jest.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ confirmed: 1000, unconfirmed: 50 }),
    }) as unknown as typeof fetch;

    const client = new BsvClient();
    await expect(client.getBalance('1BoatSLRHtKNngkdXEeobR76b53LETtpyT')).resolves.toBe(1050);
    expect(global.fetch).toHaveBeenCalledWith(
      `${BSV_WHATSONCHAIN_BASE}/address/1BoatSLRHtKNngkdXEeobR76b53LETtpyT/balance`,
      undefined
    );
  });

  it('maps unspent UTXOs into Esplora-like shape', async () => {
    global.fetch = jest.fn().mockResolvedValue({
      ok: true,
      json: async () => [
        {
          height: 900000,
          tx_pos: 1,
          tx_hash: 'aa'.repeat(32),
          value: 12345,
        },
        {
          height: 0,
          tx_pos: 0,
          tx_hash: 'bb'.repeat(32),
          value: 1,
        },
      ],
    }) as unknown as typeof fetch;

    const client = new BsvClient();
    const utxos = await client.getUTXOs('1BoatSLRHtKNngkdXEeobR76b53LETtpyT');
    expect(utxos).toEqual([
      {
        txid: 'aa'.repeat(32),
        vout: 1,
        value: 12345,
        status: { confirmed: true, block_height: 900000 },
      },
      {
        txid: 'bb'.repeat(32),
        vout: 0,
        value: 1,
        status: { confirmed: false, block_height: undefined },
      },
    ]);

    const confirmed = await client.getConfirmedUTXOs('1BoatSLRHtKNngkdXEeobR76b53LETtpyT');
    // second fetch for confirmed path
    expect(confirmed.every((u) => u.status.confirmed)).toBe(true);
  });

  it('returns flat fee estimates (sat/byte)', async () => {
    global.fetch = jest.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ mempoolminfee: 0 }),
    }) as unknown as typeof fetch;

    const client = new BsvClient();
    const fees = await client.getFeeEstimates();
    expect(fees.halfHourFee).toBe(0.1);
    expect(fees.fastestFee).toBe(0.1);
    expect(fees.minimumFee).toBe(0.1);
  });

  it('broadcasts via POST /tx/raw with txhex JSON (no real funds)', async () => {
    global.fetch = jest.fn().mockResolvedValue({
      ok: true,
      json: async () => 'abcd'.repeat(16),
    }) as unknown as typeof fetch;

    const client = new BsvClient();
    const txid = await client.broadcastTransaction('01020304');
    expect(txid).toBe('abcd'.repeat(16));
    expect(global.fetch).toHaveBeenCalledWith(
      `${BSV_WHATSONCHAIN_BASE}/tx/raw`,
      expect.objectContaining({
        method: 'POST',
        body: JSON.stringify({ txhex: '01020304' }),
      })
    );
  });

  it('surfaces WhatsOnChain HTTP errors', async () => {
    global.fetch = jest.fn().mockResolvedValue({
      ok: false,
      status: 429,
      text: async () => 'Too Many Requests',
    }) as unknown as typeof fetch;

    const client = new BsvClient();
    await expect(client.getBalance('1BoatSLRHtKNngkdXEeobR76b53LETtpyT')).rejects.toThrow(
      /WhatsOnChain HTTP 429/
    );
  });

  it('maps light history into transaction stubs when detail fetch fails', async () => {
    global.fetch = jest
      .fn()
      .mockResolvedValueOnce({
        ok: true,
        json: async () => [{ tx_hash: 'cc'.repeat(32), height: 10 }],
      })
      .mockResolvedValueOnce({
        ok: false,
        status: 404,
        text: async () => 'missing',
      }) as unknown as typeof fetch;

    const client = new BsvClient();
    const txs = await client.getTransactions('1BoatSLRHtKNngkdXEeobR76b53LETtpyT');
    expect(txs).toHaveLength(1);
    expect(txs[0].txid).toBe('cc'.repeat(32));
    expect(txs[0].status.confirmed).toBe(true);
    expect(txs[0].status.block_height).toBe(10);
  });

  it('returns the newest 20 history entries, which WhatsOnChain lists first', async () => {
    // Index 0 is newest. A tail slice would return the oldest entries instead.
    const history = Array.from({ length: 25 }, (_, i) => ({
      tx_hash: i.toString(16).padStart(64, '0'),
      height: 1000 - i,
    }));

    global.fetch = jest.fn().mockImplementation(async (url: string) => {
      if (String(url).endsWith('/history')) {
        return { ok: true, json: async () => history };
      }
      return { ok: false, status: 404, text: async () => 'missing' };
    }) as unknown as typeof fetch;

    const client = new BsvClient();
    const txs = await client.getTransactions('1BoatSLRHtKNngkdXEeobR76b53LETtpyT');
    expect(txs).toHaveLength(20);
    expect(txs[0].txid).toBe(history[0].tx_hash);
    expect(txs[19].txid).toBe(history[19].tx_hash);
    expect(txs.map((tx) => tx.txid)).not.toContain(history[24].tx_hash);
    expect(txs[0].status.block_height).toBe(1000);
  });
});
