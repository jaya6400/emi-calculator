/**
 * Comprehensive unit tests for the pure EMI calculation & validation module.
 *
 * Coverage targets:
 *  • Standard reducing-balance loans (known reference values)
 *  • 0 % interest fallback (no NaN / Infinity)
 *  • 1-month tenure (boundary)
 *  • Decimal interest rates
 *  • Floating-point precision (half-up rounding, dust reconciliation)
 *  • Invalid / boundary inputs (negative, zero, NaN, scientific notation,
 *    excessive decimals, unrealistic magnitudes)
 *  • Tenure unit conversion (years ↔ months)
 */

import { describe, it, expect } from 'vitest';
import {
  calculateEmi,
  computeEmi,
  CONSTRAINTS,
  countDecimalPlaces,
  formatINR,
  roundHalfUp,
  validateEmiInput,
  type ComputeEmiInput,
} from './emiCalculator';

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

/** Reference EMI from an independent source / hand calculation. */
function expectEmiClose(
  result: ReturnType<typeof computeEmi>,
  expectedEmi: number,
  tolerance = 0.02,
) {
  expect(Math.abs(result.monthlyEmi - expectedEmi)).toBeLessThanOrEqual(tolerance);
}

// ---------------------------------------------------------------------------
// roundHalfUp
// ---------------------------------------------------------------------------

describe('roundHalfUp', () => {
  it('rounds exact .5 cases up', () => {
    expect(roundHalfUp(2.5, 0)).toBe(3);
    expect(roundHalfUp(0.125, 2)).toBe(0.13);
    expect(roundHalfUp(1.005, 2)).toBe(1.01);
  });

  it('handles the classic 2.675 float-representation case', () => {
    // 2.675 is stored as 2.67499999999999982… in IEEE-754.
    // Naive toFixed(2) gives "2.67"; half-up must give 2.68.
    expect(roundHalfUp(2.675, 2)).toBe(2.68);
  });

  it('rounds negative values symmetrically (away from zero at .5)', () => {
    expect(roundHalfUp(-2.675, 2)).toBe(-2.68);
    expect(roundHalfUp(-0.125, 2)).toBe(-0.13);
  });

  it('truncates extra precision correctly', () => {
    expect(roundHalfUp(3.14159, 2)).toBe(3.14);
    expect(roundHalfUp(3.14159, 4)).toBe(3.1416);
  });

  it('returns 0 for non-finite input', () => {
    expect(roundHalfUp(NaN, 2)).toBe(0);
    expect(roundHalfUp(Infinity, 2)).toBe(0);
  });

  it('is idempotent on already-rounded values', () => {
    expect(roundHalfUp(1234.56, 2)).toBe(1234.56);
  });
});

// ---------------------------------------------------------------------------
// countDecimalPlaces
// ---------------------------------------------------------------------------

describe('countDecimalPlaces', () => {
  it('counts decimals in plain numbers', () => {
    expect(countDecimalPlaces('12')).toBe(0);
    expect(countDecimalPlaces('12.3')).toBe(1);
    expect(countDecimalPlaces('12.34')).toBe(2);
    expect(countDecimalPlaces('0.001')).toBe(3);
  });

  it('accepts a leading dot and trailing dot', () => {
    expect(countDecimalPlaces('.5')).toBe(1);
    expect(countDecimalPlaces('12.')).toBe(0);
  });

  it('rejects scientific notation with -1', () => {
    expect(countDecimalPlaces('1e5')).toBe(-1);
    expect(countDecimalPlaces('1.5e-3')).toBe(-1);
    expect(countDecimalPlaces('1E5')).toBe(-1);
  });

  it('rejects non-numeric garbage with -1', () => {
    expect(countDecimalPlaces('abc')).toBe(-1);
    expect(countDecimalPlaces('12a')).toBe(-1);
    expect(countDecimalPlaces('NaN')).toBe(-1);
    expect(countDecimalPlaces('Infinity')).toBe(-1);
    expect(countDecimalPlaces('0x1F')).toBe(-1);
    expect(countDecimalPlaces('1,000')).toBe(-1);
  });
});

