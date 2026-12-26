import { NextRequest, NextResponse } from "next/server";
import { getDb } from "@/lib/db";
import { hashPassword } from "@/lib/auth";
import { withApiErrors } from "@/lib/api-helpers";
import { toPublicWorker } from "@/lib/public-worker";
import type { WorkerWithRank } from "@/lib/types";
import { todayIso } from "@/lib/exemption";
import { validateString, validateOptionalString, validateBoolean, validateExemptionExpiry } from "@/lib/validation";

type Params = { params: Promise<{ workerId: string }> };

export const PUT = withApiErrors(async (req: NextRequest, { params }: Params) => {
  const { workerId } = await params;
  const body = await req.json();
  const name = validateString(body.name, "שם עובד", 100);
  const rank_id = validateString(body.rank_id, "דרגה", 20);
  const is_admin = validateBoolean(body.is_admin);
  const is_exempt = validateBoolean(body.is_exempt);
  const exemption_reason = is_exempt
    ? validateString(body.exemption_reason, "סיבת פטור", 500)
    : null;
  // PUT is a full replace: missing exemption_expires_at → no expiry. Un-exempt clears it.
  const exemption_expires_at = is_exempt ? validateExemptionExpiry(body.exemption_expires_at) : null;
  const receives_shift_allocation = validateBoolean(body.receives_shift_allocation ?? true);
  const branch = validateOptionalString(body.branch, "ענף", 100);
  const team = validateOptionalString(body.team, "צוות", 100);

  const db = getDb();

  const rankExists = db.prepare("SELECT rank_id FROM Rank WHERE rank_id = ?").get(rank_id);
  if (!rankExists) {
    return NextResponse.json({ error: "דרגה לא נמצאה" }, { status: 400 });
  }

  let password_hash_update = "";
  const values: unknown[] = [name, rank_id, is_admin, is_exempt, exemption_reason, exemption_expires_at, receives_shift_allocation, branch, team];

  if (is_admin && body.password) {
    const hash = await hashPassword(body.password);
    password_hash_update = ", password_hash = ?";
    values.push(hash);
  }

  values.push(workerId);

  const result = db.prepare(
    `UPDATE Worker SET name = ?, rank_id = ?, is_admin = ?, is_exempt = ?, exemption_reason = ?, exemption_expires_at = ?, receives_shift_allocation = ?, branch = ?, team = ?, updated_at = datetime('now')${password_hash_update} WHERE worker_id = ?`
  ).run(...values);

  if (result.changes === 0) {
    return NextResponse.json({ error: "עובד לא נמצא" }, { status: 404 });
  }

  const updated = db.prepare(
    "SELECT w.*, r.name as rank_name FROM Worker w JOIN Rank r ON r.rank_id = w.rank_id WHERE w.worker_id = ?"
  ).get(workerId) as WorkerWithRank;
  return NextResponse.json(toPublicWorker(updated));
});

