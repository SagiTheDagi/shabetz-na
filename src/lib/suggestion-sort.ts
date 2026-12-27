import { compareShiftCount } from "./justice-chart";
import type { AssignmentWarning, WarningSeverity, WorkerSuggestion } from "./types";

/** Worker order on the assign screens (desktop panel and mobile sheet). */

export type SuggestionSortKey = "default" | "preference" | "name" | "days" | "priority" | "count";

/** `label`: the desktop dropdown. `short`: the mobile chips, under a "מיון" heading. */
export const SUGGESTION_SORTS: { value: SuggestionSortKey; label: string; short: string }[] = [
  { value: "default", label: "מיון אוטומטי", short: "אוטומטי" },
  { value: "preference", label: "לפי העדפה לעבוד", short: "מעדיפים לעבוד" },
  { value: "name", label: "לפי שם", short: "שם" },
  { value: "days", label: "לפי ימים מאז", short: "ימים מאז" },
  { value: "priority", label: "לפי עדיפות", short: "עדיפות" },
  { value: "count", label: "לפי מספר משמרות", short: "מספר משמרות" },
];

export type SortableSuggestion = Pick<
  WorkerSuggestion,
  | "worker_id" | "name" | "is_exempt" | "pair_partner_of" | "warnings"
  | "eligibility_priority" | "availability_status" | "days_since_last_shift"
>;

const SEVERITY_RANK: Record<WarningSeverity, number> = { green: 0, orange: 1, amber: 2, red: 3 };

/** The worst severity among the warnings; green when there are none. */
export function worstSeverity(warnings: Pick<AssignmentWarning, "severity">[]): WarningSeverity {
  return warnings.reduce<WarningSeverity>(
    (m, w) => (SEVERITY_RANK[w.severity] > SEVERITY_RANK[m] ? w.severity : m),
    "green"
  );
}

/** Sort rank: 0 for a recommended pair partner, else 1. */
export const pairRank = (w: Pick<WorkerSuggestion, "pair_partner_of">) => (w.pair_partner_of ? 0 : 1);

/** Eligibility priority, for sorting: lower first, none last. */
export const priorityRank = (w: Pick<WorkerSuggestion, "eligibility_priority">) => w.eligibility_priority ?? 999;

/** Sort rank: 0 for a worker who prefers to work on the date, else 1. */
export const prefersRank = (w: Pick<WorkerSuggestion, "availability_status">) =>
  w.availability_status === "prefer_work" ? 0 : 1;

/** Days since the last shift, for sorting. A worker with no past shift has waited longest. */
export const daysWaited = (w: Pick<WorkerSuggestion, "days_since_last_shift">) => w.days_since_last_shift ?? 9999;

const severity = (w: SortableSuggestion) => SEVERITY_RANK[worstSeverity(w.warnings)];

/**
 * Pair partner → warning color → eligibility priority → prefers this date →
 * chosen sort → days since last shift (longest first, never worked before all).
 * The "preference" sort moves workers who prefer the date right after the pair
 * partner, ahead of color and priority; those with a red warning still sink.
 */
export function compareSuggestions(
  sortKey: SuggestionSortKey,
  shiftCounts?: ReadonlyMap<string, number>
): (a: SortableSuggestion, b: SortableSuggestion) => number {
  const chosen = (a: SortableSuggestion, b: SortableSuggestion) => {
    if (sortKey === "name") return a.name.localeCompare(b.name, "he");
    if (sortKey === "count") return compareShiftCount(a, b, shiftCounts);
    return 0; // "priority" and "days" are already part of the fixed order
  };
  const preferenceFirst = (a: SortableSuggestion, b: SortableSuggestion) => {
    if (sortKey !== "preference") return 0;
    const red = Number(severity(a) === SEVERITY_RANK.red) - Number(severity(b) === SEVERITY_RANK.red);
    return red || prefersRank(a) - prefersRank(b);
  };
  return (a, b) =>
    pairRank(a) - pairRank(b) ||
    preferenceFirst(a, b) ||
    severity(a) - severity(b) ||
    priorityRank(a) - priorityRank(b) ||
    prefersRank(a) - prefersRank(b) ||
    chosen(a, b) ||
    daysWaited(b) - daysWaited(a);
}