// ---------------------------------------------------------------------------
// validateEmiInput
// ---------------------------------------------------------------------------

describe('validateEmiInput', () => {
  it('accepts a standard valid input', () => {
    const result = validateEmiInput({
      principal: '500000',
      annualRate: '8.5',
      tenure: '5',
      tenureUnit: 'years',
    });
    expect(result.valid).toBe(true);
    expect(result.value).toEqual({ principal: 500000, annualRate: 8.5, tenureMonths: 60 });
  });

  it('converts years to months', () => {
    const r = validateEmiInput({
      principal: '100000', annualRate: '10', tenure: '2', tenureUnit: 'years',
    });
    expect(r.value?.tenureMonths).toBe(24);
  });

  it('accepts months directly', () => {
    const r = validateEmiInput({
      principal: '100000', annualRate: '10', tenure: '7', tenureUnit: 'months',
    });
    expect(r.value?.tenureMonths).toBe(7);
  });

  // ---- principal ----------------------------------------------------------

  it('rejects empty principal', () => {
    const r = validateEmiInput({ principal: '', annualRate: '8', tenure: '1', tenureUnit: 'years' });
    expect(r.valid).toBe(false);
    expect(r.issues).toContain('PRINCIPAL_REQUIRED');
  });

  it('rejects zero principal', () => {
    const r = validateEmiInput({ principal: '0', annualRate: '8', tenure: '1', tenureUnit: 'years' });
    expect(r.issues).toContain('PRINCIPAL_POSITIVE');
  });

  it('rejects negative principal', () => {
    const r = validateEmiInput({ principal: '-5000', annualRate: '8', tenure: '1', tenureUnit: 'years' });
    expect(r.issues).toContain('PRINCIPAL_POSITIVE');
  });

  it('rejects principal above ₹100 Cr', () => {
    const over = String(CONSTRAINTS.principal.max + 1);
    const r = validateEmiInput({ principal: over, annualRate: '8', tenure: '1', tenureUnit: 'years' });
    expect(r.issues).toContain('PRINCIPAL_MAX');
  });

  it('accepts principal exactly at ₹100 Cr', () => {
    const r = validateEmiInput({
      principal: String(CONSTRAINTS.principal.max),
      annualRate: '8', tenure: '1', tenureUnit: 'years',
    });
    expect(r.valid).toBe(true);
  });

  // ---- rate ---------------------------------------------------------------

  it('accepts 0% rate', () => {
    const r = validateEmiInput({ principal: '100000', annualRate: '0', tenure: '1', tenureUnit: 'years' });
    expect(r.valid).toBe(true);
  });

  it('rejects negative rate', () => {
    const r = validateEmiInput({ principal: '100000', annualRate: '-1', tenure: '1', tenureUnit: 'years' });
    expect(r.issues).toContain('RATE_NEGATIVE');
  });

  it('rejects rate above 100%', () => {
    const r = validateEmiInput({ principal: '100000', annualRate: '100.01', tenure: '1', tenureUnit: 'years' });
    expect(r.issues).toContain('RATE_MAX');
  });

  it('accepts rate exactly at 100%', () => {
    const r = validateEmiInput({ principal: '100000', annualRate: '100', tenure: '1', tenureUnit: 'years' });
    expect(r.valid).toBe(true);
  });

  // ---- tenure -------------------------------------------------------------

  it('rejects zero tenure', () => {
    const r = validateEmiInput({ principal: '100000', annualRate: '8', tenure: '0', tenureUnit: 'years' });
    expect(r.issues).toContain('TENURE_POSITIVE');
  });

  it('rejects tenure above 30 years / 360 months', () => {
    const r1 = validateEmiInput({ principal: '100000', annualRate: '8', tenure: '31', tenureUnit: 'years' });
    expect(r1.issues).toContain('TENURE_MAX');
    const r2 = validateEmiInput({ principal: '100000', annualRate: '8', tenure: '361', tenureUnit: 'months' });
    expect(r2.issues).toContain('TENURE_MAX');
  });

  it('rejects fractional months', () => {
    const r = validateEmiInput({ principal: '100000', annualRate: '8', tenure: '1.5', tenureUnit: 'months' });
    expect(r.issues).toContain('TENURE_FRACTIONAL_MONTHS');
  });

  it('rejects fractional years that produce fractional months', () => {
    // 1.1 years = 13.2 months → invalid
    const r = validateEmiInput({ principal: '100000', annualRate: '8', tenure: '1.1', tenureUnit: 'years' });
    expect(r.issues).toContain('TENURE_FRACTIONAL_MONTHS');
  });

  it('accepts fractional years that land on whole months', () => {
    const r = validateEmiInput({ principal: '100000', annualRate: '8', tenure: '2.5', tenureUnit: 'years' });
    expect(r.valid).toBe(true);
    expect(r.value?.tenureMonths).toBe(30);
  });

  // ---- representation attacks ---------------------------------------------

  it('rejects scientific notation', () => {
    const r = validateEmiInput({ principal: '1e5', annualRate: '8', tenure: '1', tenureUnit: 'years' });
    expect(r.valid).toBe(false);
    expect(r.issues).toContain('NOT_FINITE');
  });

  it('rejects spelled-out NaN / Infinity', () => {
    const r1 = validateEmiInput({ principal: 'NaN', annualRate: '8', tenure: '1', tenureUnit: 'years' });
    expect(r1.issues).toContain('NOT_FINITE');
    const r2 = validateEmiInput({ principal: 'Infinity', annualRate: '8', tenure: '1', tenureUnit: 'years' });
    expect(r2.issues).toContain('NOT_FINITE');
  });

  it('rejects more than 2 decimal places', () => {
    const r = validateEmiInput({ principal: '100.999', annualRate: '8', tenure: '1', tenureUnit: 'years' });
    expect(r.valid).toBe(false);
  });

  it('accepts numbers as well as strings', () => {
    const r = validateEmiInput({ principal: 250000, annualRate: 9.25, tenure: 10, tenureUnit: 'years' });
    expect(r.valid).toBe(true);
    expect(r.value?.tenureMonths).toBe(120);
  });
});

