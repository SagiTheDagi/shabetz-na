import type { Database } from "better-sqlite3";
import { QUARTER_NOTE_SEPARATOR, prepareQuarterNoteUpsert, quarterExists } from "./quarter-notes";

/** Workers whose legacy Worker.notes still has text. */
const HAS_LEGACY_NOTES = "notes IS NOT NULL AND TRIM(notes) <> ''";

/**
 * Worker.notes used to hold each worker's constraints for "the current
 * quarter" (e.g. "1-3/7, 22-30/7"), with no quarter attached. Those now live
 * per quarter in WorkerQuarterNote (shown as "אילוצים לרבעון"), and the UI no
 * longer shows Worker.notes.
 *
 * Moves every non-empty Worker.notes into the given quarter, appending to any
 * text already there, then clears Worker.notes. All-or-nothing.
 */
export function moveLegacyNotesToQuarter(
  db: Database,
  quarterId: string
): { moved: number } | { error: string } {
  if (!quarterExists(db, quarterId)) {
    return { error: `quarter ${quarterId} not found` };
  }

  const rows = db
    .prepare(`SELECT worker_id, notes FROM Worker WHERE ${HAS_LEGACY_NOTES}`)
    .all() as { worker_id: string; notes: string }[];

  const existing = db.prepare(
    "SELECT notes FROM WorkerQuarterNote WHERE worker_id = ? AND quarter_id = ?"
  );
  const upsert = prepareQuarterNoteUpsert(db);
  const clear = db.prepare("UPDATE Worker SET notes = NULL WHERE worker_id = ?");

  db.transaction(() => {
    for (const r of rows) {
      const legacy = r.notes.trim();
      const current = (existing.get(r.worker_id, quarterId) as { notes: string } | undefined)?.notes;
      // Don't duplicate when re-run, or when the same text was already imported.
      const merged = !current
        ? legacy
        : current.includes(legacy)
          ? current
          : `${current}${QUARTER_NOTE_SEPARATOR}${legacy}`;
      upsert.run(r.worker_id, quarterId, merged);
      clear.run(r.worker_id);
    }
  })();

  return { moved: rows.length };
}

/** Workers that still have text in the legacy Worker.notes field. */
export function countLegacyNotes(db: Database): number {
  return (db.prepare(`SELECT COUNT(*) c FROM Worker WHERE ${HAS_LEGACY_NOTES}`).get() as { c: number }).c;
}
