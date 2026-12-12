// CLI demo: live carry comparison for a manual position.
// Usage: node src/index.js [SYMBOL] [long|short] [sizeUsd] [jupiter|phoenix]
// Example: node src/index.js SOL long 10000 jupiter

import { fetchJupiterRates } from './jupiter.js';
import { fetchPhoenixFunding } from './phoenix.js';
import { fetchSpot, fetchPhoenixVenueContext } from './coingecko.js';
import { comparePosition } from './math.js';

const [symbol = 'SOL', side = 'long', sizeArg = '10000', venue = 'jupiter'] = process.argv.slice(2);
const sizeUsd = parseFloat(sizeArg);

const [jupiter, phoenix, spot, venueContext] = await Promise.all([
  fetchJupiterRates(),
  fetchPhoenixFunding(),
  fetchSpot(),
  fetchPhoenixVenueContext(),
]);

console.log(`Spot (CoinGecko): ${symbol} $${spot[symbol].priceUsd} (${spot[symbol].change24hPct.toFixed(2)}% 24h)`);
console.log(
  `Phoenix venue (CoinGecko derivatives): OI ${venueContext.openInterestBtc} BTC, ` +
    `${venueContext.perpetualPairs} perp pairs`,
);
console.log('');
console.log('Live carry rates (%/hr):');
for (const s of Object.keys(jupiter)) {
  const j = jupiter[s];
  const p = phoenix[s];
  console.log(
    `  ${s}: Jupiter long ${(j.long.hourlyRate * 100).toFixed(6)} (util ${(j.long.utilization * 100).toFixed(2)}%), ` +
      `short ${(j.short.hourlyRate * 100).toFixed(6)} (util ${(j.short.utilization * 100).toFixed(2)}%) | ` +
      `Phoenix funding ${(p.fundingBpsPerHour / 100).toFixed(6)} (24h avg ${(p.avg24hBpsPerHour / 100).toFixed(6)})`,
  );
}
console.log('');

const result = comparePosition({
  sizeUsd,
  side,
  currentVenue: venue,
  jupiterHourlyBorrowRate: jupiter[symbol][side].hourlyRate,
  phoenixFundingBpsPerHour: phoenix[symbol].fundingBpsPerHour,
});

const fmt = (n) => `$${n.toFixed(2)}`;
console.log(`${symbol} ${side} ${fmt(sizeUsd)} currently on ${venue}:`);
console.log(`  Carry/day  Jupiter ${fmt(result.carryPerDay.jupiter)}  Phoenix ${fmt(result.carryPerDay.phoenix)}`);
console.log(`  Daily saving if moved: ${fmt(result.dailySaving)}`);
console.log(
  `  Migration cost: ${fmt(result.migrationCost.total)} ` +
    `(close ${fmt(result.migrationCost.closeFee)} + open ${fmt(result.migrationCost.openFee)} + impact allowance ${fmt(result.migrationCost.impact)})`,
);
console.log(
  `  Breakeven: ${Number.isFinite(result.breakevenDays) ? result.breakevenDays.toFixed(1) + ' days' : 'never'}`,
);
console.log(`  Net over ${result.horizonDays} days: ${fmt(result.netSavingOverHorizon)}`);
console.log(`  Verdict: ${result.verdict.toUpperCase()}`);
