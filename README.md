# Loan EMI Calculator

A production-grade, reusable EMI calculator built with **React 18 + TypeScript + Vite**,
engineered with a backend-first mindset: financial accuracy, strict schema validation,
clean architecture, and comprehensive unit testing.

## Quick Links

| | Link |
|---|---|
| Live Website | [CLICK HERE](https://emi-calculator-creditsm-jd.vercel.app/)|

> <img width="950" height="473" alt="Capture" src="https://github.com/user-attachments/assets/83c58a21-7c37-4122-bdbc-83e19c711365" />

## Quick Start

```bash
npm install
npm run dev        # → http://localhost:5173
npm test           # run the full Vitest suite
npm run build      # type-check + production build
```

## Architecture

```
┌─────────────────────────────────────────────────────┐
│            EmiCalculator.tsx                        │
│            (React — presentation only)              │
│  • typing state as strings (never crashes)          │
│  • keystroke-level input sanitisation               │
│  • renders results + amortization table             │
└──────────────────────┬──────────────────────────────┘
                       │ calls
                       ▼
┌─────────────────────────────────────────────────────┐
│            emiCalculator.ts                         │
│            (pure TypeScript, zero dependencies)     │
│                                                     │
│  ┌──────────────┐   ┌──────────────────────────┐   │
│  │ validateEmi  │──▶│ computeEmi               │   │
│  │ Input()      │   │ • EMI formula + 0% fallback│  │
│  │ • schema     │   │ • amortization schedule   │   │
│  │   checks     │   │ • rounding-dust reconcile │   │
│  └──────────────┘   └──────────────────────────┘   │
│                                                     │
│  Helpers: roundHalfUp · countDecimalPlaces ·        │
│           formatINR (en-IN locale)                  │
└─────────────────────────────────────────────────────┘
```

**Why this split matters:** the financial engine is a pure module with zero React imports.
It can be unit-tested in isolation, reused in a Node.js API, or swapped into any UI unchanged.

## Features

- **Standard reducing-balance EMI** — `EMI = [P·r·(1+r)^n] / [(1+r)^n − 1]`
- **Month-by-month amortization schedule** — opening balance, principal, interest, closing balance
- **Tenure toggle** — years ↔ months with automatic conversion
- **Indian Rupee formatting** — `en-IN` locale (`₹1,00,000.00`)
- **Principal vs. Interest ratio bar** — visual split of total payment
- **Collapsible schedule** — sticky header, hover states, totals footer
- **Responsive** — mobile-first layout, touch-friendly horizontal table scroll
- **Accessible** — `aria-live` results, `role="alert"` errors, labelled inputs

## Edge Cases Handled

| Case | Behaviour |
|---|---|
| 0% interest | Falls back to `P / n` — no `NaN` / `Infinity` |
| 1-month tenure | EMI = principal + one month's interest |
| Years ↔ months | Auto-converted; fractional years rejected unless they land on whole months |
| Empty input while typing | Allowed — no crash, no `NaN` flash |
| Scientific notation (`1e5`) | Rejected at keystroke level and validation level |
| Negative / zero values | Rejected with specific error messages |
| > 2 decimal places | Rejected |
| Principal > ₹100 Cr | Rejected (`PRINCIPAL_MAX`) |
| Rate > 100% | Rejected (`RATE_MAX`) |
| Tenure > 360 months | Rejected (`TENURE_MAX`) |
| IEEE-754 float drift | Epsilon-corrected half-up rounding (`2.675 → 2.68`, not `2.67`) |
| Rounding dust | Final month forced to close at exactly **0.00**; totals reconcile to the paisa |

## Testing

40+ Vitest tests in `src/utils/emiCalculator.test.ts` cover reference EMI values,
0% interest, boundary tenures, decimal rates, float-precision traps, schedule-integrity
invariants, and the full invalid-input matrix.

> <img width="652" height="409" alt="test" src="https://github.com/user-attachments/assets/b5f9fd37-15e5-485f-850e-b1072398a85f" />

## Screenshots

> <img width="942" height="470" alt="Capture1" src="https://github.com/user-attachments/assets/65c6ddae-e4cc-413f-86ba-58810aa3cba6" />

> <img width="564" height="383" alt="mobe" src="https://github.com/user-attachments/assets/99d78b80-553f-447b-a0e6-5e436a2a9284" />

## Tech Stack

React 18 · TypeScript (strict) · Vite · Vitest · Testing Library · hand-rolled CSS (no UI framework)
