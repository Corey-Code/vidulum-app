/**
 * Client helpers that do not require a live WalletKit / relay.
 * WalletKit init is covered indirectly via config gating.
 */

import { getSdkError } from '@walletconnect/utils';
import { summarizeSession } from '@/lib/walletconnect/namespaces';

describe('walletconnect disconnect helpers', () => {
  it('uses USER_DISCONNECTED sdk error for disconnect reason', () => {
    const reason = getSdkError('USER_DISCONNECTED');
    expect(reason.code).toBeDefined();
    expect(reason.message.toLowerCase()).toMatch(/disconnect/);
  });

  it('maps expired sessions via summarizeSession expiry field', () => {
    const past = Math.floor(Date.now() / 1000) - 60;
    const summary = summarizeSession({
      topic: 't',
      expiry: past,
      peer: { metadata: { name: 'Old' } },
      namespaces: {},
    });
    expect(summary.expiry).toBe(past);
    expect(summary.expiry * 1000).toBeLessThan(Date.now());
  });
});
