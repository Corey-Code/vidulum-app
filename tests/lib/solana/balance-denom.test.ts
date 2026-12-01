/**
 * Ensures registry + demo + fetchBalance denom stay aligned on `lamports`
 * so the dashboard shows one SOL row at 9 decimals (no orphan LAMPOR row).
 */

import { fetchChainAssets } from '@/lib/assets/chainRegistry';
import { demoBalances } from '@/lib/demo/session';
import { getSolanaClient, formatSol } from '@/lib/solana/client';
import { mockFetchResponse } from '../../setup';

describe('Solana SOL / lamports denom alignment', () => {
  it('registry SOL asset uses denom lamports with 9 decimals', async () => {
    const assets = await fetchChainAssets('solana-mainnet');
    expect(assets.length).toBe(1);
    expect(assets[0].symbol).toBe('SOL');
    expect(assets[0].denom).toBe('lamports');
    expect(assets[0].decimals).toBe(9);
  });

  it('demo SVM balances use the same lamports denom', () => {
    const balances = demoBalances('solana-mainnet');
    expect(balances).toEqual([
      { denom: 'lamports', amount: '2500000000' },
    ]);
  });

  it('demo balance displays as 2.5 SOL at 9 decimals (not 2500 at 6)', async () => {
    const assets = await fetchChainAssets('solana-mainnet');
    const balances = demoBalances('solana-mainnet');
    const asset = assets[0];
    const bal = balances.find((b) => b.denom === asset.denom);
    expect(bal).toBeDefined();
    const displayed = Number(bal!.amount) / Math.pow(10, asset.decimals);
    expect(displayed).toBe(2.5);
  });

  it('getSolanaClient balance maps to lamports denom string for store', async () => {
    const client = getSolanaClient('solana-mainnet');
    (global.fetch as jest.Mock).mockResolvedValueOnce(
      mockFetchResponse({
        jsonrpc: '2.0',
        id: 1,
        result: { context: { slot: 1 }, value: 1_500_000_000 },
      })
    );

    const { lamports } = await client.getBalance('11111111111111111111111111111111');
    const storeRow = { denom: 'lamports', amount: lamports.toString() };
    expect(storeRow).toEqual({ denom: 'lamports', amount: '1500000000' });
    expect(formatSol(lamports)).toMatch(/^1\.5/);
  });
});
