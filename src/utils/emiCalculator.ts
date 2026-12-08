/**
 * Pure financial calculation and validation logic for Loan EMI.
 * Completely decoupled from UI — zero React dependencies.
 *
 * Design decisions:
 * 1. All monetary values are handled as integer paise internally where
 *    rounding matters, but the public API works in rupees (number) with
 *    explicit half-up rounding at every currency boundary.
 * 2. Decimal arithmetic uses a scale-and-round strategy to neutralise
 *    IEEE-754 binary float drift (e.g. 0.1 + 0.2 !== 0.3).
 * 3. The amortization schedule performs a final "rounding dust"
 *    adjustment so the closing balance of the last month is exactly 0.00.
 */

// ---------------------------------------------------------------------------
// Domain types
// ---------------------------------------------------------------------------

export type TenureUnit = "years" | "months";

export interface ComputeEmiInput {
  principal: number;
  annualRate: number;
  tenureMonths: number;
}

export interface EmiInput {
  /** Principal loan amount in rupees. */
  principal: number;
  /** Annual interest rate in percent (e.g. 8.5 means 8.5 % p.a.). */
  annualRate: number;
  /** Loan tenure expressed in `tenureUnit`. */
  tenure: number;
  tenureUnit: TenureUnit;
}

export interface AmortizationRow {
  month: number;
  /** Balance at the start of the month. */
  openingBalance: number;
  /** Principal component of this EMI. */
  principalComponent: number;
  /** Interest component of this EMI. */
  interestComponent: number;
  /** Balance at the end of the month (last row is always 0.00). */
  closingBalance: number;
}

export interface EmiResult {
  monthlyEmi: number;
  totalInterest: number;
  totalPayment: number;
  /** Number of months (derived from tenure + unit). */
  tenureMonths: number;
  schedule: AmortizationRow[];
}

export type ValidationIssue =
  | "PRINCIPAL_REQUIRED"
  | "PRINCIPAL_POSITIVE"
  | "PRINCIPAL_MAX"
  | "RATE_REQUIRED"
  | "RATE_NEGATIVE"
  | "RATE_MAX"
  | "TENURE_REQUIRED"
  | "TENURE_POSITIVE"
  | "TENURE_MAX"
  | "TENURE_FRACTIONAL_MONTHS"
  | "NOT_FINITE";

export interface ValidationResult {
  valid: boolean;
  issues: ValidationIssue[];
  /** Normalised, sanitised values (only present when valid). */
  value?: {
    principal: number;
    annualRate: number;
    tenureMonths: number;
  };
}

// ---------------------------------------------------------------------------
// Business constraints (single source of truth)
// ---------------------------------------------------------------------------

export const CONSTRAINTS = {
  principal: { min: 1, max: 100_00_00_000 }, // ₹1 to ₹100 Cr (Indian digit grouping)
  annualRate: { min: 0, max: 100 }, // 0 % to 100 %
  tenureYears: { min: 1, max: 30 }, // 1 to 30 years
  tenureMonths: { min: 1, max: 360 }, // 1 to 360 months
} as const;

/** Maximum number of decimal places accepted for money / rate inputs. */
export const MAX_DECIMAL_PLACES = 2;

// ---------------------------------------------------------------------------
// Low-level numeric helpers (pure)
// ---------------------------------------------------------------------------

/**
 * Round half-up to a given number of decimal places using an epsilon-
 * corrected scale-and-truncate strategy. This avoids both the banker's
 * rounding of `toFixed` (which is implementation-defined for .5 cases in
 * some engines when using Math.round) and binary float representation
 * error.
 *
 * Examples:
 *   roundHalfUp(2.675, 2)  // 2.68  (not 2.67 as with naive toFixed)
 *   roundHalfUp(-2.675, 2) // -2.68 (sign symmetric half-up)
 */
export function roundHalfUp(value: number, decimals: number): number {
  if (!Number.isFinite(value)) return 0;
  const factor = 10 ** decimals;
  // nudge by a tiny epsilon scaled to the magnitude so that values that
  // are *exactly* representable as .5 still round up, while values that
  // are a hair below .5 because of float error (e.g. 2.67499999999999982)
  // are pushed over the boundary.
  const scaled = value * factor;
  const epsilon = Math.abs(scaled) * 1e-12 + 1e-12;
  const nudged = scaled >= 0 ? scaled + epsilon : scaled - epsilon;
  return Math.trunc(nudged + (scaled >= 0 ? 0.5 : -0.5)) / factor;
}

/**
 * Count the number of decimal digits actually present in a numeric string.
 * Returns -1 when the string is not a plain decimal number (e.g. contains
 * scientific notation, letters, etc.).
 */
