/**
 * tm2 send helpers — fee estimate + isolation notes.
 *
 * Live broadcast is not exercised here (needs funded keys). Encoding and fee
 * fallbacks are unit-tested; CosmJS nesting is asserted via package layout.
 */

import fs from 'fs';
import path from 'path';
import { estimateTm2SendFee, TM2_FALLBACK_GAS_FEE } from '@/lib/tm2';

describe('tm2 CosmJS isolation', () => {
  it('keeps app CosmJS at 0.32 while nesting 0.39 under tm2-js-client', () => {
    const root = path.join(process.cwd(), 'node_modules');
    const rootAmino = JSON.parse(
      fs.readFileSync(path.join(root, '@cosmjs/amino/package.json'), 'utf8')
    ) as { version: string };
    const nestedAminoPath = path.join(
      root,
      '@gnolang/tm2-js-client/node_modules/@cosmjs/amino/package.json'
    );
    expect(rootAmino.version.startsWith('0.32.')).toBe(true);
    expect(fs.existsSync(nestedAminoPath)).toBe(true);
    const nestedAmino = JSON.parse(fs.readFileSync(nestedAminoPath, 'utf8')) as {
      version: string;
    };
    expect(nestedAmino.version.startsWith('0.39.')).toBe(true);
  });
});

describe('estimateTm2SendFee', () => {
  it('returns ugnot fee estimate for gnoland-1 (live RPC or fallback)', async () => {
    const estimate = await estimateTm2SendFee('gnoland-1');
    expect(estimate.denom).toBe('ugnot');
    expect(/^\d+$/.test(estimate.amount)).toBe(true);
    expect(Number(estimate.amount)).toBeGreaterThan(0);
    expect(estimate.formatted).toMatch(/GNOT/);
    expect(TM2_FALLBACK_GAS_FEE).toMatch(/ugnot$/);
  }, 20000);
});
