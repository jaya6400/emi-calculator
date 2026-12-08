/**
 * EmiCalculator — presentational React component.
 *
 * Architecture notes:
 * • All financial math lives in `src/utils/emiCalculator.ts` (pure, UI-free).
 * • This component only manages typing state, delegates validation, and
 *   renders results. It never performs arithmetic on money itself.
 * • Inputs are kept as strings while typing so users can clear the field
 *   or type intermediate values ("12.") without the component crashing or
 *   flashing NaN. Validation runs on every change but errors are only
 *   surfaced on blur / submit to avoid noisy red borders mid-typing.
 */

import { useMemo, useState } from 'react';
import {
  calculateEmi,
  CONSTRAINTS,
  countDecimalPlaces,
  formatINR,
  formatIndianNumber,
  type TenureUnit,
  type ValidationIssue,
} from '../utils/emiCalculator';
import './EmiCalculator.css';

// ---------------------------------------------------------------------------
// Human-readable error messages
// ---------------------------------------------------------------------------

const ISSUE_MESSAGES: Record<ValidationIssue, string> = {
  PRINCIPAL_REQUIRED: 'Loan amount is required.',
  PRINCIPAL_POSITIVE: 'Loan amount must be greater than ₹0.',
  PRINCIPAL_MAX: `Loan amount cannot exceed ${formatINR(CONSTRAINTS.principal.max)} (₹100 Cr).`,
  RATE_REQUIRED: 'Interest rate is required.',
  RATE_NEGATIVE: 'Interest rate cannot be negative.',
  RATE_MAX: 'Interest rate cannot exceed 100%.',
  TENURE_REQUIRED: 'Tenure is required.',
  TENURE_POSITIVE: 'Tenure must be at least 1.',
  TENURE_MAX:
    'Tenure cannot exceed 30 years (360 months).',
  TENURE_FRACTIONAL_MONTHS: 'Tenure must be a whole number of months.',
  NOT_FINITE: 'Please enter a valid number (no letters or scientific notation).',
};

// ---------------------------------------------------------------------------
// Small presentational helpers
// ---------------------------------------------------------------------------

function FieldError({ issues }: { issues: ValidationIssue[] }) {
  if (issues.length === 0) return null;
  return (
    <p className="field-error" role="alert">
      {issues.map((issue) => (
        <span key={issue} className="field-error__item">
          {ISSUE_MESSAGES[issue]}
        </span>
      ))}
    </p>
  );
}

function RatioBar({ principal, interest }: { principal: number; interest: number }) {
  const total = principal + interest;
  if (total <= 0) return null;
  const principalPct = (principal / total) * 100;
  const interestPct = (interest / total) * 100;
  return (
    <div className="ratio-bar" aria-label="Principal vs interest split">
      <div
        className="ratio-bar__segment ratio-bar__segment--principal"
        style={{ width: `${principalPct}%` }}
        title={`Principal ${principalPct.toFixed(1)}%`}
      />
      <div
        className="ratio-bar__segment ratio-bar__segment--interest"
        style={{ width: `${interestPct}%` }}
        title={`Interest ${interestPct.toFixed(1)}%`}
      />
    </div>
  );
}

// ---------------------------------------------------------------------------
// Main component
// ---------------------------------------------------------------------------

interface FieldState {
  value: string;
  touched: boolean;
}

