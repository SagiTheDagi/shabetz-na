/**
 * Exemption expiry (תוקף פטור) — the single source of truth for "is this
 * worker exempt right now / on that date?".
 *
 * DATA
 *   Worker.is_exempt             0|1   raw flag the admin set (unchanged meaning)
 *   Worker.exemption_reason      text  required while is_exempt = 1
 *   Worker.exemption_expires_at  text  'YYYY-MM-DD' or NULL. NULL = no expiry
 *                                      (permanent until the admin clears it).
 *                                      Only meaningful while is_exempt = 1;
 *                                      every write path nulls it when the
 *                                      worker is un-exempted.
 *
 * SEMANTICS (decided with the product owner, 2026-12)
 *   - The expiry date is INCLUSIVE: "exempt until 2027-02-15" means exempt on
 *     Feb 15, regular from Feb 16.
 *   - Expiry is COMPUTED at read time. Nothing ever flips is_exempt back to 0
 *     automatically; an expired exemption stays in the DB (flag + reason +
 *     date) as history and the UI shows "פטור פג". The admin clears it by hand.
 *   - WHICH DATE we compare against depends on the screen:
 *       * Assign screen (shift-rules.ts getWorkerWarnings / getSortedWorkers):
 *         the SHIFT's date. A worker exempt until Feb 15 is exempt for a
 *         Feb 10 shift but a regular candidate for a Mar 1 shift, even when
 *         the admin is planning in January.
 *       * Everything else (workers list status filter, dashboard count,
 *         justice chart, /api/workers?include_exempt=false): TODAY, in
 *         Israel time (see todayIso()).
 *   - "Recently expired" (amber warning on the assign screen): shift date is
 *     after the expiry AND the expiry falls inside the shift's quarter
 *     (expiry >= Quarter.start_date). Tells the admin the worker just came
 *     back from an exemption.
 *   - "Expiring soon" (dashboard alert): active today and expires within the
 *     next EXPIRING_SOON_DAYS days.
 *
 * BREAKING POINTS — read before touching exemption logic
 *   1. Never test `worker.is_exempt === 1` directly for behaviour. Use
 *      isExemptOn()/exemptionState() here, or exemptActiveSql() in SQL.
 *      Raw `is_exempt` is still correct for EDIT forms (it is what the admin
 *      toggled), and for displaying the stored state.
 *   2. Assign-screen payloads (getSortedWorkers) carry BOTH `is_exempt` (raw)
 *      and `exempt_on_date` (effective for that shift). The desktop and mobile
 *      assign UIs filter/sort/colour by `exempt_on_date`. If you add a new
 *      consumer, use `exempt_on_date`.
 *   3. Dates are compared as 'YYYY-MM-DD' strings (lexicographic == calendar).
 *      Keep the column in that exact format; the API validates it.
 *   4. todayIso() pins Asia/Jerusalem so a UTC container doesn't move "today"
 *      by up to 3 hours around midnight. SQL never uses date('now') for this:
 *      pass todayIso() as a parameter instead.
 *   5. Write paths that must keep the "un-exempt clears expiry" invariant:
 *      POST /api/workers, PUT+PATCH /api/workers/[workerId],
 *      POST /api/workers/import. A PATCH that sets is_exempt=1 WITHOUT an
 *      `exemption_expires_at` key keeps a FUTURE stored expiry (so callers
 *      that predate this feature don't wipe it) but drops a PAST one —
 *      otherwise re-asserting "exempt" would be silently ignored.
 *   6. XLSX import: there is no expiry column. When the 'כשירות' column is
 *      present it decides is_exempt; an exempt worker keeps a FUTURE DB
 *      expiry (a past one is dropped → permanent exemption, same reason as
 *      #5), an un-exempted one loses it. Absent column → nothing changes.
 *   7. AI insights: `ai_workers` and list_reference(workers) expose raw
 *      is_exempt + exemption_expires_at; the model is told (insights/prompt.ts
 *      glossary) how to derive "currently exempt" (with date('now', '+2 hours'),
 *      so a saved view doesn't freeze the day it was saved). Views reference the new
 *      column, so a prod DB that was not migrated makes ensureInsightsSchema()
 *      fail → deploy with `scripts/deploy.sh --migrate`. Bump AI_VIEWS_VERSION
 *      when changing those columns.
 *   8. Justice chart rows exist only for workers NOT exempt at recompute
 *      time. For a worker flagged exempt, a missing row is "unknown", not 0
 *      (compareShiftCount() in justice-chart.ts sorts it last); for anyone
 *      else (new worker, no allocation) it still counts as 0.
 *   9. Anything that reports exempt-ness to a person or a file (badges,
 *      XLSX export, sort-by-exempt) uses the effective state, not raw
 *      is_exempt — potential-export.tsx exports "כן" only when active today.
 *
 * This module is pure (no DB / IO) so it can be imported by client
 * components and unit tests alike.
 */

import { addDaysIso, toDisplayDate } from "./date-utils";

export const EXPIRING_SOON_DAYS = 30;