export function countDecimalPlaces(raw: string): number {
  const trimmed = raw.trim();
  if (!/^-?(\d+(\.\d*)?|\.\d+)$/.test(trimmed)) return -1;
  const dotIndex = trimmed.indexOf(".");
  return dotIndex === -1 ? 0 : trimmed.length - dotIndex - 1;
}

// ---------------------------------------------------------------------------
// Validation (pure)
// ---------------------------------------------------------------------------

/**
 * Validate raw user input. Accepts numbers or numeric strings so the UI
 * can pass through whatever the user typed (including intermediate states
 * like "" or "12.") without crashing.
 *
 * This function NEVER throws; it returns a structured result.
 */
export function validateEmiInput(input: {
  principal: number | string;
  annualRate: number | string;
  tenure: number | string;
  tenureUnit: TenureUnit;
}): ValidationResult {
  const issues: ValidationIssue[] = [];

  const principalRaw = String(input.principal).trim();
  const rateRaw = String(input.annualRate).trim();
  const tenureRaw = String(input.tenure).trim();

  // 1. Principal
  if (typeof input.principal === "string" && input.principal.trim() === "") {
    issues.push("PRINCIPAL_REQUIRED");
  } else if (
    typeof input.principal === "string" &&
    countDecimalPlaces(input.principal) === -1
  ) {
    issues.push("NOT_FINITE");
  }

  // 2. Annual Rate
  if (typeof input.annualRate === "string" && input.annualRate.trim() === "") {
    issues.push("RATE_REQUIRED");
  } else if (
    typeof input.annualRate === "string" &&
    countDecimalPlaces(input.annualRate) === -1
  ) {
    issues.push("NOT_FINITE");
  }

  // 3. Tenure
  if (typeof input.tenure === "string" && input.tenure.trim() === "") {
    issues.push("TENURE_REQUIRED");
  } else if (
    typeof input.tenure === "string" &&
    countDecimalPlaces(input.tenure) === -1
  ) {
    issues.push("NOT_FINITE");
  }

  // --- Reject non-plain-decimal representations up front ---------------
  // This blocks "1e5", "0x1F", "Infinity", "NaN" spellings, etc.
  if (
    countDecimalPlaces(principalRaw) === -1 ||
    countDecimalPlaces(rateRaw) === -1 ||
    countDecimalPlaces(tenureRaw) === -1
  ) {
    issues.push("NOT_FINITE");
    return { valid: false, issues };
  }

  const principal = Number(principalRaw);
  const annualRate = Number(rateRaw);
  const tenure = Number(tenureRaw);

  if (
    !Number.isFinite(principal) ||
    !Number.isFinite(annualRate) ||
    !Number.isFinite(tenure)
  ) {
    issues.push("NOT_FINITE");
    return { valid: false, issues };
  }

  // --- Principal --------------------------------------------------------
  if (principalRaw === "") {
    issues.push("PRINCIPAL_REQUIRED");
  } else if (principal <= 0) {
    issues.push("PRINCIPAL_POSITIVE");
  } else if (principal > CONSTRAINTS.principal.max) {
    issues.push("PRINCIPAL_MAX");
  } else if (countDecimalPlaces(principalRaw) > MAX_DECIMAL_PLACES) {
    issues.push("NOT_FINITE"); // too many decimals → treat as invalid input
  }

  // --- Annual rate ------------------------------------------------------
  if (rateRaw === "") {
    issues.push("RATE_REQUIRED");
  } else if (annualRate < 0) {
    issues.push("RATE_NEGATIVE");
  } else if (annualRate > CONSTRAINTS.annualRate.max) {
    issues.push("RATE_MAX");
  } else if (countDecimalPlaces(rateRaw) > MAX_DECIMAL_PLACES) {
    issues.push("NOT_FINITE");
  }

  // --- Tenure -----------------------------------------------------------
  const tenureMonths = input.tenureUnit === "years" ? tenure * 12 : tenure;

  if (tenureRaw === "") {
    issues.push("TENURE_REQUIRED");
  } else if (tenure <= 0) {
    issues.push("TENURE_POSITIVE");
  } else if (tenureMonths > CONSTRAINTS.tenureMonths.max) {
    issues.push("TENURE_MAX");
  } else if (!Number.isInteger(tenureMonths)) {
    issues.push("TENURE_FRACTIONAL_MONTHS");
  }

  if (issues.length > 0) {
    return { valid: false, issues };
  }

  return {
    valid: true,
    issues: [],
    value: {
      principal: roundHalfUp(principal, 2),
      annualRate: roundHalfUp(annualRate, 2),
      tenureMonths,
    },
  };
}