export default function EmiCalculator() {
  const [principal, setPrincipal] = useState<FieldState>({ value: '500000', touched: false });
  const [annualRate, setAnnualRate] = useState<FieldState>({ value: '8.5', touched: false });
  const [tenure, setTenure] = useState<FieldState>({ value: '5', touched: false });
  const [tenureUnit, setTenureUnit] = useState<TenureUnit>('years');
  const [showSchedule, setShowSchedule] = useState(false);

  // --- derived, memoised result ------------------------------------------
  const result = useMemo(
    () =>
      calculateEmi({
        principal: principal.value,
        annualRate: annualRate.value,
        tenure: tenure.value,
        tenureUnit,
      }),
    [principal.value, annualRate.value, tenure.value, tenureUnit],
  );

  // --- per-field validation (runs every render, cheap) ---------------------
  const principalIssues = useMemo(() => {
    if (!principal.touched && principal.value !== '') return [];
    return validateField('principal', principal.value);
  }, [principal]);

  const rateIssues = useMemo(() => {
    if (!annualRate.touched && annualRate.value !== '') return [];
    return validateField('rate', annualRate.value);
  }, [annualRate]);

  const tenureIssues = useMemo(() => {
    if (!tenure.touched && tenure.value !== '') return [];
    return validateField('tenure', tenure.value, tenureUnit);
  }, [tenure, tenureUnit]);

  // --- input change handlers ----------------------------------------------
  // Block invalid keystrokes at the source: anything that isn't a digit,
  // at most one dot, and at most 2 decimal places is rejected before it
  // reaches state. This prevents "e", "-", "1.234" etc. from ever appearing.
  function makeChangeHandler(
    setter: React.Dispatch<React.SetStateAction<FieldState>>,
    maxDecimals = 2,
  ) {
    return (e: React.ChangeEvent<HTMLInputElement>) => {
      const raw = e.target.value;
      if (raw === '') {
        setter((s) => ({ ...s, value: '' }));
        return;
      }
      if (countDecimalPlaces(raw) === -1 || countDecimalPlaces(raw) > maxDecimals) {
        return; // reject the keystroke entirely
      }
      setter((s) => ({ ...s, value: raw }));
    };
  }

  const handlePrincipalChange = makeChangeHandler(setPrincipal);
  const handleRateChange = makeChangeHandler(setAnnualRate);
  const handleTenureChange = makeChangeHandler(setTenure, 2);

  const markTouched = (setter: React.Dispatch<React.SetStateAction<FieldState>>) => () =>
    setter((s) => ({ ...s, touched: true }));

  // --- tenure unit toggle ---------------------------------------------------
  function toggleTenureUnit(next: TenureUnit) {
    if (next === tenureUnit) return;
    setTenureUnit(next);
    setTenure((s) => {
      const num = Number(s.value);
      if (!Number.isFinite(num) || s.value.trim() === '') return s;
      const months = tenureUnit === 'years' ? num * 12 : num / 12;
      // Round to a sensible precision when converting years → months can
      // produce a fraction (e.g. 2.5 years = 30 months, fine; but 0.1 years
      // = 1.2 months which we round to 1).
      const nextValue =
        next === 'months'
          ? String(Math.round(months))
          : String(Math.round(months * 100) / 100);
      return { ...s, value: nextValue };
    });
  }

  const hasAnyError =
    principalIssues.length > 0 || rateIssues.length > 0 || tenureIssues.length > 0;

  return (
    <div className="emi-calculator">
      <header className="emi-calculator__header">
        <h1>Loan EMI Calculator</h1>
        <p className="emi-calculator__subtitle">
          Reducing-balance EMI with a month-by-month amortization schedule.
        </p>
      </header>

      <div className="emi-calculator__body">
        {/* ---------------- Input panel ---------------- */}
        <section className="emi-calculator__inputs" aria-label="Loan inputs">
          <div className={`field ${principalIssues.length ? 'field--invalid' : ''}`}>
            <label htmlFor="principal">Loan Amount (₹)</label>
            <input
              id="principal"
              inputMode="decimal"
              autoComplete="off"
              placeholder="e.g. 500000"
              value={principal.value}
              onChange={handlePrincipalChange}
              onBlur={markTouched(setPrincipal)}
              aria-invalid={principalIssues.length > 0}
            />
            <FieldError issues={principal.touched ? principalIssues : []} />
          </div>

          <div className={`field ${rateIssues.length ? 'field--invalid' : ''}`}>
            <label htmlFor="rate">Interest Rate (% p.a.)</label>
            <input
              id="rate"
              inputMode="decimal"
              autoComplete="off"
              placeholder="e.g. 8.5"
              value={annualRate.value}
              onChange={handleRateChange}
              onBlur={markTouched(setAnnualRate)}
              aria-invalid={rateIssues.length > 0}
            />
            <FieldError issues={annualRate.touched ? rateIssues : []} />
          </div>

          <div className={`field ${tenureIssues.length ? 'field--invalid' : ''}`}>
            <label htmlFor="tenure">Tenure</label>
            <div className="field__tenure-row">
              <input
                id="tenure"
                inputMode="numeric"
                autoComplete="off"
                placeholder="e.g. 5"
                value={tenure.value}
                onChange={handleTenureChange}
                onBlur={markTouched(setTenure)}
                aria-invalid={tenureIssues.length > 0}
              />
              <div className="unit-toggle" role="group" aria-label="Tenure unit">
                <button
                  type="button"
                  className={tenureUnit === 'years' ? 'unit-toggle__btn unit-toggle__btn--active' : 'unit-toggle__btn'}
                  onClick={() => toggleTenureUnit('years')}
                >
                  Years
                </button>
                <button
                  type="button"
                  className={tenureUnit === 'months' ? 'unit-toggle__btn unit-toggle__btn--active' : 'unit-toggle__btn'}
                  onClick={() => toggleTenureUnit('months')}
                >
                  Months
                </button>
              </div>
            </div>
            <FieldError issues={tenure.touched ? tenureIssues : []} />
          </div>
        </section>

        {/* ---------------- Results panel ---------------- */}
        <section className="emi-calculator__results" aria-label="EMI results" aria-live="polite">
          {!result || hasAnyError ? (
            <div className="results-placeholder">
              <p>Enter valid loan details to see your EMI.</p>
            </div>
          ) : (
            <>
              <div className="result-hero">
                <span className="result-hero__label">Monthly EMI</span>
                <span className="result-hero__value">{formatINR(result.monthlyEmi)}</span>
              </div>

              <dl className="result-grid">
                <div className="result-grid__item">
                  <dt>Principal Amount</dt>
                  <dd>{formatINR(result.schedule[0]?.openingBalance ?? 0)}</dd>
                </div>
                <div className="result-grid__item">
                  <dt>Total Interest</dt>
                  <dd>{formatINR(result.totalInterest)}</dd>
                </div>
                <div className="result-grid__item">
                  <dt>Total Payment</dt>
                  <dd>{formatINR(result.totalPayment)}</dd>
                </div>
                <div className="result-grid__item">
                  <dt>Tenure</dt>
                  <dd>
                    {result.tenureMonths} month{result.tenureMonths === 1 ? '' : 's'}
                  </dd>
                </div>
              </dl>

              <div className="ratio-section">
                <div className="ratio-section__legend">
                  <span className="legend legend--principal">
                    Principal {formatIndianNumber(result.schedule[0]?.openingBalance ?? 0)}
                  </span>
                  <span className="legend legend--interest">
                    Interest {formatIndianNumber(result.totalInterest)}
                  </span>
                </div>
                <RatioBar
                  principal={result.schedule[0]?.openingBalance ?? 0}
                  interest={result.totalInterest}
                />
              </div>

              <button
                type="button"
                className="schedule-toggle"
                onClick={() => setShowSchedule((s) => !s)}
                aria-expanded={showSchedule}
              >
                {showSchedule ? '▲ Hide Amortization Schedule' : '▼ Show Amortization Schedule'}
              </button>

              {showSchedule && (
                <div className="schedule-wrapper">
                  <table className="schedule-table">
                    <thead>
                      <tr>
                        <th>Month</th>
                        <th>Opening Balance (₹)</th>
                        <th>Principal (₹)</th>
                        <th>Interest (₹)</th>
                        <th>Closing Balance (₹)</th>
                      </tr>
                    </thead>
                    <tbody>
                      {result.schedule.map((row) => (
                        <tr key={row.month}>
                          <td>{row.month}</td>
                          <td>{formatIndianNumber(row.openingBalance)}</td>
                          <td>{formatIndianNumber(row.principalComponent)}</td>
                          <td>{formatIndianNumber(row.interestComponent)}</td>
                          <td>{formatIndianNumber(row.closingBalance)}</td>
                        </tr>
                      ))}
                    </tbody>
                    <tfoot>
                      <tr>
                        <td>Total</td>
                        <td>—</td>
                        <td>{formatIndianNumber(result.totalPayment - result.totalInterest)}</td>
                        <td>{formatIndianNumber(result.totalInterest)}</td>
                        <td>—</td>
                      </tr>
                    </tfoot>
                  </table>
                </div>
              )}
            </>
          )}
        </section>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Local field-level validation (mirrors the pure module, scoped per field)
// ---------------------------------------------------------------------------

import { validateEmiInput } from '../utils/emiCalculator';

function validateField(
  field: 'principal' | 'rate' | 'tenure',
  value: string,
  tenureUnit: TenureUnit = 'years',
): ValidationIssue[] {
  const base = { principal: '1', annualRate: '1', tenure: '1', tenureUnit };
  const candidate = {
    ...base,
    ...(field === 'principal' ? { principal: value } : {}),
    ...(field === 'rate' ? { annualRate: value } : {}),
    ...(field === 'tenure' ? { tenure: value } : {}),
  };
  const result = validateEmiInput(candidate);
  if (result.valid) return [];

  // Map the global issues to the ones relevant for this field.
  const fieldMap: Record<typeof field, ValidationIssue[]> = {
    principal: ['PRINCIPAL_REQUIRED', 'PRINCIPAL_POSITIVE', 'PRINCIPAL_MAX', 'NOT_FINITE'],
    rate: ['RATE_REQUIRED', 'RATE_NEGATIVE', 'RATE_MAX', 'NOT_FINITE'],
    tenure: [
      'TENURE_REQUIRED',
      'TENURE_POSITIVE',
      'TENURE_MAX',
      'TENURE_FRACTIONAL_MONTHS',
      'NOT_FINITE',
    ],
  };
  return result.issues.filter((issue) => fieldMap[field].includes(issue));
}