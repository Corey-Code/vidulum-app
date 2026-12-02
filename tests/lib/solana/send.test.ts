/**
 * Solana send helpers — fee estimate + amount formatting.
 * Live broadcast is not exercised here (needs funded keys / RPC).
 */

import {
  estimateSolanaSendFee,
  SOL_DEFAULT_FEE_LAMPORTS,
} from '@/lib/solana/send';
import { formatSol, parseSol, LAMPORTS_PER_SOL } from '@/lib/solana/client';

describe('estimateSolanaSendFee', () => {
  it('labels fee in SOL and lamports (not BZE)', () => {
    const estimate = estimateSolanaSendFee('solana-mainnet');
    expect(estimate.denom).toBe('lamports');
    expect(estimate.amount).toBe(SOL_DEFAULT_FEE_LAMPORTS.toString());
    expect(estimate.formatted).toMatch(/SOL/);
    expect(estimate.formatted).toMatch(/lamports/);
    expect(estimate.formatted).not.toMatch(/BZE/i);
    expect(estimate.formatted).not.toMatch(/ubze/i);
  });
});

describe('formatSol / parseSol', () => {
  it('formats 1e9 lamports as 1 SOL', () => {
    expect(formatSol(LAMPORTS_PER_SOL)).toMatch(/^1\.0/);
  });

  it('formats 2.5 SOL demo balance correctly', () => {
    expect(formatSol(2_500_000_000n)).toBe('2.500000');
  });

  it('parses SOL string to lamports', () => {
    expect(parseSol('1')).toBe(1_000_000_000n);
    expect(parseSol('2.5')).toBe(2_500_000_000n);
    expect(parseSol('0.000005')).toBe(5_000n);
  });
});
