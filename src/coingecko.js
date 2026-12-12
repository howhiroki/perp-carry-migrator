// CoinGecko data layer — load-bearing, not decorative:
// - /coins/markets: spot price, 24h change, volume per asset. Spot price
//   sizes positions entered in token units and anchors the carry numbers
//   to a neutral reference both venues can be checked against.
// - /coins/{id}/market_chart: price history for the asset context panel.
// - /derivatives/exchanges/phoenix: Phoenix open interest / volume / pair
//   count — venue-health context for the migration decision (Jupiter Perps
//   is not in CoinGecko derivatives data; checked 2026-12-10).
//
// Keyless by default (rate-limited). When COINGECKO_API_KEY is set (Analyst
// hackathon key), requests go to the Pro host with the key header. The key
// is read from the environment only — never hardcode it.

import { ASSETS } from './config.js';

function baseAndHeaders() {
  const key = process.env.COINGECKO_API_KEY;
  if (key) {
    return {
      base: 'https://pro-api.coingecko.com/api/v3',
      headers: { 'x-cg-pro-api-key': key },
    };
  }
  return { base: 'https://api.coingecko.com/api/v3', headers: {} };
}

async function get(path) {
  const { base, headers } = baseAndHeaders();
  const res = await fetch(`${base}${path}`, { headers });
  if (!res.ok) throw new Error(`CoinGecko ${path} HTTP ${res.status}`);
  return res.json();
}

/** Spot snapshot for SOL/BTC/ETH keyed by symbol. */
export async function fetchSpot() {
  const ids = Object.values(ASSETS).map((a) => a.coingeckoId).join(',');
  const rows = await get(`/coins/markets?vs_currency=usd&ids=${ids}`);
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

/** Price history (default 7 days, hourly) for one asset. */
export async function fetchMarketChart(symbol, days = 7) {
  const { coingeckoId } = ASSETS[symbol];
  const j = await get(`/coins/${coingeckoId}/market_chart?vs_currency=usd&days=${days}`);
  return j.prices.map(([timestampMs, priceUsd]) => ({ timestampMs, priceUsd }));
}

/** Phoenix venue context from CoinGecko derivatives data. */
export async function fetchPhoenixVenueContext() {
  const j = await get('/derivatives/exchanges/phoenix');
  return {
    name: j.name,
    openInterestBtc: j.open_interest_btc,
    tradeVolume24hBtc: parseFloat(j.trade_volume_24h_btc),
    perpetualPairs: j.number_of_perpetual_pairs,
  };
}
