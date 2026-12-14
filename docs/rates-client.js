// Browser-side rates aggregation for the static (GitHub Pages) deploy.
// Mirrors src/server.js /api/rates: same sources, same payload shape,
// per-source failure isolation. All four APIs send CORS `*` (verified
// 2026-12-12). CoinGecko runs keyless here — the Analyst key is only
// ever used server-side via COINGECKO_API_KEY, never shipped to browsers.

import { ASSETS, USDC_CUSTODY, HOURS_PER_YEAR } from './src/config.js';

// api.mainnet-beta.solana.com started returning 403 to browser origins
// (2026-12-14); publicnode works with CORS. Try in order.
const RPC_URLS = [
  'https://solana-rpc.publicnode.com',
  'https://api.mainnet-beta.solana.com',
];

// Custody offsets — same decode as src/jupiter.js (Anchor IDL, 2026-12-12).
const OFFSETS = {
  assetsOwned: 222,
  assetsLocked: 230,
  minRateBps: 352,
  maxRateBps: 360,
  targetRateBps: 368,
  targetUtilizationRate: 376,
};

function decodeCustody(bytes) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const u64 = (o) => Number(view.getBigUint64(o, true));
  return {
    owned: u64(OFFSETS.assetsOwned),
    locked: u64(OFFSETS.assetsLocked),
    jumpRate: {
      minRateBps: u64(OFFSETS.minRateBps),
      maxRateBps: u64(OFFSETS.maxRateBps),
      targetRateBps: u64(OFFSETS.targetRateBps),
      targetUtilization: u64(OFFSETS.targetUtilizationRate) / 1e9,
    },
  };
}

function annualBorrowBps(jumpRate, utilization) {
  const { minRateBps, maxRateBps, targetRateBps, targetUtilization } = jumpRate;
  if (utilization < targetUtilization) {
    return minRateBps + ((targetRateBps - minRateBps) / targetUtilization) * utilization;
  }
  return (
    targetRateBps +
    ((maxRateBps - targetRateBps) / (1 - targetUtilization)) * (utilization - targetUtilization)
  );
}

async function fetchJupiterRates() {
  const entries = [
    ...Object.values(ASSETS).map((a) => [a.symbol, a.custody]),
    ['USDC', USDC_CUSTODY],
  ];
  let json = null;
  let lastErr = null;
  for (const rpcUrl of RPC_URLS) {
    try {
      const res = await fetch(rpcUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          jsonrpc: '2.0',
          id: 1,
          method: 'getMultipleAccounts',
          params: [entries.map(([, addr]) => addr), { encoding: 'base64' }],
        }),
      });
      if (!res.ok) throw new Error(`Solana RPC HTTP ${res.status}`);
      json = await res.json();
      break;
    } catch (err) {
      lastErr = err;
    }
  }
  if (!json) throw lastErr || new Error('Solana RPC unavailable');
  if (json.error) throw new Error(`Solana RPC: ${json.error.message}`);
  const custodies = {};
  entries.forEach(([symbol], i) => {
    const account = json.result.value[i];
    if (!account) throw new Error(`custody account missing for ${symbol}`);
    const bin = atob(account.data[0]);
    const bytes = Uint8Array.from(bin, (c) => c.charCodeAt(0));
    custodies[symbol] = decodeCustody(bytes);
  });

  const out = {};
  for (const symbol of Object.keys(ASSETS)) {
    const custody = custodies[symbol];
    const utilization = custody.owned > 0 ? custody.locked / custody.owned : 0;
    const annualBps = annualBorrowBps(custody.jumpRate, utilization);
    const poolRes = await fetch(
      `https://perps-api.jup.ag/v1/pool-info?mint=${ASSETS[symbol].mint}`,
    );
    if (!poolRes.ok) throw new Error(`Jupiter pool-info ${symbol} HTTP ${poolRes.status}`);
    const pool = await poolRes.json();
    out[symbol] = {
      long: {
        hourlyRate: annualBps / 10_000 / HOURS_PER_YEAR,
        utilization,
        annualBps,
        apiHourlyRate: parseFloat(pool.longBorrowRatePercent) / 100,
        apiUtilization: parseFloat(pool.longUtilizationPercent) / 100,
      },
      short: {
        hourlyRate: parseFloat(pool.shortBorrowRatePercent) / 100,
        utilization: parseFloat(pool.shortUtilizationPercent) / 100,
      },
    };
  }
  return out;
}

