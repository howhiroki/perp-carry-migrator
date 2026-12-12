# Perp Carry Migrator

Solana perp positions cost money to hold, but the two main venues quote that
cost in different units: Jupiter Perps charges an hourly **borrow rate** from
a utilization curve, Phoenix charges hourly **funding**. Neither venue will
ever show you the other's price. This tool puts both in the same unit —
**$/day for your actual position** — and answers the only question that
matters: is it worth moving, after close/open fees and price impact, and how
many days until the move pays for itself?

Assets: SOL, BTC, ETH. Read-only. No transactions, no wallet signing.

**Live demo:** https://howhiroki.github.io/perp-carry-migrator/
(static GitHub Pages build; the page fetches Jupiter, Phoenix, CoinGecko
and Solana RPC directly from your browser — all CORS-open, no API key
in the browser)

## How it works

- **Jupiter long borrow** is derived on-chain from the custody accounts
  (Anchor program `PERPHjGBqRHArX4DySjwM6UJHiR3sWAatqfdBS2qQJu`):
  utilization = `assets.locked / assets.owned`, annual rate from the
  dual-slope `jumpRateState` curve, divided by 8760 for the hourly rate.
  Verified against Jupiter's official pool-info API and the realized
  `cumulativeInterestRate` accrual slope.
- **Jupiter short borrow** comes from Jupiter's official API
  (`perps-api.jup.ag/v1/pool-info`) because short utilization also counts
  USDC lent through JLP Loans, which is not in `assets.locked`.
- **Phoenix funding** from `perp-api.phoenix.trade/v1/funding/overview`.
  `fundingRate` is bps per hour, positive = longs pay (verified against
  `fundingAmountPerUnit / markPrice`). 24h average shown alongside the
  latest hour.
- **CoinGecko** is the neutral reference layer: spot price / 24h change /
  volume per asset (`/coins/markets`), price history (`/coins/{id}/market_chart`),
  and Phoenix venue context — open interest, volume, pair count
  (`/derivatives/exchanges/phoenix`). Position sizing in token units and the
  venue-health panel both run on CoinGecko data.

## Migration math

```
carry/day (Jupiter)  = size * hourlyBorrowRate * 24        (both sides pay)
carry/day (Phoenix)  = size * fundingBpsPerHour/10000 * 24 (sign by side)
daily saving         = carry(current) - carry(other)
migration cost       = close fee + open fee + impact allowance (shown separately)
breakeven days       = migration cost / daily saving
verdict              = move if breakeven <= horizon (default 30 days)
```

Fees: Jupiter 0.06% open + 0.06% close. Phoenix 3.5 bps taker
(verified live from the exchange snapshot).

## Run

```bash
cp .env.example .env   # optional: add COINGECKO_API_KEY
npm start              # web UI at http://localhost:3000 (PORT=8080 to change)
npm run cli -- SOL long 10000 jupiter   # CLI version of the same comparison
node --test
```

The web UI is a single page served by a zero-dependency Node server
(`src/server.js`). It aggregates Jupiter borrow, Phoenix funding, and
CoinGecko context behind a cached `/api/rates` endpoint (60s cache,
per-source failure isolation, stale fallback) so the CoinGecko key
never reaches the browser. The page imports the same `src/math.js`
the tests cover — one source of truth for the numbers. Manual position
entry (asset, side, size, current venue, holding horizon) works with
no wallet; defaults load live at $10k SOL long on Jupiter, 30 days.

Zero dependencies. Node >= 20.

## Screenshots

![Verdict and carry comparison, $10k SOL long on Jupiter](screenshots/01-verdict.png)

![Mobile view](screenshots/02-mobile.png)

## How CoinGecko API is used

Spot prices and market context for every asset, price history, and Phoenix
derivatives venue data (open interest / volume / pairs) via the endpoints
listed above. Runs keyless; with `COINGECKO_API_KEY` set it uses the Pro
host and key header.

## How Solana is used

Jupiter Perps custody accounts are read directly from Solana mainnet RPC
and decoded (utilization, jump-rate curve, cumulative interest). Phoenix is
a Solana-native perp venue; its funding data is read from its public API.
