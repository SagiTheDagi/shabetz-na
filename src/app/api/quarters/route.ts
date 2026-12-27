import { NextResponse } from "next/server";
import { getDb } from "@/lib/db";
import { validateString } from "@/lib/validation";
import { requireSession, requireAdmin } from "@/lib/auth";
import { withApiErrors, insertOrConflict } from "@/lib/api-helpers";
import { QUARTER_ID_MAX, QUARTER_ID_RE } from "@/lib/quarter-id";

export const GET = withApiErrors(async () => {
  await requireSession();
  const db = getDb();
  const quarters = db.prepare("SELECT * FROM Quarter ORDER BY start_date DESC, quarter_id").all();
  return NextResponse.json(quarters);
});

export const POST = withApiErrors(async (req: Request) => {
  await requireAdmin();
  const body = await req.json();
  const quarter_id = validateString(body.quarter_id, "מזהה רבעון", QUARTER_ID_MAX);
  const start_date = validateString(body.start_date, "תאריך התחלה", 10);
  const end_date = validateString(body.end_date, "תאריך סיום", 10);

  if (!QUARTER_ID_RE.test(quarter_id)) {
    return NextResponse.json({ error: "פורמט רבעון לא תקין (דוגמאות: 2026-Q1, 2026-Q1-New)" }, { status: 400 });
  }

  return insertOrConflict({
    table: "Quarter",
    idColumn: "quarter_id",
    row: { quarter_id, start_date, end_date, status: "draft" },
    conflictMessage: "רבעון זה כבר קיים",
  });
});