export interface ExemptionFields {
  is_exempt: number | boolean;
  exemption_expires_at?: string | null;
}

export type ExemptionState = "none" | "active" | "expired";

// en-CA formats as YYYY-MM-DD. Built once: the constructor is slow (~70µs) and
// lists call todayIso() several times per row.
const ISRAEL_DATE = new Intl.DateTimeFormat("en-CA", {
  timeZone: "Asia/Jerusalem",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
});

/** Today's date in Israel as 'YYYY-MM-DD', independent of the server's TZ. */
export function todayIso(now: Date = new Date()): string {
  return ISRAEL_DATE.format(now);
}

/** none = not exempt; active = exempt on `dateIso` (inclusive expiry); expired = flag set but date passed. */
export function exemptionState(w: ExemptionFields, dateIso: string): ExemptionState {
  if (!w.is_exempt) return "none";
  const exp = w.exemption_expires_at;
  if (!exp) return "active";
  return dateIso <= exp ? "active" : "expired";
}

/** True when the exemption applies on `dateIso`. */
export function isExemptOn(w: ExemptionFields, dateIso: string): boolean {
  return exemptionState(w, dateIso) === "active";
}

/** Convenience: exempt today (Israel time). */
export function isExemptToday(w: ExemptionFields, now: Date = new Date()): boolean {
  return isExemptOn(w, todayIso(now));
}

/**
 * Exemption expired before `shiftDateIso` but inside the shift's quarter
 * (expiry >= quarterStartIso). Drives the amber "פטור הסתיים" warning.
 */
export function exemptionRecentlyExpired(
  w: ExemptionFields,
  shiftDateIso: string,
  quarterStartIso: string
): boolean {
  const exp = w.exemption_expires_at;
  if (!w.is_exempt || !exp) return false;
  return exp < shiftDateIso && exp >= quarterStartIso;
}

/** Active today and expires within the next `days` days (inclusive). */
export function exemptionExpiringSoon(
  w: ExemptionFields,
  todayIsoStr: string,
  days: number = EXPIRING_SOON_DAYS
): boolean {
  const exp = w.exemption_expires_at;
  if (!w.is_exempt || !exp || exp < todayIsoStr) return false;
  return exp <= addDaysIso(todayIsoStr, days);
}

/**
 * SQL boolean expression: exemption active on the date bound to the `?`
 * placeholder it contains. Bind todayIso() (or a shift date) once per use.
 *   `WHERE NOT ${exemptActiveSql("w")}`  with params [..., todayIso()]
 */
export function exemptActiveSql(alias: string): string {
  return `(${alias}.is_exempt = 1 AND (${alias}.exemption_expires_at IS NULL OR ${alias}.exemption_expires_at >= ?))`;
}

/** Short human label for badges, e.g. "פטור עד 15/02/2027" / "פטור פג ב-15/02/2027" / "פטור". */
export function exemptionLabel(w: ExemptionFields, dateIso: string): string {
  const st = exemptionState(w, dateIso);
  if (st === "none") return "";
  if (st === "expired") return `פטור פג ב-${toDisplayDate(w.exemption_expires_at!)}`;
  return activeExemptionLabel(w);
}

/** Label when the caller already knows the exemption applies (e.g. exempt_on_date = 1). */
export function activeExemptionLabel(w: Pick<ExemptionFields, "exemption_expires_at">): string {
  return w.exemption_expires_at ? `פטור עד ${toDisplayDate(w.exemption_expires_at)}` : "פטור";
}

// ---- UI presets for the expiry date input (calendar quarters, Israel today) ----

export type ExpiryPreset = "quarter_end" | "next_quarter_end" | "year_end" | "none";

export const EXPIRY_PRESETS: { value: ExpiryPreset; label: string }[] = [
  { value: "quarter_end", label: "סוף הרבעון" },
  { value: "next_quarter_end", label: "סוף רבעון הבא" },
  { value: "year_end", label: "סוף השנה" },
  { value: "none", label: "ללא תפוגה" },
];

/**
 * Resolve a preset to 'YYYY-MM-DD' (or null for "none"). Uses CALENDAR
 * quarters (Q1 = Jan–Mar …), matching the `2026-Q1` quarter ids; it does not
 * read the Quarter table, so a quarter with custom start/end dates is not
 * reflected here.
 */
export function resolveExpiryPreset(p: ExpiryPreset, todayIsoStr: string = todayIso()): string | null {
  if (p === "none") return null;
  const [y, m] = todayIsoStr.split("-").map(Number);
  if (p === "year_end") return `${y}-12-31`;
  const q = Math.floor((m - 1) / 3); // 0..3
  const target = p === "quarter_end" ? q : q + 1;
  const year = y + Math.floor(target / 4);
  const endMonth = (target % 4) * 3 + 3; // 3,6,9,12
  const lastDay = new Date(Date.UTC(year, endMonth, 0)).getUTCDate();
  return `${year}-${String(endMonth).padStart(2, "0")}-${String(lastDay).padStart(2, "0")}`;
}
