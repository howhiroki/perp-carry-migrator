// Static configuration: assets in scope, venue constants.
// Fee constants verified live 2026-12-12:
// - Jupiter base fee 0.06% open + 0.06% close (docs + pool-info openFeePercent).
// - Phoenix taker fee 0.00035 (3.5 bps), maker 0.00005 (0.5 bps),
//   read from perp-api.phoenix.trade/v1/exchange/snapshot markets[].takerFee.

export const ASSETS = {
  SOL: {
    symbol: 'SOL',
    coingeckoId: 'solana',
    mint: 'So11111111111111111111111111111111111111112',
    custody: '7xS2gz2bTp3fwCC7knJvUWTEU9Tycczu6VhJYKgi1wdz',
    phoenixMarketId: 1,
  },
  BTC: {
    symbol: 'BTC',
    coingeckoId: 'bitcoin',
    mint: '3NZ9JMVBmGAqocybic2c7LQCJScmgsAZ6vQqTDzcqmJh',
    custody: '5Pv3gM9JrFFH883SWAhvJC9RPYmo8UNxuFtv5bMMALkm',
    phoenixMarketId: 2,
  },
  ETH: {
    symbol: 'ETH',
    coingeckoId: 'ethereum',
    mint: '7vfCXTUXx5WJV5JADk17DUJ4ksgau7utNKj4b963voxs',
    custody: 'AQCGyheWPLeo6Qp9WpYS9m3Qj479t7R636N9ey1rEjEn',
    phoenixMarketId: 3,
  },
};

// Shorts on Jupiter borrow from the USDC custody (utilization also counts
// USDC lent through JLP Loans, so the short rate is taken from Jupiter's
// official pool-info API rather than derived from locked/owned alone).
export const USDC_CUSTODY = 'G18jKKXQwBbrHeiK3C9MRXhkHsLHf7XgCSisykV46EZa';

export const FEES = {
  jupiter: { open: 0.0006, close: 0.0006 }, // fraction of size
  phoenix: { taker: 0.00035, maker: 0.00005 },
};

// Default price-impact / slippage allowance for a migration, as a fraction
// of size. Shown separately in the UI; user-adjustable. Jupiter linear
// impact fee has a 0.01% floor; Phoenix is an order book, impact depends
// on book depth. 2 bps is a conservative small-size default.
export const DEFAULT_IMPACT_ALLOWANCE = 0.0002;

export const HOURS_PER_YEAR = 8760;
