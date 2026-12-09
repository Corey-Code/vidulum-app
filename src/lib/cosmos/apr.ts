/**
 * Cosmos native staking APR helpers.
 *
 * Network APR (before validator commission):
 *   (annual_provisions / bonded_tokens) * (1 - community_tax) * 100
 *
 * Fallback when annual_provisions is unavailable (standard mint inflation):
 *   (inflation / (bonded_tokens / total_supply)) * (1 - community_tax) * 100
 *
 * Returns null when inputs are insufficient — callers should hide APR rather
 * than show inflation×100 or a hardcoded default.
 */

export interface NetworkAprInputs {
  /** Mint module annual provisions in bond-denom base units */
  annualProvisions?: number | null;
  /** Staking pool bonded_tokens in bond-denom base units */
  bondedTokens?: number | null;
  /** Distribution community_tax as a 0–1 fraction; omitted/invalid → 0 */
  communityTax?: number | null;
  /** Mint inflation as a 0–1 fraction (fallback path) */
  inflation?: number | null;
  /** Bank supply of the bond denom in the same base units as bondedTokens */
  totalSupply?: number | null;
}

function isPositiveFinite(value: number | null | undefined): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value > 0;
}

function normalizeCommunityTax(tax: number | null | undefined): number {
  if (typeof tax !== 'number' || !Number.isFinite(tax) || tax < 0) {
    return 0;
  }
  if (tax > 1) {
    return 1;
  }
  return tax;
}

/**
 * Parse Cosmos LCD decimal fields (string or number). Returns null if unusable.
 */
export function parseCosmosDecimal(value: unknown): number | null {
  if (typeof value === 'number') {
    return Number.isFinite(value) ? value : null;
  }
  if (typeof value === 'string') {
    const trimmed = value.trim().replace(/^"+|"+$/g, '');
    if (!trimmed) {
      return null;
    }
    const parsed = Number(trimmed);
    return Number.isFinite(parsed) ? parsed : null;
  }
  return null;
}

/**
 * Network-average staking APR (%) before per-validator commission.
 */
export function computeNetworkStakingApr(inputs: NetworkAprInputs): number | null {
  const communityTax = normalizeCommunityTax(inputs.communityTax);
  const afterTax = 1 - communityTax;

  if (isPositiveFinite(inputs.annualProvisions) && isPositiveFinite(inputs.bondedTokens)) {
    return (inputs.annualProvisions / inputs.bondedTokens) * afterTax * 100;
  }

  if (
    isPositiveFinite(inputs.inflation) &&
    isPositiveFinite(inputs.bondedTokens) &&
    isPositiveFinite(inputs.totalSupply)
  ) {
    const bondedRatio = inputs.bondedTokens / inputs.totalSupply;
    // Bonded cannot exceed supply; reject nonsense LCD payloads.
    if (!(bondedRatio > 0) || bondedRatio > 1) {
      return null;
    }
    return (inputs.inflation / bondedRatio) * afterTax * 100;
  }

  return null;
}

/**
 * Delegator APR for a validator: network base × (1 − commission).
 */
export function calculateValidatorAPR(
  baseAPR: number,
  commissionRate: string | number
): number {
  const commission =
    typeof commissionRate === 'number' ? commissionRate : parseFloat(commissionRate);
  if (!Number.isFinite(commission) || commission <= 0) {
    return baseAPR;
  }
  if (commission >= 1) {
    return 0;
  }
  return baseAPR * (1 - commission);
}

async function softFetchJson(url: string): Promise<unknown | null> {
  try {
    const response = await fetch(url);
    if (!response.ok) {
      return null;
    }
    return await response.json();
  } catch (error) {
    console.warn(`APR fetch failed for ${url}:`, error);
    return null;
  }
}

function extractAnnualProvisions(payload: unknown): number | null {
  if (payload == null) {
    return null;
  }
  if (typeof payload === 'string' || typeof payload === 'number') {
    return parseCosmosDecimal(payload);
  }
  if (typeof payload === 'object') {
    const record = payload as Record<string, unknown>;
    return parseCosmosDecimal(record.annual_provisions ?? record.annualProvisions);
  }
  return null;
}

function extractInflation(payload: unknown): number | null {
  if (payload == null) {
    return null;
  }
  if (typeof payload === 'string' || typeof payload === 'number') {
    return parseCosmosDecimal(payload);
  }
  if (typeof payload === 'object') {
    const record = payload as Record<string, unknown>;
    return parseCosmosDecimal(record.inflation);
  }
  return null;
}