export const PATCH = withApiErrors(async (req: NextRequest, { params }: Params) => {
  const { workerId } = await params;
  const body = await req.json();
  const db = getDb();

  const fields: string[] = [];
  const values: unknown[] = [];

  if ("name" in body) {
    fields.push("name = ?");
    values.push(validateString(body.name, "שם עובד", 100));
  }
  if ("rank_id" in body) {
    const rank_id = validateString(body.rank_id, "דרגה", 20);
    if (!db.prepare("SELECT rank_id FROM Rank WHERE rank_id = ?").get(rank_id)) {
      return NextResponse.json({ error: "דרגה לא נמצאה" }, { status: 400 });
    }
    fields.push("rank_id = ?");
    values.push(rank_id);
  }
  if ("release_date" in body) {
    const rd = validateOptionalString(body.release_date, "תאריך שחרור", 10);
    if (rd && !/^\d{4}-\d{2}-\d{2}$/.test(rd)) {
      return NextResponse.json({ error: "תאריך שחרור לא תקין" }, { status: 400 });
    }
    fields.push("release_date = ?");
    values.push(rd);
  }
  if ("is_admin" in body) {
    fields.push("is_admin = ?");
    values.push(validateBoolean(body.is_admin));
  }
  if (typeof body.password === "string" && body.password.length > 0) {
    fields.push("password_hash = ?");
    values.push(await hashPassword(body.password));
  }
  if ("is_exempt" in body) {
    const exempt = validateBoolean(body.is_exempt);
    fields.push("is_exempt = ?");
    values.push(exempt);
    if (exempt) {
      const reason = validateString(body.exemption_reason, "סיבת פטור", 500);
      fields.push("exemption_reason = ?");
      values.push(reason);
      // Key sent → use it. Key absent (older callers): keep a FUTURE stored
      // expiry, but drop a PAST one — re-asserting exempt must not be silently
      // overridden by a stale date (src/lib/exemption.ts).
      if ("exemption_expires_at" in body) {
        fields.push("exemption_expires_at = ?");
        values.push(validateExemptionExpiry(body.exemption_expires_at));
      } else {
        fields.push("exemption_expires_at = CASE WHEN exemption_expires_at < ? THEN NULL ELSE exemption_expires_at END");
        values.push(todayIso());
      }
    } else {
      fields.push("exemption_reason = ?");
      values.push(null);
      // Invariant: no expiry without an exemption (src/lib/exemption.ts).
      fields.push("exemption_expires_at = ?");
      values.push(null);
    }
  } else if ("exemption_expires_at" in body) {
    // Expiry alone: only allowed on a worker who is currently flagged exempt.
    const cur = db.prepare("SELECT is_exempt FROM Worker WHERE worker_id = ?").get(workerId) as { is_exempt: number } | undefined;
    if (!cur) return NextResponse.json({ error: "עובד לא נמצא" }, { status: 404 });
    if (cur.is_exempt !== 1) {
      return NextResponse.json({ error: "לא ניתן להגדיר תפוגת פטור לעובד שאינו פטור" }, { status: 400 });
    }
    fields.push("exemption_expires_at = ?");
    values.push(validateExemptionExpiry(body.exemption_expires_at));
  }
  if ("receives_shift_allocation" in body) {
    fields.push("receives_shift_allocation = ?");
    values.push(validateBoolean(body.receives_shift_allocation));
  }
  if ("notes" in body) {
    fields.push("notes = ?");
    values.push(body.notes ?? null);
  }
  if ("standing_constraints" in body) {
    fields.push("standing_constraints = ?");
    values.push(body.standing_constraints ?? null);
  }
  if ("is_archived" in body) {
    fields.push("is_archived = ?");
    values.push(validateBoolean(body.is_archived) ? 1 : 0);
  }
  if ("branch" in body) {
    fields.push("branch = ?");
    values.push(body.branch ?? null);
  }
  if ("team" in body) {
    fields.push("team = ?");
    values.push(body.team ?? null);
  }
  if ("in_whatsapp_group" in body) {
    fields.push("in_whatsapp_group = ?");
    values.push(validateBoolean(body.in_whatsapp_group) ? 1 : 0);
  }
  if ("phone" in body) {
    fields.push("phone = ?");
    values.push(body.phone ?? null);
  }

  if (fields.length === 0) {
    return NextResponse.json({ error: "אין שדות לעדכון" }, { status: 400 });
  }

  fields.push("updated_at = datetime('now')");
  values.push(workerId);

  const result = db
    .prepare(`UPDATE Worker SET ${fields.join(", ")} WHERE worker_id = ?`)
    .run(...values);

  if (result.changes === 0) {
    return NextResponse.json({ error: "עובד לא נמצא" }, { status: 404 });
  }

  return NextResponse.json({ ok: true });
});

export async function DELETE(_req: NextRequest, { params }: Params) {
  const { workerId } = await params;
  const db = getDb();

  const result = db.prepare(
    "UPDATE Worker SET is_archived = 1, updated_at = datetime('now') WHERE worker_id = ?"
  ).run(workerId);

  if (result.changes === 0) {
    return NextResponse.json({ error: "עובד לא נמצא" }, { status: 404 });
  }
  return NextResponse.json({ ok: true });
}
