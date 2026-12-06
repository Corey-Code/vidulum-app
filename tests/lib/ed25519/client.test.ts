/**
 * Ed25519 / Vyrion REST client tests
 */

import { Ed25519Client, humanToUnits } from '@/lib/ed25519/client';
import { VYRION_MAINNET } from '@/lib/networks/ed25519';
import { estimateEd25519SendFee } from '@/lib/ed25519/send';

describe('Ed25519Client', () => {
  describe('humanToUnits', () => {
    it('converts 8-decimal VYRN amounts', () => {
      expect(humanToUnits('1', 8)).toBe(100_000_000n);
      expect(humanToUnits('0.00001490', 8)).toBe(1490n);
      expect(humanToUnits('25.00000000', 8)).toBe(2_500_000_000n);
    });
  });

  describe('getBalance (mocked)', () => {
    const originalFetch = global.fetch;

    afterEach(() => {
      global.fetch = originalFetch;
    });

    it('parses spendable and next_nonce', async () => {
      global.fetch = jest.fn().mockResolvedValue({
        ok: true,
        json: async () => ({
          address: 'VXuG3Km3Y4PAx5FYHUUxY2QyTS8jwpQa75',
          balance: '10.00000000',
          balance_units: 1000000000,
          spendable: '9.50000000',
          immature: '0.50000000',
          nonce: 2,
          next_nonce: 2,
        }),
      }) as unknown as typeof fetch;

      const client = new Ed25519Client(VYRION_MAINNET);
      const bal = await client.getBalance('VXuG3Km3Y4PAx5FYHUUxY2QyTS8jwpQa75');
      expect(bal.amount).toBe('950000000');
      expect(bal.nextNonce).toBe(2);
      expect(bal.decimals).toBe(8);
    });
  });

  describe('getFees (mocked)', () => {
    const originalFetch = global.fetch;

    afterEach(() => {
      global.fetch = originalFetch;
    });

    it('parses transfer_fee', async () => {
      global.fetch = jest.fn().mockResolvedValue({
        ok: true,
        json: async () => ({
          feerate: '0.00010000',
          transfer_fee: '0.00001490',
          transfer_fee_quantum_ready: '0.00001810',
          units_per_byte: 10,
        }),
      }) as unknown as typeof fetch;

      const client = new Ed25519Client(VYRION_MAINNET);
      const fees = await client.getFees();
      expect(fees.transferFeeUnits).toBe(1490n);
      expect(fees.transferFee).toBe('0.00001490');
    });
  });

  describe('broadcastTx (mocked)', () => {
    const originalFetch = global.fetch;

    afterEach(() => {
      global.fetch = originalFetch;
    });

    it('returns txid from POST /tx', async () => {
      global.fetch = jest.fn().mockResolvedValue({
        ok: true,
        text: async () => JSON.stringify({ txid: 'abc123' }),
      }) as unknown as typeof fetch;

      const client = new Ed25519Client(VYRION_MAINNET);
      const txid = await client.broadcastTx('01dead');
      expect(txid).toBe('abc123');
      expect(global.fetch).toHaveBeenCalledWith(
        'https://vyrionnet.com/api/v1/tx',
        expect.objectContaining({ method: 'POST' })
      );
    });
  });

  describe('estimateEd25519SendFee', () => {
    const originalFetch = global.fetch;

    afterEach(() => {
      global.fetch = originalFetch;
    });

    it('returns fee estimate for vyrion-mainnet', async () => {
      global.fetch = jest.fn().mockResolvedValue({
        ok: true,
        json: async () => ({
          feerate: '0.00010000',
          transfer_fee: '0.00001490',
        }),
      }) as unknown as typeof fetch;

      const estimate = await estimateEd25519SendFee('vyrion-mainnet');
      expect(estimate.amount).toBe('1490');
      expect(estimate.formatted).toContain('VYRN');
    });
  });
});
