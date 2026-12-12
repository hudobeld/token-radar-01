// Board audit for the radar-3 entry: a second, independent pass over the
// finished board before anything is written to /output. The model already
// validates its own work; this module re-derives the gate's board rules
// from the rows alone, so a model change that quietly breaks rank order,
// value order, watchlist coverage or farm-step shape stops the run with a
// named reason instead of shipping a board the scorer would refuse.
//
// Everything here is pure and deterministic: no clock, no randomness, no
// I/O. The same rows always produce the same verdict, byte for byte.

/** The slice of a board row this audit reads; extra fields are ignored. */
export interface AuditedRow {
  slug: string;
  rank: number;
  implied_value_usd: number;
  farm_steps: string[];
}

/** Farm-step shape the gate enforces on every row. */
const FARM_STEPS_MIN = 3;
const FARM_STEPS_MAX = 12;
const FARM_STEP_CHARS_MIN = 20;
const FARM_STEP_CHARS_MAX = 600;

/** Board size bounds the gate enforces on the whole board. */
const BOARD_ROWS_MIN = 100;
const BOARD_ROWS_MAX = 4000;

/** The rule names this audit enforces, in the order it checks them. */
export const AUDIT_RULES = [
  'board_size',
  'slug_unique',
  'rank_sequence',
  'value_positive',
  'farm_step_shape',
  'value_order',
  'watchlist_coverage',
] as const;

/**
 * Audit a finished board against the gate's board rules.
 *
 * Returns null when the board is sound, otherwise a one-line reason naming
 * the first rule broken and the row that broke it. Checks run cheapest
 * first: board size, then per-row shape in rank order, then the two
 * whole-board properties (value order and watchlist coverage) that need
 * every row seen before they can be judged.
 */
export function auditBoardRows(rows: AuditedRow[], watchlist: string[]): string | null {
  if (rows.length < BOARD_ROWS_MIN) {
    return `audit: board holds ${rows.length} rows, under the ${BOARD_ROWS_MIN}-row floor`;
  }
  if (rows.length > BOARD_ROWS_MAX) {
    return `audit: board holds ${rows.length} rows, over the ${BOARD_ROWS_MAX}-row cap`;
  }

  const seenSlugs = new Set<string>();
  const seenRanks = new Set<number>();
  for (const row of rows) {
    const slugProblem = auditSlug(row, seenSlugs);
    if (slugProblem !== null) return slugProblem;
    const rankProblem = auditRank(row, rows.length, seenRanks);
    if (rankProblem !== null) return rankProblem;
    const valueProblem = auditValue(row);
    if (valueProblem !== null) return valueProblem;
    const stepsProblem = auditFarmSteps(row);
    if (stepsProblem !== null) return stepsProblem;
  }

  const orderProblem = auditValueOrder(rows);
  if (orderProblem !== null) return orderProblem;
  return auditWatchlistCoverage(rows, watchlist);
}

/** A slug is present, whitespace-free and used once. */
function auditSlug(row: AuditedRow, seenSlugs: Set<string>): string | null {
  if (typeof row.slug !== 'string' || row.slug.length === 0) {
    return `audit: rank ${row.rank} carries no slug`;
  }
  if (/\s/.test(row.slug)) {
    return `audit: slug "${row.slug}" carries whitespace`;
  }
  if (seenSlugs.has(row.slug)) {
    return `audit: slug "${row.slug}" appears on more than one row`;
  }
  seenSlugs.add(row.slug);
  return null;
}

/** Ranks are whole numbers forming exactly 1..N, each once. */
function auditRank(row: AuditedRow, boardSize: number, seenRanks: Set<number>): string | null {
  if (!Number.isInteger(row.rank) || row.rank < 1) {
    return `audit: ${row.slug} carries rank ${row.rank}, not a positive whole number`;
  }
  if (row.rank > boardSize) {
    return `audit: ${row.slug} carries rank ${row.rank} on a ${boardSize}-row board`;
  }
  if (seenRanks.has(row.rank)) {
    return `audit: rank ${row.rank} is claimed by more than one row (${row.slug} among them)`;
  }
  seenRanks.add(row.rank);
  return null;
}

