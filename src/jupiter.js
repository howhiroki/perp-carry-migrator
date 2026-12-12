// Jupiter Perps data: borrow rates.
//
// Two routes, cross-checked live 2026-12-12:
// 1. Official API: GET https://perps-api.jup.ag/v1/pool-info?mint=<mint>
//    -> { longBorrowRatePercent, shortBorrowRatePercent,
//         longUtilizationPercent, shortUtilizationPercent, openFeePercent }
//    Rates are percent per hour, rounded to 4 dp by the API.
// 2. On-chain custody accounts (Anchor program
//    PERPHjGBqRHArX4DySjwM6UJHiR3sWAatqfdBS2qQJu). Long borrow rate is
//    derived exactly from jumpRateState + assets.locked/owned and matched
//    the API utilization to 0.01pp and the realized
//    cumulativeInterestRate slope to ~1%.
//    Short utilization also counts USDC lent through JLP Loans, which is
//    not in assets.locked, so the short rate comes from the API (route 1);
//    deriving it from locked/owned alone understates it ~5.6x.

import { ASSETS, USDC_CUSTODY, HOURS_PER_YEAR } from './config.js';

const POOL_INFO_URL = 'https://perps-api.jup.ag/v1/pool-info';
const RPC_URL = process.env.SOLANA_RPC_URL || 'https://api.mainnet-beta.solana.com';

// Custody account field offsets (bytes), from the program's Anchor IDL
// fetched on-chain 2026-12-12. Struct is 1117 bytes + 8-byte discriminator.
const OFFSETS = {
  assetsOwned: 222, // u64
  assetsLocked: 230, // u64
  cumulativeInterestRate: 262, // u128, scaled 1e9
  fundingLastUpdate: 278, // i64
  minRateBps: 352, // u64, annual bps
  maxRateBps: 360, // u64, annual bps
  targetRateBps: 368, // u64, annual bps
  targetUtilizationRate: 376, // u64, scaled 1e9 (800000000 = 80%)
};

function u64(buf, offset) {
  return Number(buf.readBigUInt64LE(offset));
}

/** Decode the fields we need from a raw Custody account buffer. */
export function decodeCustody(buf) {
  if (buf.length < 384) throw new Error(`custody account too short: ${buf.length}`);
  return {
    owned: u64(buf, OFFSETS.assetsOwned),
    locked: u64(buf, OFFSETS.assetsLocked),
    cumulativeInterestRate: Number(buf.readBigUInt64LE(OFFSETS.cumulativeInterestRate)),
    fundingLastUpdate: Number(buf.readBigInt64LE(OFFSETS.fundingLastUpdate)),
    jumpRate: {
      minRateBps: u64(buf, OFFSETS.minRateBps),
      maxRateBps: u64(buf, OFFSETS.maxRateBps),
      targetRateBps: u64(buf, OFFSETS.targetRateBps),
      targetUtilization: u64(buf, OFFSETS.targetUtilizationRate) / 1e9,
    },
  };
}

/**
 * Dual-slope (jump rate) borrow curve.
 * Returns the annual rate in bps at the given utilization (0..1).
 */
export function annualBorrowBps(jumpRate, utilization) {
  const { minRateBps, maxRateBps, targetRateBps, targetUtilization } = jumpRate;
  if (utilization < targetUtilization) {
    return minRateBps + ((targetRateBps - minRateBps) / targetUtilization) * utilization;
  }
  return (
    targetRateBps +
    ((maxRateBps - targetRateBps) / (1 - targetUtilization)) * (utilization - targetUtilization)
  );
}

/** Hourly borrow rate as a fraction (e.g. 0.00001426 = 0.001426%/hr). */
export function hourlyBorrowRate(custody) {
  const utilization = custody.owned > 0 ? custody.locked / custody.owned : 0;
  const annualBps = annualBorrowBps(custody.jumpRate, utilization);
  return { utilization, annualBps, hourlyRate: annualBps / 10_000 / HOURS_PER_YEAR };
}

async function rpc(method, params) {
  const res = await fetch(RPC_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
  });
  if (!res.ok) throw new Error(`Solana RPC ${method} HTTP ${res.status}`);
  const json = await res.json();
  if (json.error) throw new Error(`Solana RPC ${method}: ${json.error.message}`);
  return json.result;
}

/** Fetch + decode custody accounts for SOL/BTC/ETH/USDC in one RPC call. */
export async function fetchCustodies() {
  const entries = [
    ...Object.values(ASSETS).map((a) => [a.symbol, a.custody]),
    ['USDC', USDC_CUSTODY],
  ];
  const result = await rpc('getMultipleAccounts', [
    entries.map(([, addr]) => addr),
    { encoding: 'base64' },
  ]);
  const out = {};
  entries.forEach(([symbol], i) => {
    const account = result.value[i];
    if (!account) throw new Error(`custody account missing for ${symbol}`);
    out[symbol] = decodeCustody(Buffer.from(account.data[0], 'base64'));
  });
  return out;
}

/** Official pool-info for one asset: borrow %/hr and utilization per side. */
export async function fetchPoolInfo(symbol) {
  const { mint } = ASSETS[symbol];
  const res = await fetch(`${POOL_INFO_URL}?mint=${mint}`);
  if (!res.ok) throw new Error(`Jupiter pool-info ${symbol} HTTP ${res.status}`);
  const j = await res.json();
  return {
    longHourlyRate: parseFloat(j.longBorrowRatePercent) / 100,
    shortHourlyRate: parseFloat(j.shortBorrowRatePercent) / 100,
    longUtilization: parseFloat(j.longUtilizationPercent) / 100,
    shortUtilization: parseFloat(j.shortUtilizationPercent) / 100,
    openFeePercent: parseFloat(j.openFeePercent),
  };
}

/**
 * Borrow rates for all assets.
 * Long rate: derived on-chain (exact, unrounded).
 * Short rate: official API (includes JLP Loans utilization).
 * Both utilizations and the API long rate are kept for cross-check display.
 */
export async function fetchJupiterRates() {
  const custodies = await fetchCustodies();
  const out = {};
  for (const symbol of Object.keys(ASSETS)) {
    const onChain = hourlyBorrowRate(custodies[symbol]);
    const api = await fetchPoolInfo(symbol);
    out[symbol] = {
      long: {
        hourlyRate: onChain.hourlyRate,
        utilization: onChain.utilization,
        annualBps: onChain.annualBps,
        apiHourlyRate: api.longHourlyRate,
        apiUtilization: api.longUtilization,
      },
      short: {
        hourlyRate: api.shortHourlyRate,
        utilization: api.shortUtilization,
      },
    };
  }
  return out;
}
