import { NextRequest, NextResponse } from "next/server";
import { getDb } from "@/lib/db";
import { withApiErrors } from "@/lib/api-helpers";
import { validateString, ValidationError } from "@/lib/validation";
import { getQuarterNote, mergeQuarterNote, prepareQuarterNoteUpsert, quarterExists } from "@/lib/quarter-notes";
import { QUARTER_ID_MAX } from "@/lib/quarter-id";

/** Per-quarter worker constraints (אילוצים לרבעון). Worker.notes is legacy and not used here. */

export async function GET(req: NextRequest) {
  const quarterId = req.nextUrl.searchParams.get("quarter_id");
  const workerId = req.nextUrl.searchParams.get("worker_id");
  if (!quarterId) return NextResponse.json({ error: "חסר רבעון" }, { status: 400 });

  const db = getDb();
  const rows = workerId
    ? db
        .prepare("SELECT * FROM WorkerQuarterNote WHERE quarter_id = ? AND worker_id = ?")
        .all(quarterId, workerId)
    : db.prepare("SELECT * FROM WorkerQuarterNote WHERE quarter_id = ?").all(quarterId);
  return NextResponse.json(rows);
}

const MAX_NOTE = 5000;

/**
 * Body: { quarter_id, notes: [{ worker_id, notes }], append? }. Upserts each item
 * in one transaction. An empty or null note deletes that worker's note for the
 * quarter. With `append: true` (imports) the text is added to the existing note
 * instead of replacing it, and an empty one changes nothing.
 */
export const PUT = withApiErrors(async (req: Request) => {
  const body = await req.json();
  const quarter_id = validateString(body.quarter_id, "רבעון", QUARTER_ID_MAX);
  if (!Array.isArray(body.notes) || body.notes.length === 0) {
    return NextResponse.json({ error: "אין הערות לעדכון" }, { status: 400 });
  }

  const db = getDb();
  if (!quarterExists(db, quarter_id)) {
    return NextResponse.json({ error: "רבעון לא נמצא" }, { status: 404 });
  }

  const items = (body.notes as unknown[]).map((raw) => {
    const item = (raw ?? {}) as { worker_id?: unknown; notes?: unknown };
    const worker_id = validateString(item.worker_id, "מספר עובד", 50);
    const sent = typeof item.notes === "string" ? item.notes.trim() : "";
    const text = body.append === true ? mergeQuarterNote(getQuarterNote(db, worker_id, quarter_id), sent) : sent;
    if (text.length > MAX_NOTE) throw new ValidationError(`הערה ארוכה מדי (עד ${MAX_NOTE} תווים)`);
    return { worker_id, notes: text };
  });

  const seen = new Set<string>();
  const dupes = items.filter((i) => (seen.has(i.worker_id) ? true : (seen.add(i.worker_id), false)));
  if (dupes.length) {
    return NextResponse.json(
      { error: `עובד מופיע יותר מפעם אחת: ${[...new Set(dupes.map((i) => i.worker_id))].join(", ")}` },
      { status: 400 }
    );
  }

  const exists = db.prepare("SELECT 1 FROM Worker WHERE worker_id = ?");
  const missing = items.filter((i) => !exists.get(i.worker_id)).map((i) => i.worker_id);
  if (missing.length) {
    return NextResponse.json({ error: `עובד לא נמצא: ${missing.join(", ")}` }, { status: 404 });
  }

  const upsert = prepareQuarterNoteUpsert(db);
  const del = db.prepare("DELETE FROM WorkerQuarterNote WHERE worker_id = ? AND quarter_id = ?");

  let saved = 0, deleted = 0;
  db.transaction(() => {
    for (const i of items) {
      if (i.notes) {
        upsert.run(i.worker_id, quarter_id, i.notes);
        saved++;
      } else {
        del.run(i.worker_id, quarter_id);
        deleted++;
      }
    }
  })();

  return NextResponse.json({ ok: true, saved, deleted });
});