// ---------------------------------------------------------------------------
// computeEmi — standard loans
// ---------------------------------------------------------------------------

describe('computeEmi — standard reducing balance', () => {
  it('computes EMI for ₹500,000 @ 8.5% for 5 years', () => {
    const result = computeEmi({ principal: 500000, annualRate: 8.5, tenureMonths: 60 });
    // Standard nominal monthly rate r = 8.5 / 12 / 100 -> EMI = ₹10,258.27
    expectEmiClose(result, 10258.27, 0.05);
    expect(result.tenureMonths).toBe(60);
    expect(result.schedule).toHaveLength(60);
  });

  it('computes EMI for ₹1,00,000 @ 12% for 1 year', () => {
    const result = computeEmi({ principal: 100000, annualRate: 12, tenureMonths: 12 });
    // Reference: EMI = ₹8,884.88
    expectEmiClose(result, 8884.88, 0.05);
  });

  it('computes EMI for ₹750,000 @ 9.25% for 20 years', () => {
    const result = computeEmi({ principal: 750000, annualRate: 9.25, tenureMonths: 240 });
    // Standard nominal monthly rate r = 9.25 / 12 / 100 -> EMI = ₹6,869.00
    expectEmiClose(result, 6869.00, 0.05);
  });

  it('total payment = principal + total interest', () => {
    const result = computeEmi({ principal: 500000, annualRate: 8.5, tenureMonths: 60 });
    expect(
      roundHalfUp(result.totalPayment - result.totalInterest, 2),
    ).toBe(500000);
  });

  it('interest dominates early months, principal dominates late months', () => {
    // Use a 20-year (240-month) tenure where early interest exceeds principal
    const result = computeEmi({ principal: 500000, annualRate: 8.5, tenureMonths: 240 });
    const first = result.schedule[0];
    const last = result.schedule[result.schedule.length - 1];
    expect(first.interestComponent).toBeGreaterThan(first.principalComponent);
    expect(last.principalComponent).toBeGreaterThan(last.interestComponent);
  });
});

