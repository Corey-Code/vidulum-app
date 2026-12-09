import {
  calculateValidatorAPR,
  computeNetworkStakingApr,
  fetchChainAPR,
  parseCosmosDecimal,
} from '@/lib/cosmos/apr';
import { mockFetchResponse } from '../../setup';

/**
 * Live BeeZee LCD snapshot from docs/bze-validator-apr-investigation.md
 * (rest.getbze.com, ~Dec 9 2026 ET).
 */
const BZE = {
  inflation: 0.05,
  annualProvisions: 14_205_034_285_668.05,
  bondedTokens: 168_231_413_780_430,
  totalSupply: 284_100_688_275_934,
  communityTax: 0.05,
  chainToolsCommission: 0.05,
};

describe('parseCosmosDecimal', () => {
  it('parses numeric strings and numbers', () => {
    expect(parseCosmosDecimal('0.05')).toBeCloseTo(0.05);
    expect(parseCosmosDecimal(0.05)).toBeCloseTo(0.05);
    expect(parseCosmosDecimal('14205034285668.050000000000000000')).toBeCloseTo(
      14_205_034_285_668.05
    );
  });

  it('returns null for empty or invalid values', () => {
    expect(parseCosmosDecimal('')).toBeNull();
    expect(parseCosmosDecimal(undefined)).toBeNull();
    expect(parseCosmosDecimal('not-a-number')).toBeNull();
  });
});

describe('computeNetworkStakingApr', () => {
  it('uses annual_provisions / bonded_tokens * (1 - community_tax) for BeeZee', () => {
    const apr = computeNetworkStakingApr({
      annualProvisions: BZE.annualProvisions,
      bondedTokens: BZE.bondedTokens,
      communityTax: BZE.communityTax,
    });

    // 14205034285668.05 / 168231413780430 * 0.95 * 100 ≈ 8.021559
    expect(apr).not.toBeNull();
    expect(apr!).toBeCloseTo(8.02, 2);
    expect(apr!.toFixed(2)).toBe('8.02');
  });

  it('falls back to inflation / bonded_ratio * (1 - community_tax)', () => {
    const apr = computeNetworkStakingApr({
      inflation: BZE.inflation,
      bondedTokens: BZE.bondedTokens,
      totalSupply: BZE.totalSupply,
      communityTax: BZE.communityTax,
    });

    // inflation 5%, bonded ~59.22% of supply → ~8.02% after 5% tax
    expect(apr).not.toBeNull();
    expect(apr!).toBeCloseTo(8.02, 2);
  });

  it('prefers provisions over inflation when both are present', () => {
    const apr = computeNetworkStakingApr({
      annualProvisions: BZE.annualProvisions,
      bondedTokens: BZE.bondedTokens,
      communityTax: BZE.communityTax,
      inflation: 0.99, // would be wildly wrong if preferred
      totalSupply: BZE.totalSupply,
    });

    expect(apr!).toBeCloseTo(8.02, 2);
  });

  it('does not treat raw inflation as staking APR', () => {
    expect(
      computeNetworkStakingApr({
        inflation: BZE.inflation,
        communityTax: BZE.communityTax,
      })
    ).toBeNull();
  });

  it('returns null when required inputs are missing', () => {
    expect(computeNetworkStakingApr({})).toBeNull();
    expect(
      computeNetworkStakingApr({
        annualProvisions: BZE.annualProvisions,
      })
    ).toBeNull();
    expect(
      computeNetworkStakingApr({
        inflation: BZE.inflation,
        bondedTokens: BZE.bondedTokens,
        // missing totalSupply → cannot form bonded ratio
      })
    ).toBeNull();
  });

  it('rejects impossible bonded > supply payloads', () => {
    expect(
      computeNetworkStakingApr({
        inflation: 0.05,
        bondedTokens: 200,
        totalSupply: 100,
        communityTax: 0,
      })
    ).toBeNull();
  });
});

describe('calculateValidatorAPR', () => {
  it('applies ChainTools 5% commission to BeeZee network APR', () => {
    const networkApr = computeNetworkStakingApr({
      annualProvisions: BZE.annualProvisions,
      bondedTokens: BZE.bondedTokens,
      communityTax: BZE.communityTax,
    })!;

    const chainToolsApr = calculateValidatorAPR(
      networkApr,
      String(BZE.chainToolsCommission)
    );

    // 8.021559 * 0.95 ≈ 7.62048
    expect(chainToolsApr).toBeCloseTo(7.62, 2);
    expect(chainToolsApr.toFixed(2)).toBe('7.62');
  });

  it('handles commission string rates from LCD', () => {
    const apr = calculateValidatorAPR(8.02, '0.050000000000000000');
    expect(apr).toBeCloseTo(7.619, 2);
  });
});

describe('fetchChainAPR', () => {
  const rest = 'https://rest.getbze.com';

  function mockBzeLcd(overrides: Record<string, unknown> = {}) {
    (global.fetch as jest.Mock).mockImplementation((url: string) => {
      if (url.includes('/cosmos/mint/v1beta1/annual_provisions')) {
        if (overrides.provisions === 'fail') {
          return mockFetchResponse({}, { ok: false, status: 404 });
        }
        return mockFetchResponse({
          annual_provisions: String(
            overrides.annualProvisions ?? BZE.annualProvisions
          ),
        });
      }
      if (url.includes('/cosmos/staking/v1beta1/pool')) {
        return mockFetchResponse({
          pool: {
            bonded_tokens: String(overrides.bondedTokens ?? BZE.bondedTokens),
            not_bonded_tokens: '5865592822476',
          },
        });
      }
      if (url.includes('/cosmos/distribution/v1beta1/params')) {
        return mockFetchResponse({
          params: {
            community_tax: String(overrides.communityTax ?? BZE.communityTax),
          },
        });
      }
      if (url.includes('/cosmos/mint/v1beta1/inflation')) {
        return mockFetchResponse({
          inflation: String(overrides.inflation ?? BZE.inflation),
        });
      }
      if (url.includes('/cosmos/staking/v1beta1/params')) {
        return mockFetchResponse({
          params: { bond_denom: 'ubze', unbonding_time: '1814400s' },
        });
      }
      if (url.includes('/cosmos/bank/v1beta1/supply/by_denom')) {
        return mockFetchResponse({
          amount: {
            denom: 'ubze',
            amount: String(overrides.totalSupply ?? BZE.totalSupply),
          },
        });
      }
      if (url.includes('/cosmos/bank/v1beta1/supply')) {
        return mockFetchResponse({
          supply: [
            {
              denom: 'ubze',
              amount: String(overrides.totalSupply ?? BZE.totalSupply),
            },
          ],
        });
      }
      return mockFetchResponse({}, { ok: false, status: 404 });
    });
  }

  it('returns ~8.02% for BeeZee via annual provisions', async () => {
    mockBzeLcd();
    const apr = await fetchChainAPR(rest);
    expect(apr).not.toBeNull();
    expect(apr!).toBeCloseTo(8.02, 2);
  });

  it('falls back to inflation/bonded-ratio when provisions are unavailable', async () => {
    mockBzeLcd({ provisions: 'fail' });
    const apr = await fetchChainAPR(rest);
    expect(apr).not.toBeNull();
    expect(apr!).toBeCloseTo(8.02, 2);
  });

  it('returns null instead of a wrong default when mint data is missing', async () => {
    (global.fetch as jest.Mock).mockResolvedValue({
      ok: false,
      status: 404,
      json: async () => ({}),
      text: async () => '',
    });
    await expect(fetchChainAPR(rest)).resolves.toBeNull();
  });
});
