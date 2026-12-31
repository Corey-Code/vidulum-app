/**
 * Ensures registry + demo + fetchBalance denom stay aligned on `sat`
 * so the dashboard shows one native-symbol row at 8 decimals (no orphan SAT row).
 *
 * `sat` is the integer base unit only — not a display asset. Symbol/name stay BTCZ, LTC, etc.
 */

import { fetchChainAssets } from '@/lib/assets/chainRegistry';
import { demoBalances } from '@/lib/demo/session';

/** UTXO networks that previously used coin-specific denoms (satoshi/litoshi/…). */
const UTXO_NETWORKS: Array<{ id: string; symbol: string }> = [
  { id: 'bitcoin-mainnet', symbol: 'BTC' },
  { id: 'bitcoin-testnet', symbol: 'tBTC' },
  { id: 'bitcoinz-mainnet', symbol: 'BTCZ' },
  { id: 'ritocoin-mainnet', symbol: 'RITO' },
  { id: 'litecoin-mainnet', symbol: 'LTC' },
  { id: 'dogecoin-mainnet', symbol: 'DOGE' },
  { id: 'zcash-mainnet', symbol: 'ZEC' },
  { id: 'flux-mainnet', symbol: 'FLUX' },
  { id: 'ravencoin-mainnet', symbol: 'RVN' },
  { id: 'noso-mainnet', symbol: 'NOSO' },
  { id: 'bsv-mainnet', symbol: 'BSV' },
];

describe('UTXO native / sat denom alignment', () => {
  it.each(UTXO_NETWORKS)(
    '$id registry uses denom sat with symbol $symbol and 8 decimals',
    async ({ id, symbol }) => {
      const assets = await fetchChainAssets(id);
      expect(assets.length).toBe(1);
      expect(assets[0].symbol).toBe(symbol);
      expect(assets[0].denom).toBe('sat');
      expect(assets[0].decimals).toBe(8);
      // Never invent a SAT display asset
      expect(assets[0].symbol).not.toBe('SAT');
      expect(assets[0].name.toLowerCase()).not.toBe('sat');
    }
  );

  it.each(UTXO_NETWORKS)('$id demo balances use sat denom', ({ id }) => {
    const balances = demoBalances(id);
    expect(balances).toEqual([{ denom: 'sat', amount: '1500000' }]);
  });

  it('demo BitcoinZ merges to one BTCZ row at 0.015 (not SAT @ 6dp)', async () => {
    const assets = await fetchChainAssets('bitcoinz-mainnet');
    const balances = demoBalances('bitcoinz-mainnet');

    const asset = assets[0];
    expect(asset.symbol).toBe('BTCZ');
    expect(asset.denom).toBe('sat');

    const bal = balances.find((b) => b.denom === asset.denom);
    expect(bal).toBeDefined();

    // Dashboard merge: registry rows first, then orphans for unmatched denoms
    const balanceMap = new Map(balances.map((b) => [b.denom, b.amount]));
    const assetsWithBalances = assets.map((a) => ({
      denom: a.denom,
      amount: balanceMap.get(a.denom) || '0',
    }));
    balances.forEach((b) => {
      if (!assets.find((a) => a.denom === b.denom)) {
        assetsWithBalances.push({ denom: b.denom, amount: b.amount });
      }
    });

    expect(assetsWithBalances).toHaveLength(1);
    expect(assetsWithBalances[0].denom).toBe('sat');

    const displayed = Number(assetsWithBalances[0].amount) / Math.pow(10, asset.decimals);
    expect(displayed).toBe(0.015);
  });

  it.each(
    UTXO_NETWORKS.filter((n) => n.id !== 'bitcoin-mainnet' && n.id !== 'bitcoin-testnet')
  )('$id demo amount displays at 8 decimals with no orphan sat row', async ({ id, symbol }) => {
    const assets = await fetchChainAssets(id);
    const balances = demoBalances(id);
    const asset = assets[0];
    const bal = balances.find((b) => b.denom === asset.denom);
    expect(bal).toBeDefined();
    expect(asset.symbol).toBe(symbol);

    const balanceMap = new Map(balances.map((b) => [b.denom, b.amount]));
    const orphans = balances.filter((b) => !assets.find((a) => a.denom === b.denom));
    expect(orphans).toHaveLength(0);
    expect(balanceMap.has('sat')).toBe(true);

    const displayed = Number(bal!.amount) / Math.pow(10, asset.decimals);
    expect(displayed).toBe(0.015);
  });
});
