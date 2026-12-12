// Phoenix (Ellipsis Labs) perp funding data.
//
// GET https://perp-api.phoenix.trade/v1/funding/overview
//   -> { series: [{ marketId, symbol, points: [{ timestamp,
//        fundingAmountPerUnit, markPrice, fundingRate }] }] }
// fundingRate is bps PER HOUR, positive = longs pay shorts.
// Verified live 2026-12-12: fundingAmountPerUnit / markPrice equals
// fundingRate / 10000 exactly. Funding settles hourly; do not divide by 8.
// 168 hourly points per series (7 days) — also used for the 24h average,
// which is the more honest carry estimate than a single hour.

import { ASSETS } from './config.js';

const OVERVIEW_URL = 'https://perp-api.phoenix.trade/v1/funding/overview';

export async function fetchPhoenixFunding() {
  const res = await fetch(OVERVIEW_URL);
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
      // bps per hour, positive = longs pay
      fundingBpsPerHour: parseFloat(last.fundingRate),
      avg24hBpsPerHour: last24.reduce((a, b) => a + b, 0) / last24.length,
      markPrice: parseFloat(last.markPrice),
      timestamp: last.timestamp,
      history: points.map((p) => ({
        timestamp: p.timestamp,
        fundingBpsPerHour: parseFloat(p.fundingRate),
      })),
    };
  }
  return out;
}