// ---------------------------------------------------------------------------
// computeEmi — 0% interest
// ---------------------------------------------------------------------------

describe('computeEmi — 0% interest', () => {
  it('falls back to principal / tenure without NaN or Infinity', () => {
    const result = computeEmi({ principal: 120000, annualRate: 0, tenureMonths: 12 });
    expect(Number.isFinite(result.monthlyEmi)).toBe(true);
    expect(result.monthlyEmi).toBe(10000);
  });

  it('has zero interest on every row', () => {
    const result = computeEmi({ principal: 120000, annualRate: 0, tenureMonths: 12 });
    expect(result.totalInterest).toBe(0);
    for (const row of result.schedule) {
      expect(row.interestComponent).toBe(0);
    }
  });

  it('total payment equals principal exactly', () => {
    const result = computeEmi({ principal: 99999.99, annualRate: 0, tenureMonths: 3 });
    expect(result.totalPayment).toBe(99999.99);
    expect(result.totalInterest).toBe(0);
  });
});

// ---------------------------------------------------------------------------
// computeEmi — boundary tenures
// ---------------------------------------------------------------------------

describe('computeEmi — boundary tenures', () => {
  it('handles 1-month tenure', () => {
    const result = computeEmi({ principal: 50000, annualRate: 12, tenureMonths: 1 });
    // One month of interest on ₹50,000 @ 1% monthly = ₹500 → EMI ₹50,500
    expect(result.monthlyEmi).toBe(50500);
    expect(result.schedule).toHaveLength(1);
    expect(result.schedule[0].closingBalance).toBe(0);
    expect(result.totalInterest).toBe(500);
  });

  it('handles 360-month tenure without overflow', () => {
    const result = computeEmi({ principal: 1000000, annualRate: 7.5, tenureMonths: 360 });
    expect(Number.isFinite(result.monthlyEmi)).toBe(true);
    expect(result.schedule).toHaveLength(360);
    expect(result.schedule[359].closingBalance).toBe(0);
  });
});

// ---------------------------------------------------------------------------
// computeEmi — decimal rates
// ---------------------------------------------------------------------------

describe('computeEmi — decimal interest rates', () => {
  it('handles 8.35% correctly', () => {
    const result = computeEmi({ principal: 300000, annualRate: 8.35, tenureMonths: 36 });
    expect(Number.isFinite(result.monthlyEmi)).toBe(true);
    // Standard nominal monthly rate r = 8.35 / 12 / 100 -> EMI = ₹9,449.42
    expectEmiClose(result, 9449.42, 0.05);
  });

  it('handles very small non-zero rate (0.01%)', () => {
    const result = computeEmi({ principal: 100000, annualRate: 0.01, tenureMonths: 12 });
    expect(Number.isFinite(result.monthlyEmi)).toBe(true);
    // EMI ≈ principal/12 + tiny interest ≈ 8333.33 + ~0.46
    expect(result.monthlyEmi).toBeGreaterThan(8333.33);
    expect(result.totalInterest).toBeGreaterThan(0);
  });
});

// ---------------------------------------------------------------------------
// computeEmi — schedule integrity & rounding dust
// ---------------------------------------------------------------------------