async function fetchPhoenixFunding() {
  const res = await fetch('https://perp-api.phoenix.trade/v1/funding/overview');
  if (!res.ok) throw new Error(`Phoenix funding overview HTTP ${res.status}`);
  const { series } = await res.json();
  const out = {};
  for (const { symbol, phoenixMarketId } of Object.values(ASSETS)) {
    const s = series.find((x) => x.marketId === phoenixMarketId || x.symbol === symbol);
    if (!s || !s.points?.length) throw new Error(`Phoenix funding series missing for ${symbol}`);
    const points = s.points;
    const last = points[points.length - 1];
    const last24 = points.slice(-24).map((p) => parseFloat(p.fundingRate));
    out[symbol] = {
      marketId: s.marketId,
      fundingBpsPerHour: parseFloat(last.fundingRate),
      avg24hBpsPerHour: last24.reduce((a, b) => a + b, 0) / last24.length,
      markPrice: parseFloat(last.markPrice),
      timestamp: last.timestamp,
      history: points.slice(-48).map((p) => ({
        timestamp: p.timestamp,
        fundingBpsPerHour: parseFloat(p.fundingRate),
      })),
    };
  }
  return out;
}

async function fetchSpot() {
  const ids = Object.values(ASSETS).map((a) => a.coingeckoId).join(',');
  const res = await fetch(
    `https://api.coingecko.com/api/v3/coins/markets?vs_currency=usd&ids=${ids}`,
  );
  if (!res.ok) throw new Error(`CoinGecko markets HTTP ${res.status}`);
  const rows = await res.json();
  const byId = Object.fromEntries(rows.map((r) => [r.id, r]));
  const out = {};
  for (const { symbol, coingeckoId } of Object.values(ASSETS)) {
    const r = byId[coingeckoId];
    if (!r) throw new Error(`CoinGecko markets missing ${coingeckoId}`);
    out[symbol] = {
      priceUsd: r.current_price,
      change24hPct: r.price_change_percentage_24h,
      volume24hUsd: r.total_volume,
      marketCapUsd: r.market_cap,
    };
  }
  return out;
}

async function fetchPhoenixVenueContext() {
  const res = await fetch('https://api.coingecko.com/api/v3/derivatives/exchanges/phoenix');
  if (!res.ok) throw new Error(`CoinGecko derivatives HTTP ${res.status}`);
  const j = await res.json();
  return {
    name: j.name,
    openInterestBtc: j.open_interest_btc,
    tradeVolume24hBtc: parseFloat(j.trade_volume_24h_btc),
    perpetualPairs: j.number_of_perpetual_pairs,
  };
}

// Sources occasionally 429/timeout on first hit (keyless CoinGecko
// especially); a quick retry clears most transient failures so the
// warning banner only shows for real outages.
async function withRetry(fn, tries = 3) {
  let lastErr;
  for (let i = 0; i < tries; i++) {
    try {
      return await fn();
    } catch (err) {
      lastErr = err;
      if (i < tries - 1) await new Promise((r) => setTimeout(r, 800 * (i + 1)));
    }
  }
  throw lastErr;
}

/** Same payload shape as GET /api/rates. */
export async function fetchRatesClient() {
  const sources = {
    jupiter: fetchJupiterRates,
    phoenix: fetchPhoenixFunding,
    spot: fetchSpot,
    phoenixVenue: fetchPhoenixVenueContext,
  };
  const settled = await Promise.allSettled(
    Object.entries(sources).map(async ([name, fn]) => [name, await withRetry(fn)]),
  );
  const payload = { fetchedAt: new Date().toISOString(), stale: false, errors: {} };
  settled.forEach((result, i) => {
    const name = Object.keys(sources)[i];
    if (result.status === 'fulfilled') payload[name] = result.value[1];
    else payload.errors[name] = String(result.reason?.message || result.reason);
  });
  return payload;
}
