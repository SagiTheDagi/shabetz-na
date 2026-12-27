/**
 * Quarter id: `2026-Q1`, optionally with a suffix (`2026-Q1-New`, `2026-Q1-טיוטה`).
 * The suffix takes letters, digits, `_` and `-` only: the id goes into URLs, file names
 * and the insights prompt, so no spaces, newlines or other punctuation.
 * scripts/deploy.sh repeats this pattern in bash: change both.
 */
export const QUARTER_ID_MAX = 20;
export const QUARTER_ID_RE = /^(\d{4})-Q([1-4])(?:-[A-Za-z0-9\u05D0-\u05EA_-]{1,12})?$/;

/**
 * A quarter with a suffix is a draft copy. Its shifts are not written to ShiftHistory
 * and don't count in other quarters' weekend rule or in the justice chart.
 */
export function isDraftQuarter(quarterId: string): boolean {
  return /^\d{4}-Q[1-4]-/.test(quarterId);
}

/** The quarter a draft copies: "2026-Q1-New" -> "2026-Q1". A plain id is returned as is. */
export function baseQuarterId(quarterId: string): string {
  return isDraftQuarter(quarterId) ? quarterId.slice(0, "2026-Q1".length) : quarterId;
}

/** SQL for the same check over a quarter_id column. */
export function draftQuarterSql(column: string): string {
  return `(${column} GLOB '[0-9][0-9][0-9][0-9]-Q[1-4]-*')`;
}

/** First month (0-based) of the quarter in the id; null when it isn't a quarter id. */
export function quarterStartMonth(quarterId: string): { year: number; month: number } | null {
  const match = quarterId.match(QUARTER_ID_RE);
  return match && { year: Number(match[1]), month: (Number(match[2]) - 1) * 3 };
}
