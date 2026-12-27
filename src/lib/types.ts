export interface Rank {
  rank_id: string;
  name: string;
  display_order: number;
  created_at: string;
}

export interface ShiftType {
  shift_type_id: string;
  name: string;
  display_order: number;
  created_at: string;
}

export interface RankShiftEligibility {
  rank_id: string;
  shift_type_id: string;
  priority: number | null;
}

export interface Worker {
  worker_id: string;
  name: string;
  rank_id: string;
  is_admin: number; // SQLite boolean: 0 or 1
  password_hash: string | null;
  is_exempt: number;
  exemption_reason: string | null;
  /**
   * 'YYYY-MM-DD' inclusive last exempt day; null = no expiry. Raw is_exempt
   * stays 1 after expiry — use isExemptOn()/exemptionState() from
   * src/lib/exemption.ts for behaviour, never is_exempt alone.
   */
  exemption_expires_at: string | null;
  receives_shift_allocation: number;
  standing_constraints: string | null;
  /** Legacy, not shown in the UI. Per-quarter constraints live in WorkerQuarterNote. */
  notes: string | null;
  release_date: string | null;
  is_archived: number;
  branch: string | null;
  team: string | null;
  phone: string | null;
  in_whatsapp_group: number; // SQLite boolean: 0 or 1
  created_at: string;
  updated_at: string;
}

export interface WorkerQuarterNote {
  worker_id: string;
  quarter_id: string;
  notes: string;
  updated_at: string;
}

export interface Quarter {
  quarter_id: string; // format: 2026-Q1 or 2026-Q1-New (see quarter-id.ts)
  start_date: string;
  end_date: string;
  status: "draft" | "in_progress" | "published";
  created_at: string;
}

export interface ShiftDate {
  shift_date_id: string;
  quarter_id: string;
  date: string;
  shift_type_id: string;
  is_weekend: number;
}

export interface WorkerAvailability {
  availability_id: string;
  worker_id: string;
  quarter_id: string;
  date: string;
  status: "unavailable" | "prefer_work" | "prefer_not_work";
  /** Who created this row. Determines what a given save is allowed to replace. */
  source: AvailabilitySource;
  /** Original free-text that produced this row, when it came from an import. */
  note: string | null;
}

export interface ShiftAssignment {
  assignment_id: string;
  shift_date_id: string;
  worker_id: string;
  assigned_by: string;
  is_forced: number;
  force_reason: string | null;
  assigned_at: string;
  role: "shift" | "reserve";
}

export interface ShiftHistory {
  history_id: string;
  worker_id: string;
  quarter_id: string;
  shift_date_id: string;
  was_weekend: number;
}

export type AvailabilityStatus = "unavailable" | "prefer_work" | "prefer_not_work";

/**
 * Provenance of a WorkerAvailability row.
 * - `worker`      — submitted by the worker through /worker
 * - `form_import` — parsed from a Google Forms constraints file
 * - `admin`       — entered manually by an admin
 */
export type AvailabilitySource = "worker" | "form_import" | "admin";

export const AVAILABILITY_STATUSES: AvailabilityStatus[] = [
  "unavailable",
  "prefer_work",
  "prefer_not_work",
];

export const AVAILABILITY_SOURCES: AvailabilitySource[] = ["worker", "form_import", "admin"];
export type QuarterStatus = "draft" | "in_progress" | "published";

export type WarningSeverity = "green" | "orange" | "amber" | "red";

export interface AssignmentWarning {
  type: string;
  severity: WarningSeverity;
  message: string;
}

export interface WorkerWithRank extends Worker {
  rank_name: string;
}

export interface ShiftDateWithType extends ShiftDate {
  shift_type_name: string;
}

export interface ShiftDateWithAssignment extends ShiftDateWithType {
  assignment_id: string | null;
  assigned_worker_id: string | null;
  assigned_worker_name: string | null;
  is_forced: number | null;
  reserve_assignment_id: string | null;
  reserve_worker_id: string | null;
  reserve_worker_name: string | null;
  reserve_is_forced: number | null;
}

/** A candidate for one shift date + role, as built by getSortedWorkers and shown on the assign screens. */
export interface WorkerSuggestion
  extends Pick<
    WorkerWithRank,
    | "worker_id" | "name" | "rank_id" | "rank_name"
    // Raw DB flag (what the admin toggled). Do NOT use for behaviour, see exempt_on_date.
    | "is_exempt"
    | "exemption_reason" | "exemption_expires_at" | "receives_shift_allocation"
    | "branch" | "team" | "phone" | "standing_constraints" | "release_date"
  > {
  /**
   * 1 when the exemption applies on THIS shift's date (flag set and the
   * inclusive expiry is null or >= shift date). Assign UIs filter / sort /
   * colour by this, not by is_exempt.
   */
  exempt_on_date: number;
  /** The worker's constraints for this shift's quarter (WorkerQuarterNote, "אילוצים לרבעון"). */
  quarter_notes: string | null;
  warnings: AssignmentWarning[];
  days_since_last_shift: number | null;
  /** Already holds a shift elsewhere this quarter. */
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
}

export interface ExportData {
  version: number;
  exported_at: string;
  ranks: Pick<Rank, "rank_id" | "name" | "display_order">[];
  shift_types: Pick<ShiftType, "shift_type_id" | "name" | "display_order">[];
  eligibility: RankShiftEligibility[];
  quarter: Quarter;
  shift_dates: Omit<ShiftDate, "quarter_id">[];
  assignments: {
    shift_date_id: string;
    worker_id: string;
    is_forced: boolean;
    force_reason: string | null;
    assigned_at: string;
    role: "shift" | "reserve";
  }[];
  worker_availability: {
    worker_id: string;
    date: string;
    status: AvailabilityStatus;
    /** Absent in exports from before v4. */
    source?: AvailabilitySource;
    note?: string | null;
  }[];
  /** אילוצים לרבעון (WorkerQuarterNote). Absent in exports from before v5. */
  quarter_notes?: { worker_id: string; notes: string }[];
}

export interface JusticeChartEntry {
  worker_id: string;
  name: string;
  rank_name: string;
  total_shifts: number;
  weekend_shifts: number;
  shift_counts: Record<string, number>; // shift_type_id -> count
  period_start: string;
  period_end: string;
  updated_at: string;
}

export interface JusticeChartData {
  shift_types: { shift_type_id: string; name: string }[];
  entries: JusticeChartEntry[];
}

export interface PotentialWorker {
  worker_id: string;
  name: string;
  rank_name: string;
  branch: string | null;
  team: string | null;
  is_exempt: number;
  exemption_reason: string | null;
  exemption_expires_at: string | null;
  shifts: number;
  weekends: number;
}

export interface SessionPayload {
  worker_id: string;
  name: string;
  is_admin: boolean;
}

// --- AI insights ---

export interface SavedInsight {
  insight_id: string;
  title: string;
  question: string;
  spec_json: string;
  source_json: string;
  schema_version: number;
  created_by: string | null; // null once the creating admin's Worker row is gone
  created_at: string;
}

export interface InsightUsage {
  month: string; // '2026-11'
  input_tokens: number;
  cache_write_tokens: number;
  cache_read_tokens: number;
  output_tokens: number;
  cost_usd: number;
}