describe("computeEmi — schedule integrity", () => {
  it("final closing balance is exactly 0.00", () => {
    const cases: ComputeEmiInput[] = [
      { principal: 500000, annualRate: 8.5, tenureMonths: 60 },
      { principal: 123456.78, annualRate: 9.99, tenureMonths: 37 },
      { principal: 99999.99, annualRate: 0, tenureMonths: 7 },
      { principal: 1000000, annualRate: 7.5, tenureMonths: 360 },
      { principal: 50000, annualRate: 12, tenureMonths: 1 },
    ];

    for (const c of cases) {
      const result = computeEmi(c);
      const last = result.schedule[result.schedule.length - 1];
      expect(last.closingBalance).toBe(0);
    }
  });

  it("every row: opening − principal = closing (± 1 paisa float tolerance)", () => {
    const result = computeEmi({
      principal: 123456.78,
      annualRate: 9.99,
      tenureMonths: 37,
    });
    for (const row of result.schedule.slice(0, -1)) {
      const drift = Math.abs(
        roundHalfUp(row.openingBalance - row.principalComponent, 2) -
          row.closingBalance,
      );
      expect(drift).toBeLessThanOrEqual(0.011);
    }
  });

  it("sum of principal components equals principal (± 1 paisa)", () => {
    const result = computeEmi({
      principal: 123456.78,
      annualRate: 9.99,
      tenureMonths: 37,
    });
    const principalSum = roundHalfUp(
      result.schedule.reduce((a, r) => a + r.principalComponent, 0),
      2,
    );
    expect(Math.abs(principalSum - 123456.78)).toBeLessThanOrEqual(0.011);
  });

  it("sum of schedule payments equals total payment (± 1 paisa)", () => {
    const result = computeEmi({
      principal: 500000,
      annualRate: 8.5,
      tenureMonths: 60,
    });
    const scheduleTotal = roundHalfUp(
      result.schedule.reduce(
        (a, r) => a + r.principalComponent + r.interestComponent,
        0,
      ),
      2,
    );
    expect(Math.abs(scheduleTotal - result.totalPayment)).toBeLessThanOrEqual(
      0.011,
    );
  });

  it("EMI × tenure approximates total payment (dust ≤ a few paise per month)", () => {
    const result = computeEmi({
      principal: 500000,
      annualRate: 8.5,
      tenureMonths: 60,
    });
    const diff = Math.abs(result.monthlyEmi * 60 - result.totalPayment);
    // Dust is bounded by tenure × 0.01 (one paisa per month max)
    expect(diff).toBeLessThanOrEqual(60 * 0.01 + 0.02);
  });
});

// ---------------------------------------------------------------------------
// calculateEmi — end-to-end
// ---------------------------------------------------------------------------

describe('calculateEmi', () => {
  it('returns null for invalid input', () => {
    expect(calculateEmi({ principal: '-1', annualRate: '8', tenure: '1', tenureUnit: 'years' })).toBeNull();
    expect(calculateEmi({ principal: '', annualRate: '8', tenure: '1', tenureUnit: 'years' })).toBeNull();
    expect(calculateEmi({ principal: '1e5', annualRate: '8', tenure: '1', tenureUnit: 'years' })).toBeNull();
  });

  it('returns a full result for valid input', () => {
    const result = calculateEmi({ principal: '500000', annualRate: '8.5', tenure: '5', tenureUnit: 'years' });
    expect(result).not.toBeNull();
    expect(result!.schedule).toHaveLength(60);
  });
});

// ---------------------------------------------------------------------------
// formatINR
// ---------------------------------------------------------------------------

describe('formatINR', () => {
  it('formats with Indian digit grouping', () => {
    expect(formatINR(100000)).toBe('₹1,00,000.00');
    expect(formatINR(10000000)).toBe('₹1,00,00,000.00');
    expect(formatINR(1234.5)).toBe('₹1,234.50');
  });
});
