import { getDb } from "./db";
import { countsTowardWeekendRule, weekendRuleSql } from "./weekend-rule";
import { exemptionState, exemptionRecentlyExpired } from "./exemption";
import { toDisplayDate } from "./date-utils";
import type {
  AssignmentWarning,
  Worker,
  ShiftDate,
  WorkerAvailability,
  RankShiftEligibility,
} from "./types";

export function getWorkerWarnings(
  workerId: string,
  shiftDateId: string,
  role: "shift" | "reserve" = "shift"
): AssignmentWarning[] {
  const db = getDb();
  const warnings: AssignmentWarning[] = [];

  const worker = db
    .prepare("SELECT * FROM Worker WHERE worker_id = ?")
    .get(workerId) as Worker | undefined;
  if (!worker) return warnings;

  const shiftDate = db
    .prepare("SELECT * FROM ShiftDate WHERE shift_date_id = ?")
    .get(shiftDateId) as ShiftDate | undefined;
  if (!shiftDate) return warnings;

  // Exemption is evaluated against the SHIFT's date, not today (see
  // src/lib/exemption.ts): exempt until Feb 15 → red for a Feb 10 shift,
  // nothing (or amber "recently expired") for a Mar 1 shift.
  const exState = exemptionState(worker, shiftDate.date);
  if (exState === "active") {
    const until = worker.exemption_expires_at ? ` (עד ${toDisplayDate(worker.exemption_expires_at)})` : "";
    warnings.push({
      type: "exempt",
      severity: "red",
      message: `עובד פטור: ${worker.exemption_reason || "ללא סיבה"}${until}`,
    });
  }

  // Check eligibility
  const eligibility = db
    .prepare(
      "SELECT * FROM RankShiftEligibility WHERE rank_id = ? AND shift_type_id = ?"
    )
    .get(worker.rank_id, shiftDate.shift_type_id) as
    | RankShiftEligibility
    | undefined;

  if (!eligibility) {
    warnings.push({
      type: "ineligible",
      severity: "red",
      message: "העובד לא כשיר לסוג משמרת זה",
    });
  }

  // Check availability
  const availability = db
    .prepare(
      "SELECT * FROM WorkerAvailability WHERE worker_id = ? AND quarter_id = ? AND date = ?"
    )
    .get(workerId, shiftDate.quarter_id, shiftDate.date) as
    | WorkerAvailability
    | undefined;

  // The note carries the worker's own wording ("חתונה של אחי") when the row
  // came from a parsed constraints file, so the scheduler sees the reason and
  // not just the verdict.
  const availabilityReason = availability?.note?.trim() ? ` — ${availability.note.trim()}` : "";

  if (availability?.status === "unavailable") {
    warnings.push({
      type: "unavailable",
      severity: "red",
      message: `העובד הגיש שלא יכול ביום זה${availabilityReason}`,
    });
  } else if (availability?.status === "prefer_not_work") {
    warnings.push({
      type: "prefer_not",
      severity: "orange",
      message: `העובד מעדיף לא לעבוד ביום זה${availabilityReason}`,
    });
  }

  // Shift and reserve are counted separately: a worker normally does one of
  // each per quarter. Only the role being filled is checked.
  const existingAssignment = db
    .prepare(
      `SELECT sa.assignment_id FROM ShiftAssignment sa
       JOIN ShiftDate sd ON sd.shift_date_id = sa.shift_date_id
       WHERE sa.worker_id = ? AND sd.quarter_id = ? AND sa.role = ?
         AND sa.shift_date_id != ?`
    )
    .get(workerId, shiftDate.quarter_id, role, shiftDateId) as
    | { assignment_id: string }
    | undefined;

  if (existingAssignment) {
    warnings.push(
      role === "reserve"
        ? {
            type: "already_reserve_quarter",
            severity: "red",
            message: "העובד כבר שובץ כרזרבה ברבעון זה",
          }
        : {
            type: "already_assigned_quarter",
            severity: "amber",
            message: "העובד כבר שובץ ברבעון זה",
          }
    );
  }

  // Check weekend limit (max 1 per year) — exempt shift types (GUARD) don't count
  if (countsTowardWeekendRule(shiftDate.shift_type_id, shiftDate.is_weekend)) {
    const year = shiftDate.date.substring(0, 4);
    const weekendCount = db
      .prepare(
        `SELECT COUNT(*) as count FROM ShiftHistory
         WHERE worker_id = ? AND was_weekend = 1
         AND quarter_id LIKE ?`
      )
      .get(workerId, `${year}-%`) as { count: number };

    // Assignments not yet in ShiftHistory (current, unpublished work) count too.
    const pendingWeekend = db
      .prepare(
        `SELECT COUNT(*) as count FROM ShiftAssignment sa
         JOIN ShiftDate sd ON sd.shift_date_id = sa.shift_date_id
         WHERE sa.worker_id = ? AND sa.role = 'shift' AND ${weekendRuleSql("sd")} = 1
         AND sd.date LIKE ?
         AND sd.shift_date_id != ?`
      )
      .get(workerId, `${year}-%`, shiftDateId) as { count: number };

    if (weekendCount.count + pendingWeekend.count > 0) {
      warnings.push({
        type: "weekend_limit",
        severity: "red",
        message: "העובד כבר ביצע משמרת סופ\"ש השנה",
      });
    }
  }

  // Check same-branch constraint: both workers on a shift must share a branch
  const otherRole = role === "shift" ? "reserve" : "shift";
  const otherWorker = db
    .prepare(
      `SELECT w.worker_id, w.branch FROM ShiftAssignment sa
       JOIN Worker w ON w.worker_id = sa.worker_id
       WHERE sa.shift_date_id = ? AND sa.role = ?`
    )
    .get(shiftDateId, otherRole) as { worker_id: string; branch: string | null } | undefined;

  if (otherWorker?.worker_id === workerId) {
    warnings.push({
      type: "same_worker_both_roles",
      severity: "red",
      message: `העובד כבר משובץ כ${role === "reserve" ? "משמרת" : "רזרבה"} באותה משמרת`,
    });
  }

  if (
    otherWorker &&
    otherWorker.branch !== null &&
    worker.branch !== null &&
    otherWorker.branch !== worker.branch
  ) {
    warnings.push({
      type: "branch_mismatch",
      severity: "amber",
      message: `ענף שונה מהעובד ה${role === "reserve" ? "משמרת" : "רזרבה"} (${worker.branch} ≠ ${otherWorker.branch})`,
    });
  }

  // Informational, so last: the mobile row shows only the first non-red warning.
  if (exState === "expired") {
    const quarter = db
      .prepare("SELECT start_date FROM Quarter WHERE quarter_id = ?")
      .get(shiftDate.quarter_id) as { start_date: string } | undefined;
    if (quarter && exemptionRecentlyExpired(worker, shiftDate.date, quarter.start_date)) {
      warnings.push({
        type: "exempt_recently_expired",
        severity: "amber",
        message: `פטור הסתיים ב-${toDisplayDate(worker.exemption_expires_at!)}${worker.exemption_reason ? ` (${worker.exemption_reason})` : ""}`,
      });
    }
  }

  return warnings;
}