// ---------------------------------------------------------------------------
// Core EMI computation (pure)
// ---------------------------------------------------------------------------

/**
 * Standard reducing-balance EMI:
 *   EMI = [P · r · (1+r)^n] / [(1+r)^n − 1]
 * where r = annualRate / 12 / 100 and n = tenure in months.
 *
 * For a 0 % rate the formula degenerates (0/0), so we fall back to the
 * trivially correct EMI = P / n. This is the only branch in the function.
 */
export function computeEmi(input: ComputeEmiInput): EmiResult {
  const { principal, annualRate, tenureMonths } = input;

  const monthlyRate = annualRate / 12 / 100;

  let monthlyEmi: number;
  if (monthlyRate === 0) {
    monthlyEmi = principal / tenureMonths;
  } else {
    const growthFactor = Math.pow(1 + monthlyRate, tenureMonths);
    monthlyEmi = (principal * monthlyRate * growthFactor) / (growthFactor - 1);
  }

  // Round the EMI once, up-front, to currency precision. Every downstream
  // number is derived from this canonical EMI so the schedule is internally
  // consistent.
  const emi = roundHalfUp(monthlyEmi, 2);

  // ------------------------------------------------------------------
  // Amortization schedule with rounding-dust reconciliation.
  //
  // Strategy: for months 1..n-1 compute interest on the *exact* running
  // balance, round each component to paise, and let the principal be the
  // EMI minus interest. The final month is then forced to close at 0.00
  // by paying off whatever balance remains (principal = balance, interest
  // = EMI − principal). This guarantees:
  //   • every row adds up (principal + interest === EMI ± dust)
  //   • the last closing balance is exactly 0.00
  //   • total interest + principal === total payment (± 1 paisa)
  // ------------------------------------------------------------------
  const schedule: AmortizationRow[] = [];
  let balance = principal;

  for (let month = 1; month <= tenureMonths; month++) {
    const isLastMonth = month === tenureMonths;

    const openingBalance = roundHalfUp(balance, 2);

    let interestComponent: number;
    let principalComponent: number;
    let closingBalance: number;

    if (isLastMonth) {
      // Pay off the exact remaining balance; interest is whatever is left
      // of the EMI after the principal is covered.
      principalComponent = openingBalance;
      interestComponent = roundHalfUp(emi - principalComponent, 2);
      closingBalance = 0;
    } else {
      const exactInterest = balance * monthlyRate;
      interestComponent = roundHalfUp(exactInterest, 2);
      principalComponent = roundHalfUp(emi - interestComponent, 2);
      closingBalance = roundHalfUp(balance - principalComponent, 2);
    }

    schedule.push({
      month,
      openingBalance,
      principalComponent,
      interestComponent,
      closingBalance,
    });

    balance = isLastMonth ? 0 : roundHalfUp(balance - principalComponent, 2);
  }

  // Totals derived from the schedule itself (not from EMI × n) so they
  // always reconcile with the table to the paisa.
  const totalPayment = roundHalfUp(
    schedule.reduce(
      (acc, row) => acc + row.principalComponent + row.interestComponent,
      0,
    ),
    2,
  );
  const totalInterest = roundHalfUp(
    schedule.reduce((acc, row) => acc + row.interestComponent, 0),
    2,
  );

  return {
    monthlyEmi: emi,
    totalInterest,
    totalPayment,
    tenureMonths,
    schedule,
  };
}

/**
 * Convenience wrapper: validate → compute. Returns null when invalid.
 */
export function calculateEmi(
  input: Parameters<typeof validateEmiInput>[0],
): EmiResult | null {
  const validation = validateEmiInput(input);
  if (!validation.valid || !validation.value) return null;
  return computeEmi({
    principal: validation.value.principal,
    annualRate: validation.value.annualRate,
    tenureMonths: validation.value.tenureMonths,
  });
}

// ---------------------------------------------------------------------------
// Formatting helpers (pure)
// ---------------------------------------------------------------------------

const inrFormatter = new Intl.NumberFormat("en-IN", {
  style: "currency",
  currency: "INR",
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});

/** Format a rupee amount using the Indian numbering system (lakh/crore). */
export function formatINR(amount: number): string {
  return inrFormatter.format(roundHalfUp(amount, 2));
}

/** Format a plain number with Indian digit grouping (no currency symbol). */
export function formatIndianNumber(value: number): string {
  return new Intl.NumberFormat("en-IN", { maximumFractionDigits: 2 }).format(
    value,
  );
}
