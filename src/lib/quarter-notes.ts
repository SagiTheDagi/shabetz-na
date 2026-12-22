import type { Database } from "better-sqlite3";

/**
 * Per-quarter worker constraints (WorkerQuarterNote, "אילוצים לרבעון").
 * Shared by the quarter-notes API, the worker file import and the legacy
 * notes migration. No "@/" imports: scripts/migrate.ts loads this through
 * legacy-notes.ts with plain tsx.
 */

/** Joins texts from several sources into one quarter note. */
export const QUARTER_NOTE_SEPARATOR = "\n---\n";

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