export function getSortedWorkers(shiftDateId: string, role: "shift" | "reserve" = "shift"): {
  worker_id: string;
  name: string;
  rank_id: string;
  rank_name: string;
  /** Raw DB flag (what the admin toggled). Do NOT use for behaviour — see exempt_on_date. */
  is_exempt: number;
  exemption_reason: string | null;
  exemption_expires_at: string | null;
  /**
   * 1 when the exemption applies on THIS shift's date (flag set and the
   * inclusive expiry is null or >= shift date). Assign UIs filter / sort /
   * colour by this, not by is_exempt.
   */
  exempt_on_date: number;
  receives_shift_allocation: number;
  branch: string | null;
  team: string | null;
  phone: string | null;
  standing_constraints: string | null;
  /** The worker's constraints for this shift's quarter (WorkerQuarterNote, "אילוצים לרבעון"). */
  quarter_notes: string | null;
  release_date: string | null;
  warnings: AssignmentWarning[];
  days_since_last_shift: number | null;
  assigned_this_quarter: boolean;
  /** Already holds a reserve slot elsewhere this quarter. */
  reserve_this_quarter: boolean;
  /**
   * Set when this worker and the one already in the other role on this date
   * had the roles swapped on another date this quarter (A shift + B reserve,
   * then B shift + A reserve). Holds the other worker's name.
   */
  pair_partner_of: string | null;
  availability_status: string | null;
  /** Free text behind the availability row, when it came from a parsed import. */
  availability_note: string | null;
  /** Which channel produced the availability row: worker | form_import | admin. */
  availability_source: string | null;
  eligibility_priority: number | null;
  is_eligible: boolean;
}[] {
  const db = getDb();

  const shiftDate = db
    .prepare(
      `SELECT sd.*, st.name as shift_type_name
       FROM ShiftDate sd
       JOIN ShiftType st ON st.shift_type_id = sd.shift_type_id
       WHERE sd.shift_date_id = ?`
    )
    .get(shiftDateId) as (ShiftDate & { shift_type_name: string }) | undefined;

  if (!shiftDate) return [];

  const workers = db
    .prepare(
      `SELECT w.*, r.name as rank_name
       FROM Worker w
       JOIN Rank r ON r.rank_id = w.rank_id
       WHERE w.is_archived = 0
       ORDER BY r.display_order, w.name`
    )
    .all() as (Worker & { rank_name: string })[];

  // Recommended partner: whoever already sits in the other role here, find the
  // dates this quarter where they held *this* role, and suggest the worker who
  // held the other role there (swap the pair).
  const otherRole = role === "shift" ? "reserve" : "shift";
  const otherHere = db
    .prepare(
      `SELECT w.worker_id, w.name FROM ShiftAssignment sa
       JOIN Worker w ON w.worker_id = sa.worker_id
       WHERE sa.shift_date_id = ? AND sa.role = ?`
    )
    .get(shiftDateId, otherRole) as { worker_id: string; name: string } | undefined;
  const partnerIds = new Set<string>();
  if (otherHere) {
    const rows = db
      .prepare(
        `SELECT p.worker_id FROM ShiftAssignment x
         JOIN ShiftDate sd ON sd.shift_date_id = x.shift_date_id
         JOIN ShiftAssignment p ON p.shift_date_id = x.shift_date_id AND p.role = ?
         WHERE x.worker_id = ? AND x.role = ? AND sd.quarter_id = ?
           AND x.shift_date_id != ? AND p.worker_id != x.worker_id`
      )
      .all(otherRole, otherHere.worker_id, role, shiftDate.quarter_id, shiftDateId) as {
      worker_id: string;
    }[];
    for (const r of rows) partnerIds.add(r.worker_id);
  }
  const quarterNotes = new Map(
    (
      db
        .prepare("SELECT worker_id, notes FROM WorkerQuarterNote WHERE quarter_id = ?")
        .all(shiftDate.quarter_id) as { worker_id: string; notes: string }[]
    ).map((r) => [r.worker_id, r.notes])
  );

  const results = workers.map((worker) => {
    const warnings = getWorkerWarnings(worker.worker_id, shiftDateId, role);

    // Eligibility
    const elig = db
      .prepare(
        "SELECT priority FROM RankShiftEligibility WHERE rank_id = ? AND shift_type_id = ?"
      )
      .get(worker.rank_id, shiftDate.shift_type_id) as
      | { priority: number | null }
      | undefined;

    // Availability for this date
    const avail = db
      .prepare(
        "SELECT status, source, note FROM WorkerAvailability WHERE worker_id = ? AND quarter_id = ? AND date = ?"
      )
      .get(worker.worker_id, shiftDate.quarter_id, shiftDate.date) as
      | { status: string; source: string; note: string | null }
      | undefined;

    // Already assigned this quarter (reserve does not count as a shift)
    const assigned = db
      .prepare(
        `SELECT sa.assignment_id FROM ShiftAssignment sa
         JOIN ShiftDate sd ON sd.shift_date_id = sa.shift_date_id
         WHERE sa.worker_id = ? AND sd.quarter_id = ? AND sa.role = 'shift'
           AND sa.shift_date_id != ?`
      )
      .get(worker.worker_id, shiftDate.quarter_id, shiftDateId) as
      | { assignment_id: string }
      | undefined;

    const reserved = db
      .prepare(
        `SELECT sa.assignment_id FROM ShiftAssignment sa
         JOIN ShiftDate sd ON sd.shift_date_id = sa.shift_date_id
         WHERE sa.worker_id = ? AND sd.quarter_id = ? AND sa.role = 'reserve'
           AND sa.shift_date_id != ?`
      )
      .get(worker.worker_id, shiftDate.quarter_id, shiftDateId) as
      | { assignment_id: string }
      | undefined;

    // Days since last shift
    const lastShift = db
      .prepare(
        `SELECT MAX(sd.date) as last_date
         FROM ShiftHistory sh
         JOIN ShiftDate sd ON sd.shift_date_id = sh.shift_date_id
         WHERE sh.worker_id = ?`
      )
      .get(worker.worker_id) as { last_date: string | null };

    let daysSince: number | null = null;
    if (lastShift?.last_date) {
      const last = new Date(lastShift.last_date);
      const now = new Date(shiftDate.date);
      daysSince = Math.floor(
        (now.getTime() - last.getTime()) / (1000 * 60 * 60 * 24)
      );
    }

    return {
      worker_id: worker.worker_id,
      name: worker.name,
      rank_id: worker.rank_id,
      rank_name: worker.rank_name,
      is_exempt: worker.is_exempt,
      exemption_reason: worker.exemption_reason,
      exemption_expires_at: worker.exemption_expires_at,
      exempt_on_date: exemptionState(worker, shiftDate.date) === "active" ? 1 : 0,
      receives_shift_allocation: worker.receives_shift_allocation,
      branch: worker.branch,
      team: worker.team,
      phone: worker.phone,
      standing_constraints: worker.standing_constraints,
      quarter_notes: quarterNotes.get(worker.worker_id) ?? null,
      release_date: worker.release_date,
      warnings,
      days_since_last_shift: daysSince,
      assigned_this_quarter: !!assigned,
      reserve_this_quarter: !!reserved,
      pair_partner_of: partnerIds.has(worker.worker_id) ? otherHere!.name : null,
      availability_status: avail?.status || null,
      availability_note: avail?.note ?? null,
      availability_source: avail?.source ?? null,
      eligibility_priority: elig?.priority ?? null,
      is_eligible: !!elig,
    };
  });

  // Sort: eligible first, then by availability, priority, days since last, not assigned, preference
  results.sort((a, b) => {
    // 0. Recommended pair partner always first, whatever its warnings
    const aPair = a.pair_partner_of ? 0 : 1;
    const bPair = b.pair_partner_of ? 0 : 1;
    if (aPair !== bPair) return aPair - bPair;
    // 1. Non-exempt before exempt (effective on this shift's date)
    if (a.exempt_on_date !== b.exempt_on_date) return a.exempt_on_date - b.exempt_on_date;
    // 2. Eligible before ineligible
    if (a.is_eligible !== b.is_eligible) return a.is_eligible ? -1 : 1;
    // 3. Available before unavailable
    const aUnavail = a.availability_status === "unavailable" ? 1 : 0;
    const bUnavail = b.availability_status === "unavailable" ? 1 : 0;
    if (aUnavail !== bUnavail) return aUnavail - bUnavail;
    // 4. Priority (lower number = higher priority, null last)
    const aPri = a.eligibility_priority ?? 999;
    const bPri = b.eligibility_priority ?? 999;
    if (aPri !== bPri) return aPri - bPri;
    // 5. Not yet holding this role this quarter first
    const aTaken = role === "reserve" ? a.reserve_this_quarter : a.assigned_this_quarter;
    const bTaken = role === "reserve" ? b.reserve_this_quarter : b.assigned_this_quarter;
    if (aTaken !== bTaken) return aTaken ? 1 : -1;
    // 6. More days since last shift first
    const aDays = a.days_since_last_shift ?? 9999;
    const bDays = b.days_since_last_shift ?? 9999;
    if (aDays !== bDays) return bDays - aDays;
    // 7. Preference: prefer_work > null > prefer_not_work
    const prefOrder = (s: string | null) =>
      s === "prefer_work" ? 0 : s === null ? 1 : 2;
    return prefOrder(a.availability_status) - prefOrder(b.availability_status);
  });

  return results;
}
