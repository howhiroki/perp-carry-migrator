// Core carry / migration math. Pure functions, no I/O.
//
// Conventions:
// - All rates are fractions per hour unless named otherwise.
// - Carry is signed from the position holder's perspective as a COST:
//   positive = you pay per day, negative = you receive per day.
// - Jupiter borrow: both sides always pay (cost > 0).
// - Phoenix funding: positive fundingRate = longs pay shorts, so a long's
//   cost is +rate and a short's cost is -rate.

import { FEES, DEFAULT_IMPACT_ALLOWANCE } from './config.js';

/** $/day carry cost on Jupiter Perps. hourlyBorrowRate is a fraction/hr. */
export function jupiterCarryPerDay(sizeUsd, hourlyBorrowRate) {
  return sizeUsd * hourlyBorrowRate * 24;
}

/**
 * $/day carry cost on Phoenix.
 * fundingBpsPerHour is the API's fundingRate field: bps per hour,
 * positive = longs pay. Verified live 2026-12-12 against
 * fundingAmountPerUnit / markPrice.
 */
export function phoenixCarryPerDay(sizeUsd, side, fundingBpsPerHour) {
  const hourlyFraction = fundingBpsPerHour / 10_000;
  const signed = side === 'long' ? hourlyFraction : -hourlyFraction;
  return sizeUsd * signed * 24;
}

/**
 * One-off cost to move a position between venues.
 * Returns the fee legs and the impact allowance separately so the UI can
 * show the estimate honestly instead of hiding it in one number.
 */
export function migrationCost(sizeUsd, from, to, impactAllowance = DEFAULT_IMPACT_ALLOWANCE) {
  const closeFeeRate = from === 'jupiter' ? FEES.jupiter.close : FEES.phoenix.taker;
  const openFeeRate = to === 'jupiter' ? FEES.jupiter.open : FEES.phoenix.taker;
  const closeFee = sizeUsd * closeFeeRate;
  const openFee = sizeUsd * openFeeRate;
  const impact = sizeUsd * impactAllowance;
  return { closeFee, openFee, impact, total: closeFee + openFee + impact };
}

/**
 * Full comparison for one position.
 * input: { sizeUsd, side, currentVenue: 'jupiter'|'phoenix',
 *          jupiterHourlyBorrowRate (fraction/hr, for this side),
 *          phoenixFundingBpsPerHour,
 *          impactAllowance? , horizonDays? }
 */
export function comparePosition(input) {
  const {
    sizeUsd,
    side,
    currentVenue,
    jupiterHourlyBorrowRate,
    phoenixFundingBpsPerHour,
    impactAllowance = DEFAULT_IMPACT_ALLOWANCE,
    horizonDays = 30,
  } = input;

  const carry = {
    jupiter: jupiterCarryPerDay(sizeUsd, jupiterHourlyBorrowRate),
    phoenix: phoenixCarryPerDay(sizeUsd, side, phoenixFundingBpsPerHour),
  };
  const otherVenue = currentVenue === 'jupiter' ? 'phoenix' : 'jupiter';
  const dailySaving = carry[currentVenue] - carry[otherVenue];
  const cost = migrationCost(sizeUsd, currentVenue, otherVenue, impactAllowance);
  const breakevenDays = dailySaving > 0 ? cost.total / dailySaving : Infinity;
  const netSavingOverHorizon = dailySaving * horizonDays - cost.total;

  let verdict;
  if (dailySaving <= 0) verdict = 'stay'; // other venue is not cheaper
  else if (breakevenDays <= horizonDays) verdict = 'move';
  else verdict = 'stay'; // cheaper per day, but migration cost eats it

  return {
    sizeUsd,
    side,
    currentVenue,
    otherVenue,
    carryPerDay: carry,
    dailySaving,
    migrationCost: cost,
    breakevenDays,
    horizonDays,
    netSavingOverHorizon,
    verdict,
  };
}