function extractBondedTokens(payload: unknown): number | null {
  if (!payload || typeof payload !== 'object') {
    return null;
  }
  const pool = (payload as { pool?: { bonded_tokens?: unknown } }).pool;
  return parseCosmosDecimal(pool?.bonded_tokens);
}

function extractCommunityTax(payload: unknown): number | null {
  if (!payload || typeof payload !== 'object') {
    return null;
  }
  const params = (payload as { params?: { community_tax?: unknown } }).params;
  return parseCosmosDecimal(params?.community_tax);
}

function extractBondDenom(payload: unknown): string | null {
  if (!payload || typeof payload !== 'object') {
    return null;
  }
  const params = (payload as { params?: { bond_denom?: unknown; mint_denom?: unknown } }).params;
  if (typeof params?.bond_denom === 'string' && params.bond_denom) {
    return params.bond_denom;
  }
  if (typeof params?.mint_denom === 'string' && params.mint_denom) {
    return params.mint_denom;
  }
  return null;
}

function extractSupplyForDenom(payload: unknown, denom: string): number | null {
  if (!payload || typeof payload !== 'object') {
    return null;
  }
  const record = payload as {
    amount?: { denom?: string; amount?: unknown } | string;
    supply?: Array<{ denom?: string; amount?: unknown }>;
  };

  // /cosmos/bank/v1beta1/supply/by_denom
  if (record.amount && typeof record.amount === 'object') {
    if (record.amount.denom && record.amount.denom !== denom) {
      return null;
    }
    return parseCosmosDecimal(record.amount.amount);
  }
  // Some LCDs return `{ amount: "123" }` for by_denom
  if (typeof record.amount === 'string') {
    return parseCosmosDecimal(record.amount);
  }

  if (Array.isArray(record.supply)) {
    const match = record.supply.find((coin) => coin.denom === denom);
    return parseCosmosDecimal(match?.amount);
  }

  return null;
}

/**
 * Fetch network staking APR (%) for a Cosmos REST endpoint.
 * Uses annual provisions when available; otherwise inflation / bonded ratio.
 * Returns null when APR cannot be computed safely.
 */
export async function fetchChainAPR(restEndpoint: string): Promise<number | null> {
  const base = restEndpoint.replace(/\/+$/, '');

  const [provisionsPayload, poolPayload, distParamsPayload, inflationPayload, stakingParamsPayload] =
    await Promise.all([
      softFetchJson(`${base}/cosmos/mint/v1beta1/annual_provisions`),
      softFetchJson(`${base}/cosmos/staking/v1beta1/pool`),
      softFetchJson(`${base}/cosmos/distribution/v1beta1/params`),
      softFetchJson(`${base}/cosmos/mint/v1beta1/inflation`),
      softFetchJson(`${base}/cosmos/staking/v1beta1/params`),
    ]);

  const annualProvisions = extractAnnualProvisions(provisionsPayload);
  const bondedTokens = extractBondedTokens(poolPayload);
  const communityTax = extractCommunityTax(distParamsPayload);
  const inflation = extractInflation(inflationPayload);

  // Prefer provisions path — no supply fetch needed (same denom base units).
  const fromProvisions = computeNetworkStakingApr({
    annualProvisions,
    bondedTokens,
    communityTax,
  });
  if (fromProvisions != null) {
    return fromProvisions;
  }

  // Inflation fallback needs bonded / total supply for the bond denom.
  let bondDenom = extractBondDenom(stakingParamsPayload);
  if (!bondDenom) {
    const mintParams = await softFetchJson(`${base}/cosmos/mint/v1beta1/params`);
    bondDenom = extractBondDenom(mintParams);
  }

  let totalSupply: number | null = null;
  if (bondDenom) {
    const byDenom = await softFetchJson(
      `${base}/cosmos/bank/v1beta1/supply/by_denom?denom=${encodeURIComponent(bondDenom)}`
    );
    totalSupply = extractSupplyForDenom(byDenom, bondDenom);

    if (totalSupply == null) {
      const allSupply = await softFetchJson(`${base}/cosmos/bank/v1beta1/supply`);
      totalSupply = extractSupplyForDenom(allSupply, bondDenom);
    }
  }

  return computeNetworkStakingApr({
    inflation,
    bondedTokens,
    totalSupply,
    communityTax,
  });
}