/** An implied value is a positive whole number of dollars. */
function auditValue(row: AuditedRow): string | null {
  if (!Number.isInteger(row.implied_value_usd) || row.implied_value_usd < 1) {
    return `audit: ${row.slug} carries implied value ${row.implied_value_usd}, not a positive whole number of dollars`;
  }
  return null;
}

/** Every row's farm plan holds 3 to 12 steps of readable length. */
function auditFarmSteps(row: AuditedRow): string | null {
  if (!Array.isArray(row.farm_steps)) {
    return `audit: ${row.slug} carries no farm_steps array`;
  }
  if (row.farm_steps.length < FARM_STEPS_MIN) {
    return `audit: ${row.slug} carries ${row.farm_steps.length} farm steps, under the ${FARM_STEPS_MIN}-step floor`;
  }
  if (row.farm_steps.length > FARM_STEPS_MAX) {
    return `audit: ${row.slug} carries ${row.farm_steps.length} farm steps, over the ${FARM_STEPS_MAX}-step cap`;
  }
  for (let index = 0; index < row.farm_steps.length; index += 1) {
    const step = row.farm_steps[index]!;
    if (typeof step !== 'string') {
      return `audit: ${row.slug} farm step ${index + 1} is not text`;
    }
    const trimmedLength = step.trim().length;
    if (trimmedLength < FARM_STEP_CHARS_MIN) {
      return `audit: ${row.slug} farm step ${index + 1} trims to ${trimmedLength} characters, under the ${FARM_STEP_CHARS_MIN}-character floor`;
    }
    if (trimmedLength > FARM_STEP_CHARS_MAX) {
      return `audit: ${row.slug} farm step ${index + 1} trims to ${trimmedLength} characters, over the ${FARM_STEP_CHARS_MAX}-character cap`;
    }
  }
  return null;
}

/**
 * Implied value never rises as rank ascends, and the board ranks something:
 * a board whose every value is identical ranks nothing by value.
 */
function auditValueOrder(rows: AuditedRow[]): string | null {
  const byRank = [...rows].sort((left, right) => left.rank - right.rank);
  let previousValue = Number.POSITIVE_INFINITY;
  let previousSlug = '';
  let distinctValues = 0;
  let lastDistinctValue: number | null = null;
  for (const row of byRank) {
    if (row.implied_value_usd > previousValue) {
      return `audit: ${row.slug} at rank ${row.rank} is valued above ${previousSlug} at rank ${row.rank - 1}, so value rises as rank ascends`;
    }
    if (row.implied_value_usd !== lastDistinctValue) {
      distinctValues += 1;
      lastDistinctValue = row.implied_value_usd;
    }
    previousValue = row.implied_value_usd;
    previousSlug = row.slug;
  }
  if (distinctValues < 2) {
    return 'audit: every row carries the same implied value, so the board ranks nothing by value';
  }
  return null;
}

/** Every watchlist slug appears on the board; the floor is covered whole. */
function auditWatchlistCoverage(rows: AuditedRow[], watchlist: string[]): string | null {
  const boardSlugs = new Set(rows.map((row) => row.slug));
  const missing = watchlist.filter((slug) => !boardSlugs.has(slug));
  if (missing.length > 0) {
    const named = missing.slice(0, 5).join(', ');
    const rest = missing.length > 5 ? ` and ${missing.length - 5} more` : '';
    return `audit: watchlist coverage misses ${missing.length} protocol(s): ${named}${rest}`;
  }
  return null;
}

/**
 * One-line audit summary for the run log: board size, watchlist coverage
 * and the value span from rank 1 to the last rank. Pure formatting over
 * rows the audit already passed, so the log line can never disagree with
 * the verdict that let the run continue.
 */
export function auditSummaryLine(rows: AuditedRow[], watchlist: string[]): string {
  const byRank = [...rows].sort((left, right) => left.rank - right.rank);
  const top = byRank[0]!;
  const tail = byRank[byRank.length - 1]!;
  const covered = watchlist.filter((slug) => rows.some((row) => row.slug === slug)).length;
  return (
    `token radar audit: ${rows.length} rows, watchlist ${covered}/${watchlist.length} covered, ` +
    `value span $${tail.implied_value_usd} (${tail.slug}) to $${top.implied_value_usd} (${top.slug})`
  );
}
