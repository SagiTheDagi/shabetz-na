import type { Database } from "better-sqlite3";
import { baseQuarterId } from "./quarter-id";

/**
 * Per-quarter worker constraints (WorkerQuarterNote, "אילוצים לרבעון").
 * Shared by the quarter-notes API, the worker file import and the legacy
 * notes migration. No "@/" imports: scripts/migrate.ts loads this through
 * legacy-notes.ts with plain tsx.
 */

/** Joins texts from several sources into one quarter note. */
export const QUARTER_NOTE_SEPARATOR = "\n---\n";

/**
 * Adds imported text to a worker's existing note without losing what's there.
 * A section that is already in the note is skipped, so re-running an import
 * changes nothing.
 */
export function mergeQuarterNote(existing: string | null | undefined, text: string): string {
  const sections: string[] = [];
  for (const raw of [existing ?? "", text].flatMap((t) => t.split(QUARTER_NOTE_SEPARATOR))) {
    const section = raw.trim();
    if (section && !sections.includes(section)) sections.push(section);
  }
  return sections.join(QUARTER_NOTE_SEPARATOR);
}

export function getQuarterNote(db: Database, workerId: string, quarterId: string): string | null {
  const row = db
    .prepare("SELECT notes FROM WorkerQuarterNote WHERE worker_id = ? AND quarter_id = ?")
    .get(workerId, quarterId) as { notes: string } | undefined;
  return row?.notes ?? null;
}

/**
 * Every worker's note as the assign screen should see it, by worker id. In a
 * draft quarter, a worker without a note there gets the one from the quarter
 * the draft copies.
 */
export function effectiveQuarterNotes(db: Database, quarterId: string): Map<string, string> {
  const rows = db
    .prepare(
      `SELECT worker_id, notes FROM WorkerQuarterNote
       WHERE quarter_id IN (?, ?) ORDER BY quarter_id = ?`
    )
    .all(quarterId, baseQuarterId(quarterId), quarterId) as { worker_id: string; notes: string }[];
  return new Map(rows.map((r) => [r.worker_id, r.notes])); // the quarter's own note comes last and wins
}

export function quarterExists(db: Database, quarterId: string): boolean {
  return !!db.prepare("SELECT 1 FROM Quarter WHERE quarter_id = ?").get(quarterId);
}

/** Statement that sets a worker's note for a quarter: .run(worker_id, quarter_id, notes). */
export function prepareQuarterNoteUpsert(db: Database) {
  return db.prepare(
    `INSERT INTO WorkerQuarterNote (worker_id, quarter_id, notes) VALUES (?, ?, ?)
     ON CONFLICT(worker_id, quarter_id) DO UPDATE SET notes = excluded.notes, updated_at = datetime('now')`
  );
}
