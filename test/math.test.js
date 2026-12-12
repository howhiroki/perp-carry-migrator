import { test } from 'node:test';
import assert from 'node:assert/strict';
import { jupiterCarryPerDay, phoenixCarryPerDay, migrationCost, comparePosition } from '../src/math.js';
import { annualBorrowBps, hourlyBorrowRate } from '../src/jupiter.js';

// Live snapshot 2026-12-12 ~16:42 UTC.
// SOL custody on-chain: owned/locked below, jumpRateState 1000/3500/15000
// bps annual, target utilization 80%. Phoenix SOL funding 0.12073 bps/hr.
const SOL_CUSTODY = {
  owned: 4790868369105891,
  locked: 382305788924599,
  jumpRate: { minRateBps: 1000, maxRateBps: 15000, targetRateBps: 3500, targetUtilization: 0.8 },
};
const PHOENIX_SOL_FUNDING_BPS_HR = 0.120731286651;

test('jump rate curve: below, at, and above target utilization', () => {
  const jr = SOL_CUSTODY.jumpRate;
  assert.equal(annualBorrowBps(jr, 0), 1000); // min rate
  assert.equal(annualBorrowBps(jr, 0.8), 3500); // target rate at kink
  assert.equal(annualBorrowBps(jr, 1), 15000); // max rate
  // steep slope above kink: 3500 + (11500/0.2)*0.1 = 9250
  assert.equal(annualBorrowBps(jr, 0.9), 9250);
});

test('SOL long borrow derived from live custody matches Jupiter API', () => {
  const { utilization, annualBps, hourlyRate } = hourlyBorrowRate(SOL_CUSTODY);
  // API reported longUtilizationPercent 7.99, longBorrowRatePercent 0.0014
  assert.ok(Math.abs(utilization - 0.0799) < 0.0005, `util ${utilization}`);
  assert.ok(Math.abs(annualBps - 1249.4) < 1, `annualBps ${annualBps}`);
  assert.ok(Math.abs(hourlyRate * 100 - 0.001426) < 0.00001, `hourly % ${hourlyRate * 100}`);
});

test('carry per day: $10k SOL long, both venues', () => {
  const { hourlyRate } = hourlyBorrowRate(SOL_CUSTODY);
  const jup = jupiterCarryPerDay(10_000, hourlyRate);
  const phx = phoenixCarryPerDay(10_000, 'long', PHOENIX_SOL_FUNDING_BPS_HR);
  assert.ok(Math.abs(jup - 3.42) < 0.01, `jupiter $/day ${jup}`);
  assert.ok(Math.abs(phx - 2.9) < 0.01, `phoenix $/day ${phx}`);
});

test('phoenix short receives when funding is positive', () => {
  const cost = phoenixCarryPerDay(10_000, 'short', PHOENIX_SOL_FUNDING_BPS_HR);
  assert.ok(cost < 0);
  assert.ok(Math.abs(cost + 2.9) < 0.01);
});

test('migration cost legs: jupiter -> phoenix on $10k', () => {
  const c = migrationCost(10_000, 'jupiter', 'phoenix');
  assert.ok(Math.abs(c.closeFee - 6) < 1e-9); // 0.06%
  assert.ok(Math.abs(c.openFee - 3.5) < 1e-9); // 3.5 bps taker
  assert.ok(Math.abs(c.impact - 2) < 1e-9); // 2 bps default allowance
  assert.ok(Math.abs(c.total - 11.5) < 1e-9);
});

test('worked example: $10k SOL long on Jupiter, move or stay?', () => {
  const { hourlyRate } = hourlyBorrowRate(SOL_CUSTODY);
  const r = comparePosition({
    sizeUsd: 10_000,
    side: 'long',
    currentVenue: 'jupiter',
    jupiterHourlyBorrowRate: hourlyRate,
    phoenixFundingBpsPerHour: PHOENIX_SOL_FUNDING_BPS_HR,
  });
  assert.ok(Math.abs(r.dailySaving - 0.52) < 0.02, `saving ${r.dailySaving}`);
  assert.ok(Math.abs(r.breakevenDays - 22) < 1, `breakeven ${r.breakevenDays}`);
  assert.equal(r.verdict, 'move'); // pays back inside 30-day horizon
});

test('worked example: $10k SOL short on Jupiter is a clear move', () => {
  // Jupiter short borrow from pool-info API: 0.0005%/hr (includes JLP Loans)
  const r = comparePosition({
    sizeUsd: 10_000,
    side: 'short',
    currentVenue: 'jupiter',
    jupiterHourlyBorrowRate: 0.0005 / 100,
    phoenixFundingBpsPerHour: PHOENIX_SOL_FUNDING_BPS_HR,
  });
  assert.ok(Math.abs(r.carryPerDay.jupiter - 1.2) < 0.01);
  assert.ok(Math.abs(r.dailySaving - 4.1) < 0.02, `saving ${r.dailySaving}`);
  assert.ok(r.breakevenDays < 3, `breakeven ${r.breakevenDays}`);
  assert.equal(r.verdict, 'move');
});

test('stay verdict when other venue is not cheaper', () => {
  const r = comparePosition({
    sizeUsd: 10_000,
    side: 'long',
    currentVenue: 'phoenix',
    jupiterHourlyBorrowRate: 0.001426 / 100,
    phoenixFundingBpsPerHour: PHOENIX_SOL_FUNDING_BPS_HR,
  });
  assert.ok(r.dailySaving < 0);
  assert.equal(r.breakevenDays, Infinity);
  assert.equal(r.verdict, 'stay');
});
