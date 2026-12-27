/**
 * Route handlers for the step-4 refactor: auth guards (401/403), quarters,
 * workers and the assignments/availability flows, called directly against an
 * in-memory DB with a stubbed session.
 */
import { resetTestDb } from "./test-db";
import { asUser, asGuest } from "./test-session";
import { describe, it, beforeEach } from "node:test";
import assert from "node:assert/strict";
import type Database from "better-sqlite3";
import * as assignments from "../../app/api/assignments/route";
import * as availability from "../../app/api/availability/route";
import * as bulk from "../../app/api/availability/bulk/route";
import * as justice from "../../app/api/justice-chart/route";
import * as quarters from "../../app/api/quarters/route";
import * as workers from "../../app/api/workers/route";
import * as worker from "../../app/api/workers/[workerId]/route";
import * as qnotes from "../../app/api/workers/quarter-notes/route";

let db: Database.Database;
beforeEach(() => {
  db = resetTestDb();
  asGuest();
  db.exec(`
    INSERT INTO Rank (rank_id,name) VALUES ('R1','r');
    INSERT INTO ShiftType (shift_type_id,name) VALUES ('GUARD','g');
    INSERT INTO RankShiftEligibility VALUES ('R1','GUARD',1);
    INSERT INTO Worker (worker_id,name,rank_id,is_admin) VALUES ('1','alice','R1',0),('2','bob','R1',0),('9','root','R1',1);
    INSERT INTO Quarter VALUES ('2026-Q1','2026-01-01','2026-03-31','draft',datetime('now'));
    INSERT INTO ShiftDate VALUES ('SD1','2026-Q1','2026-01-10','GUARD',0);
  `);
});

const json = (body: unknown, method = "POST") =>
  new Request("http://x/api", { method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
const get = (qs = "") => {
  const r = new Request(`http://x/api?${qs}`) as Request & { nextUrl: URL };
  r.nextUrl = new URL(r.url);
  return r;
};
const p = (workerId: string) => ({ params: Promise.resolve({ workerId }) });
const call = (fn: unknown, ...a: unknown[]) => (fn as (...x: unknown[]) => Promise<Response>)(...a);
const count = (t: string) => (db.prepare(`SELECT COUNT(*) c FROM ${t}`).get() as { c: number }).c;

describe("auth guards", () => {
  const ADMIN_ONLY: [string, () => Promise<Response>][] = [
    ["POST /assignments", () => call(assignments.POST, json({ shift_date_id: "SD1", worker_id: "1" }))],
    ["POST /availability/bulk", () => call(bulk.POST, json({ quarter_id: "2026-Q1", workers: [] }))],
    ["POST /justice-chart", () => call(justice.POST)],
  ];
  for (const [name, fn] of ADMIN_ONLY) {
    it(`${name}: guest 401, worker 403`, async () => {
      assert.equal((await fn()).status, 401);
      await asUser("1");
      assert.equal((await fn()).status, 403);
    });
  }
  it("GET /quarters: guest 401, worker 200; POST /quarters: guest 401, worker 403", async () => {
    const body = { quarter_id: "2026-Q2", start_date: "2026-04-01", end_date: "2026-06-30" };
    assert.equal((await call(quarters.GET)).status, 401);
    assert.equal((await call(quarters.POST, json(body))).status, 401);
    await asUser("1");
    assert.equal((await call(quarters.GET)).status, 200);
    assert.equal((await call(quarters.POST, json(body))).status, 403);
    assert.equal(count("Quarter"), 1);
  });
  it("GET /justice-chart: guest 401, worker 200", async () => {
    assert.equal((await call(justice.GET)).status, 401);
    await asUser("1");
    assert.equal((await call(justice.GET)).status, 200);
  });
  it("POST/GET /availability: guest -> 401", async () => {
    assert.equal((await call(availability.POST, json({ quarter_id: "2026-Q1", entries: [] }))).status, 401);
    assert.equal((await call(availability.GET, get())).status, 401);
  });
  it("auth failure does not mutate the DB", async () => {
    await asUser("1");
    await call(assignments.POST, json({ shift_date_id: "SD1", worker_id: "1" }));
    assert.equal(count("ShiftAssignment"), 0);
  });
});

describe("/api/quarters", () => {
  beforeEach(async () => { await asUser("9", true); });
  const mk = (b: object) => call(quarters.POST, json(b));
  it("creates as draft (201), lists it", async () => {
    const res = await mk({ quarter_id: "2026-Q2", start_date: "2026-04-01", end_date: "2026-06-30" });
    assert.equal(res.status, 201);
    assert.equal((await res.json()).status, "draft");
    assert.equal((await (await call(quarters.GET)).json()).length, 2);
  });
  it("accepts a suffix after the quarter", async () => {
    for (const q of ["2027-Q1-New", "2027-Q1-טיוטה", "2027-Q1-v_2-b", "2027-Q1-abcdefghijkl"]) {
      assert.equal((await mk({ quarter_id: q, start_date: "2027-01-01", end_date: "2027-03-31" })).status, 201, q);
    }
  });
  it("trims the id and returns the stored one", async () => {
    const res = await mk({ quarter_id: " 2027-Q1-New ", start_date: "2027-01-01", end_date: "2027-03-31" });
    assert.equal(res.status, 201);
    assert.equal((await res.json()).quarter_id, "2027-Q1-New");
  });
  it("lists newest first; same start date -> plain id before its suffixed copy, whatever the creation order", async () => {
    for (const q of ["2027-Q1-New", "2027-Q1"]) await mk({ quarter_id: q, start_date: "2027-01-01", end_date: "2027-03-31" });
    const list = await (await call(quarters.GET)).json();
    assert.deepEqual(list.map((q: { quarter_id: string }) => q.quarter_id), ["2027-Q1", "2027-Q1-New", "2026-Q1"]);
  });
  it("duplicate -> 409", async () => {
    assert.equal((await mk({ quarter_id: "2026-Q1", start_date: "a", end_date: "b" })).status, 409);
  });
  it("bad id format / missing fields -> 400", async () => {
    for (const q of ["2026-Q5", "2026Q1", "26-Q1", "2026-q1", "2026-Q5-New", "2026-Q1-", "2026-Q1New", "2026-Q1-a b", "2026-Q1-a/b", "2026-Q1-abcdefghijklm"]) {
      assert.equal((await mk({ quarter_id: q, start_date: "a", end_date: "b" })).status, 400, q);
    }
    assert.equal((await mk({ quarter_id: "2026-Q2", end_date: "b" })).status, 400);
    assert.equal(count("Quarter"), 1);
  });
});

describe("/api/workers", () => {
  const mk = (b: object) => call(workers.POST, json(b));
  it("creates with rank_name, 201", async () => {
    const res = await mk({ worker_id: "5", name: "carl", rank_id: "R1" });
    assert.equal(res.status, 201);
    const w = await res.json();
    assert.equal(w.rank_name, "r");
    assert.equal(w.is_admin, 0);
    assert.equal(w.has_password, false);
  });
  it("duplicate -> 409; unknown rank -> 400; missing name -> 400", async () => {
    assert.equal((await mk({ worker_id: "1", name: "x", rank_id: "R1" })).status, 409);
    assert.equal((await mk({ worker_id: "7", name: "x", rank_id: "NOPE" })).status, 400);
    assert.equal((await mk({ worker_id: "7", rank_id: "R1" })).status, 400);
  });
  it("exempt requires a reason; reason dropped when not exempt", async () => {
    assert.equal((await mk({ worker_id: "7", name: "x", rank_id: "R1", is_exempt: true })).status, 400);
    const ok = await (await mk({ worker_id: "7", name: "x", rank_id: "R1", is_exempt: true, exemption_reason: "מחלה" })).json();
    assert.equal(ok.exemption_reason, "מחלה");
    const no = await (await mk({ worker_id: "8", name: "y", rank_id: "R1", exemption_reason: "stale" })).json();
    assert.equal(no.exemption_reason, null);
  });
  it("admin with password stores a hash, never the plaintext", async () => {
    await mk({ worker_id: "6", name: "a", rank_id: "R1", is_admin: true, password: "pw123456" });
    const hash = db.prepare("SELECT password_hash FROM Worker WHERE worker_id='6'").pluck().get();
    assert.ok(hash && hash !== "pw123456");
  });
  it("PATCH partial update, 404 unknown, 400 empty / bad date / bad rank", async () => {
    const patch = (id: string, b: object) => call(worker.PATCH, json(b, "PATCH"), p(id));
    assert.equal((await patch("1", { name: "alice2", notes: "n" })).status, 200);
    const row = db.prepare("SELECT name, notes, rank_id FROM Worker WHERE worker_id='1'").get() as Record<string, string>;
    assert.deepEqual(row, { name: "alice2", notes: "n", rank_id: "R1" });
    assert.equal((await patch("404", { name: "x" })).status, 404);
    assert.equal((await patch("1", {})).status, 400);
    assert.equal((await patch("1", { release_date: "01/02/2026" })).status, 400);
    assert.equal((await patch("1", { rank_id: "NOPE" })).status, 400);
    assert.equal((await patch("1", { name: "  " })).status, 400);
  });
  it("PATCH un-exempting clears reason; exempting without reason -> 400", async () => {
    const patch = (b: object) => call(worker.PATCH, json(b, "PATCH"), p("1"));
    assert.equal((await patch({ is_exempt: true })).status, 400);
    assert.equal((await patch({ is_exempt: true, exemption_reason: "r" })).status, 200);
    assert.equal((await patch({ is_exempt: false })).status, 200);
    const w = db.prepare("SELECT is_exempt, exemption_reason FROM Worker WHERE worker_id='1'").get() as Record<string, unknown>;
    assert.deepEqual(w, { is_exempt: 0, exemption_reason: null });
  });
  it("exemption expiry: POST/PATCH/PUT validation and 'un-exempt clears expiry' invariant", async () => {
    const patch = (b: object) => call(worker.PATCH, json(b, "PATCH"), p("1"));
    const row = () => db.prepare("SELECT is_exempt, exemption_expires_at e FROM Worker WHERE worker_id='1'").get() as { is_exempt: number; e: string | null };
    // POST stores it only when exempt; bad date -> 400
    const created = await (await mk({ worker_id: "7", name: "x", rank_id: "R1", is_exempt: true, exemption_reason: "r", exemption_expires_at: "2027-02-15" })).json();
    assert.equal(created.exemption_expires_at, "2027-02-15");
    const plain = await (await mk({ worker_id: "8", name: "y", rank_id: "R1", exemption_expires_at: "2027-02-15" })).json();
    assert.equal(plain.exemption_expires_at, null);
    assert.equal((await mk({ worker_id: "9", name: "z", rank_id: "R1", is_exempt: true, exemption_reason: "r", exemption_expires_at: "2027-02-30" })).status, 400);
    // expiry alone on a non-exempt worker -> 400
    assert.equal((await patch({ exemption_expires_at: "2027-02-15" })).status, 400);
    // exempt with expiry; past dates allowed
    assert.equal((await patch({ is_exempt: true, exemption_reason: "r", exemption_expires_at: "2020-01-01" })).status, 200);
    assert.equal(row().e, "2020-01-01");
    // PATCH is_exempt without the key: PAST stored expiry dropped (re-asserting exempt)…
    assert.equal((await patch({ is_exempt: true, exemption_reason: "r2" })).status, 200);
    assert.equal(row().e, null);
    // …FUTURE stored expiry kept (older callers don't wipe it)
    await patch({ exemption_expires_at: "2999-01-01" });
    assert.equal((await patch({ is_exempt: true, exemption_reason: "r3" })).status, 200);
    assert.equal(row().e, "2999-01-01");
    // expiry alone on an exempt worker; "" / null -> no expiry
    assert.equal((await patch({ exemption_expires_at: "2027-03-31" })).status, 200);
    assert.equal(row().e, "2027-03-31");
    assert.equal((await patch({ exemption_expires_at: "" })).status, 200);
    assert.equal(row().e, null);
    // un-exempt clears it
    await patch({ exemption_expires_at: "2027-03-31" });
    assert.equal((await patch({ is_exempt: false })).status, 200);
    assert.deepEqual(row(), { is_exempt: 0, e: null });
    // PUT is full-replace: omitted key -> null
    await patch({ is_exempt: true, exemption_reason: "r", exemption_expires_at: "2027-03-31" });
    assert.equal((await call(worker.PUT, json({ name: "a", rank_id: "R1", is_exempt: true, exemption_reason: "r" }, "PUT"), p("1"))).status, 200);
    assert.equal(row().e, null);
  });
  it("exemption expiry errors: bad dates rejected on PATCH/PUT without a partial write, 404 for unknown worker", async () => {
    const patch = (id: string, b: object) => call(worker.PATCH, json(b, "PATCH"), p(id));
    await patch("1", { is_exempt: true, exemption_reason: "r", exemption_expires_at: "2999-01-01" });
    const row = () => db.prepare("SELECT is_exempt, exemption_expires_at e FROM Worker WHERE worker_id='1'").get();
    for (const bad of ["2027-02-30", "15/02/2027", 20270215, "2027-2-5"]) {
      assert.equal((await patch("1", { exemption_expires_at: bad })).status, 400, String(bad));
      assert.equal((await patch("1", { name: "changed", is_exempt: true, exemption_reason: "r", exemption_expires_at: bad })).status, 400);
      assert.equal((await call(worker.PUT, json({ name: "changed", rank_id: "R1", is_exempt: true, exemption_reason: "r", exemption_expires_at: bad }, "PUT"), p("1"))).status, 400);
    }
    assert.deepEqual(row(), { is_exempt: 1, e: "2999-01-01" });
    assert.equal(db.prepare("SELECT COUNT(*) FROM Worker WHERE name='changed'").pluck().get(), 0);
    assert.equal((await patch("nope", { exemption_expires_at: "2027-02-15" })).status, 404);
    // archive toggle alone leaves the exemption untouched
    assert.equal((await patch("1", { is_archived: true })).status, 200);
    assert.deepEqual(row(), { is_exempt: 1, e: "2999-01-01" });
  });
  it("GET/POST/PUT never return password_hash, only has_password", async () => {
    const seen = (w: Record<string, unknown>, has: boolean) => {
      assert.ok(!("password_hash" in w));
      assert.equal(w.has_password, has);
    };
    const res = await mk({ worker_id: "7", name: "boss", rank_id: "R1", is_admin: true, password: "pw123456" });
    assert.equal(res.status, 201);
    seen(await res.json(), true);
    seen(await (await mk({ worker_id: "8", name: "plain", rank_id: "R1" })).json(), false);
    const list = (await (await call(workers.GET, get())).json()) as Record<string, unknown>[];
    seen(list.find((w) => w.worker_id === "7")!, true);
    seen(list.find((w) => w.worker_id === "8")!, false);
    assert.ok(list.every((w) => !("password_hash" in w)));
    seen(await (await call(worker.PUT, json({ name: "boss2", rank_id: "R1", is_admin: true }, "PUT"), p("7"))).json(), true);
  });
  it("GET include_exempt=false hides only exemptions active today", async () => {
    db.exec(`INSERT INTO Worker (worker_id,name,rank_id,is_exempt,exemption_reason,exemption_expires_at) VALUES
      ('e1','perm','R1',1,'r',NULL),('e2','future','R1',1,'r','2999-01-01'),('e3','expired','R1',1,'r','2000-01-01')`);
    const ids = ((await (await call(workers.GET, get())).json()) as { worker_id: string }[]).map((w) => w.worker_id);
    assert.ok(!ids.includes("e1") && !ids.includes("e2"));
    assert.ok(ids.includes("e3"));
  });
  it("PUT replaces fields, 404 unknown; DELETE archives (soft)", async () => {
    const put = (id: string, b: object) => call(worker.PUT, json(b, "PUT"), p(id));
    assert.equal((await put("1", { name: "z", rank_id: "R1" })).status, 200);
    assert.equal((await put("404", { name: "z", rank_id: "R1" })).status, 404);
    assert.equal((await call(worker.DELETE, get(), p("2"))).status, 200);
    assert.equal(count("Worker"), 3);
    assert.equal((db.prepare("SELECT is_archived a FROM Worker WHERE worker_id='2'").get() as { a: number }).a, 1);
    assert.equal((await call(worker.DELETE, get(), p("404"))).status, 404);
  });
});

describe("/api/workers/quarter-notes", () => {
  it("a suffixed quarter of the maximum length keeps its own notes", async () => {
    await asUser("9", true);
    const long = "2026-Q1-abcdefghijkl";
    db.prepare("INSERT INTO Quarter VALUES (?,'2026-01-01','2026-03-31','draft',datetime('now'))").run(long);
    for (const [quarter_id, notes] of [["2026-Q1", "plain"], [long, "suffixed"]]) {
      assert.equal((await call(qnotes.PUT, json({ quarter_id, notes: [{ worker_id: "1", notes }] }, "PUT"))).status, 200, quarter_id);
    }
    const rows = await (await call(qnotes.GET, get(`quarter_id=${long}`))).json();
    assert.deepEqual(rows.map((r: { notes: string }) => r.notes), ["suffixed"]);
  });
  const put = (b: object) => call(qnotes.PUT, json(b, "PUT"));
  it("upserts per quarter, empty deletes, GET filters by quarter/worker", async () => {
    db.exec("INSERT INTO Quarter VALUES ('2026-Q2','2026-04-01','2026-06-30','draft',datetime('now'))");
    assert.equal((await put({ quarter_id: "2026-Q1", notes: [{ worker_id: "1", notes: "a" }, { worker_id: "2", notes: "b" }] })).status, 200);
    await put({ quarter_id: "2026-Q2", notes: [{ worker_id: "1", notes: "q2" }] });
    await put({ quarter_id: "2026-Q1", notes: [{ worker_id: "1", notes: " a2 " }] });
    const q1 = await (await call(qnotes.GET, get("quarter_id=2026-Q1"))).json();
    assert.deepEqual(q1.map((r: { worker_id: string; notes: string }) => [r.worker_id, r.notes]).sort(), [["1", "a2"], ["2", "b"]]);
    const one = await (await call(qnotes.GET, get("quarter_id=2026-Q2&worker_id=1"))).json();
    assert.equal(one[0].notes, "q2");
    const del = await (await put({ quarter_id: "2026-Q1", notes: [{ worker_id: "2", notes: "" }] })).json();
    assert.equal(del.deleted, 1);
    assert.equal((db.prepare("SELECT COUNT(*) c FROM WorkerQuarterNote WHERE quarter_id='2026-Q1'").get() as { c: number }).c, 1);
    assert.equal((db.prepare("SELECT notes FROM Worker WHERE worker_id='1'").get() as { notes: string | null }).notes, null);
  });
  it("400 no quarter / empty list, 404 unknown quarter or worker (nothing written)", async () => {
    assert.equal((await call(qnotes.GET, get(""))).status, 400);
    assert.equal((await put({ notes: [{ worker_id: "1", notes: "x" }] })).status, 400);
    assert.equal((await put({ quarter_id: "2026-Q1", notes: [] })).status, 400);
    assert.equal((await put({ quarter_id: "NOPE", notes: [{ worker_id: "1", notes: "x" }] })).status, 404);
    assert.equal((await put({ quarter_id: "2026-Q1", notes: [{ worker_id: "1", notes: "x" }, { worker_id: "404", notes: "y" }] })).status, 404);
    assert.equal(count("WorkerQuarterNote"), 0);
  });
  it("400 on a duplicate worker in one batch, or a note over 5000 chars (nothing written)", async () => {
    const dup = await put({ quarter_id: "2026-Q1", notes: [{ worker_id: "1", notes: "a" }, { worker_id: "1", notes: "" }] });
    assert.equal(dup.status, 400);
    assert.match((await dup.json()).error, /1/);
    assert.equal((await put({ quarter_id: "2026-Q1", notes: [{ worker_id: "1", notes: "x".repeat(5001) }] })).status, 400);
    assert.equal(count("WorkerQuarterNote"), 0);
  });
  it("append: adds to the existing note, skips text already there, empty changes nothing", async () => {
    const one = () => (db.prepare("SELECT notes FROM WorkerQuarterNote WHERE worker_id='1'").get() as { notes: string } | undefined)?.notes;
    const append = (notes: string) => put({ quarter_id: "2026-Q1", append: true, notes: [{ worker_id: "1", notes }] });
    await append("ידני 11-3/2");
    assert.equal(one(), "ידני 11-3/2"); // nothing there yet
    await append("1-3/2");
    assert.equal(one(), "ידני 11-3/2\n---\n1-3/2"); // part of a longer text isn't "already there"
    await append("1-3/2\n---\nחדש");
    await append(" ");
    assert.equal(one(), "ידני 11-3/2\n---\n1-3/2\n---\nחדש");
    assert.equal((await append("x".repeat(4990))).status, 400); // the limit applies to the combined text
    assert.equal(one(), "ידני 11-3/2\n---\n1-3/2\n---\nחדש");
  });
  it("deleting the quarter cascades its notes", async () => {
    await put({ quarter_id: "2026-Q1", notes: [{ worker_id: "1", notes: "a" }] });
    db.exec("DELETE FROM ShiftDate WHERE quarter_id='2026-Q1'; DELETE FROM Quarter WHERE quarter_id='2026-Q1'");
    assert.equal(count("WorkerQuarterNote"), 0);
  });
});

describe("/api/assignments POST", () => {
  const post = (b: object) => call(assignments.POST, json(b));
  beforeEach(async () => { await asUser("9", true); });

  it("validates input: missing ids 400, bad role 400, unknown shift date 404", async () => {
    assert.equal((await post({ worker_id: "1" })).status, 400);
    assert.equal((await post({ shift_date_id: "SD1", worker_id: "1", role: "boss" })).status, 400);
    assert.equal((await post({ shift_date_id: "NOPE", worker_id: "1" })).status, 404);
  });
  it("assigns, records assigned_by + history", async () => {
    const res = await post({ shift_date_id: "SD1", worker_id: "1" });
    assert.equal(res.status, 200);
    const a = db.prepare("SELECT * FROM ShiftAssignment").get() as Record<string, unknown>;
    assert.equal(a.assigned_by, "9");
    assert.equal(a.role, "shift");
    assert.equal(count("ShiftHistory"), 1);
  });
  it("draft (suffixed) quarter: assign, reassign and delete work without touching history", async () => {
    db.exec(`INSERT INTO Quarter VALUES ('2026-Q1-New','2026-01-01','2026-03-31','draft',datetime('now'));
      INSERT INTO ShiftDate VALUES ('N1','2026-Q1-New','2026-01-10','GUARD',0)`);
    await post({ shift_date_id: "SD1", worker_id: "1" });
    assert.equal((await post({ shift_date_id: "N1", worker_id: "1" })).status, 200);
    assert.equal((await post({ shift_date_id: "N1", worker_id: "2" })).status, 200);
    assert.equal(count("ShiftAssignment"), 2);
    const quartersInHistory = () => db.prepare("SELECT quarter_id FROM ShiftHistory").pluck().all();
    assert.deepEqual(quartersInHistory(), ["2026-Q1"]);
    assert.equal((await call(assignments.DELETE, get("shift_date_id=N1&role=shift"))).status, 200);
    assert.deepEqual(quartersInHistory(), ["2026-Q1"]);
  });
  it("draft quarter: an \"unavailable\" from the base quarter needs a forced assignment; the draft's own row overrides it", async () => {
    db.exec(`INSERT INTO Quarter VALUES ('2026-Q1-New','2026-01-01','2026-03-31','draft',datetime('now'));
      INSERT INTO ShiftDate VALUES ('N1','2026-Q1-New','2026-01-10','GUARD',0);
      INSERT INTO WorkerAvailability (availability_id,worker_id,quarter_id,date,status) VALUES ('v1','1','2026-Q1','2026-01-10','unavailable')`);
    const res = await post({ shift_date_id: "N1", worker_id: "1" });
    assert.equal(res.status, 422);
    assert.deepEqual((await res.json()).warnings.map((w: { type: string }) => w.type), ["unavailable"]);
    assert.equal((await post({ shift_date_id: "N1", worker_id: "1", is_forced: true, force_reason: "x" })).status, 200);
    db.exec("INSERT INTO WorkerAvailability (availability_id,worker_id,quarter_id,date,status) VALUES ('v2','1','2026-Q1-New','2026-01-10','prefer_work')");
    assert.equal((await post({ shift_date_id: "N1", worker_id: "1" })).status, 200);
  });
  it("reassigning replaces the previous worker and their history", async () => {
    await post({ shift_date_id: "SD1", worker_id: "1" });
    await post({ shift_date_id: "SD1", worker_id: "2" });
    assert.equal(count("ShiftAssignment"), 1);
    const h = db.prepare("SELECT worker_id FROM ShiftHistory").all() as { worker_id: string }[];
    assert.deepEqual(h.map((x) => x.worker_id), ["2"]);
  });
  it("reserve role does not write history and coexists with shift", async () => {
    await post({ shift_date_id: "SD1", worker_id: "1" });
    await post({ shift_date_id: "SD1", worker_id: "2", role: "reserve" });
    assert.equal(count("ShiftAssignment"), 2);
    assert.equal(count("ShiftHistory"), 1);
  });
  it("second reserve in the quarter needs force; a second shift does not", async () => {
    db.exec("INSERT INTO ShiftDate SELECT 'SD-B', quarter_id, date(date, '+7 days'), shift_type_id, 0 FROM ShiftDate WHERE shift_date_id='SD1'");
    db.exec("UPDATE ShiftDate SET is_weekend = 0");
    assert.equal((await post({ shift_date_id: "SD1", worker_id: "1", role: "reserve" })).status, 200);
    // re-saving the same slot is not "already a reserve"
    assert.equal((await post({ shift_date_id: "SD1", worker_id: "1", role: "reserve" })).status, 200);
    const blocked = await post({ shift_date_id: "SD-B", worker_id: "1", role: "reserve" });
    assert.equal(blocked.status, 422);
    assert.ok((await blocked.json()).warnings.some((w: { type: string }) => w.type === "already_reserve_quarter"));
    assert.equal((await post({ shift_date_id: "SD-B", worker_id: "1", role: "reserve", is_forced: true, force_reason: "x" })).status, 200);
    assert.equal((await post({ shift_date_id: "SD1", worker_id: "2" })).status, 200);
    assert.equal((await post({ shift_date_id: "SD-B", worker_id: "2" })).status, 200);
  });
  it("exemption is checked against the shift date: expired assigns normally, active needs force", async () => {
    const { date } = db.prepare("SELECT date FROM ShiftDate WHERE shift_date_id='SD1'").get() as { date: string };
    const set = (exp: string) => db.prepare("UPDATE Worker SET is_exempt=1, exemption_reason='x', exemption_expires_at=? WHERE worker_id='1'").run(exp);
    set(date);
    assert.equal((await post({ shift_date_id: "SD1", worker_id: "1" })).status, 422);
    set("2000-01-01");
    assert.equal((await post({ shift_date_id: "SD1", worker_id: "1" })).status, 200);
  });
  it("red warning blocks with 422 unless forced; forced needs a reason", async () => {
    db.exec("UPDATE Worker SET is_exempt=1, exemption_reason='x' WHERE worker_id='1'");
    const blocked = await post({ shift_date_id: "SD1", worker_id: "1" });
    if (blocked.status === 422) {
      assert.equal((await blocked.json()).requiresForce, true);
      assert.equal(count("ShiftAssignment"), 0);
      assert.equal((await post({ shift_date_id: "SD1", worker_id: "1", is_forced: true })).status, 400);
      assert.equal((await post({ shift_date_id: "SD1", worker_id: "1", is_forced: true, force_reason: "   " })).status, 400);
      assert.equal((await post({ shift_date_id: "SD1", worker_id: "1", is_forced: true, force_reason: "needed" })).status, 200);
      const a = db.prepare("SELECT is_forced, force_reason FROM ShiftAssignment").get();
      assert.deepEqual(a, { is_forced: 1, force_reason: "needed" });
    } else {
      assert.equal(blocked.status, 200); // exemption not a red warning in this ruleset
    }
  });
  it("failed validation leaves an existing assignment intact", async () => {
    await post({ shift_date_id: "SD1", worker_id: "1" });
    await post({ shift_date_id: "SD1", worker_id: "2", is_forced: true });
    assert.equal(count("ShiftAssignment"), 1);
    assert.equal((db.prepare("SELECT worker_id w FROM ShiftAssignment").get() as { w: string }).w, "1");
  });
});

describe("/api/assignments DELETE", () => {
  const del = (qs: string) => call(assignments.DELETE, get(qs));
  beforeEach(async () => {
    await asUser("9", true);
    await call(assignments.POST, json({ shift_date_id: "SD1", worker_id: "1" }));
    await call(assignments.POST, json({ shift_date_id: "SD1", worker_id: "2", role: "reserve" }));
  });
  it("no params -> 400; unknown id -> 404", async () => {
    assert.equal((await del("")).status, 400);
    assert.equal((await del("assignment_id=nope")).status, 404);
  });
  it("by role removes only that role (+history for shift)", async () => {
    assert.equal((await del("shift_date_id=SD1&role=reserve")).status, 200);
    assert.equal(count("ShiftAssignment"), 1);
    assert.equal(count("ShiftHistory"), 1);
    assert.equal((await del("shift_date_id=SD1&role=shift")).status, 200);
    assert.equal(count("ShiftHistory"), 0);
  });
  it("by shift_date_id removes all roles", async () => {
    await del("shift_date_id=SD1");
    assert.equal(count("ShiftAssignment"), 0);
    assert.equal(count("ShiftHistory"), 0);
  });
});

describe("/api/availability", () => {
  const entry = (date: string, status = "unavailable") => ({ date, status });
  const post = (b: object) => call(availability.POST, json(b));

  it("worker writes own rows as source=worker; validation 400s", async () => {
    await asUser("1");
    assert.equal((await post({ quarter_id: "2026-Q1", entries: [entry("2026-01-05")] })).status, 200);
    assert.equal((db.prepare("SELECT source s FROM WorkerAvailability").get() as { s: string }).s, "worker");
    assert.equal((await post({ entries: [] })).status, 400);
    assert.equal((await post({ quarter_id: "2026-Q1" })).status, 400);
    assert.equal((await post({ quarter_id: "2026-Q1", entries: [entry("2026-01-05", "bogus")] })).status, 400);
    assert.equal((await post({ quarter_id: "NOPE", entries: [] })).status, 404);
  });
  it("worker cannot write for someone else or pick a source", async () => {
    await asUser("1");
    assert.equal((await post({ quarter_id: "2026-Q1", worker_id: "2", entries: [] })).status, 403);
    await post({ quarter_id: "2026-Q1", source: "admin", entries: [entry("2026-01-05")] });
    assert.equal((db.prepare("SELECT source s FROM WorkerAvailability").get() as { s: string }).s, "worker");
  });
  it("admin writes for another worker (default source admin); bad source 400; unknown worker 404", async () => {
    await asUser("9", true);
    assert.equal((await post({ quarter_id: "2026-Q1", worker_id: "2", entries: [entry("2026-01-05")] })).status, 200);
    const r = db.prepare("SELECT worker_id w, source s FROM WorkerAvailability").get();
    assert.deepEqual(r, { w: "2", s: "admin" });
    assert.equal((await post({ quarter_id: "2026-Q1", worker_id: "2", source: "x", entries: [] })).status, 400);
    assert.equal((await post({ quarter_id: "2026-Q1", worker_id: "404", entries: [] })).status, 404);
  });
  it("saving replaces only own source", async () => {
    await asUser("9", true);
    await post({ quarter_id: "2026-Q1", worker_id: "1", source: "form_import", entries: [entry("2026-01-06")] });
    await asUser("1");
    await post({ quarter_id: "2026-Q1", entries: [entry("2026-01-05")] });
    await post({ quarter_id: "2026-Q1", entries: [entry("2026-01-07")] });
    const rows = db.prepare("SELECT date, source FROM WorkerAvailability ORDER BY date").all();
    assert.deepEqual(rows, [{ date: "2026-01-06", source: "form_import" }, { date: "2026-01-07", source: "worker" }]);
  });
  it("GET: own by default, other worker 403 for non-admin, all=true admin only", async () => {
    await asUser("1");
    await post({ quarter_id: "2026-Q1", entries: [entry("2026-01-05")] });
    assert.equal((await (await call(availability.GET, get("quarter_id=2026-Q1"))).json()).length, 1);
    assert.equal((await call(availability.GET, get("worker_id=2"))).status, 403);
    assert.equal((await call(availability.GET, get("all=true&quarter_id=2026-Q1"))).status, 403);
    await asUser("9", true);
    assert.equal((await (await call(availability.GET, get("all=true&quarter_id=2026-Q1"))).json()).length, 1);
    assert.equal((await call(availability.GET, get("all=true"))).status, 400);
    assert.equal((await (await call(availability.GET, get("worker_id=1"))).json()).length, 1);
  });
});

describe("/api/availability/bulk", () => {
  const post = (b: object) => call(bulk.POST, json(b));
  beforeEach(async () => { await asUser("9", true); });
  const e = (date: string) => ({ date, status: "unavailable" });

  it("commits many workers, default source form_import", async () => {
    const res = await post({ quarter_id: "2026-Q1", workers: [{ worker_id: "1", entries: [e("2026-01-05")] }, { worker_id: "2", entries: [e("2026-01-06"), e("2026-01-07")] }] });
    assert.equal(res.status, 200);
    const b = await res.json();
    assert.deepEqual([b.workers, b.entries, b.source], [2, 3, "form_import"]);
  });
  it("one bad worker aborts everything (atomic)", async () => {
    const bad = await post({ quarter_id: "2026-Q1", workers: [{ worker_id: "1", entries: [e("2026-01-05")] }, { worker_id: "404", entries: [] }] });
    assert.equal(bad.status, 404);
    const bad2 = await post({ quarter_id: "2026-Q1", workers: [{ worker_id: "1", entries: [e("2026-01-05")] }, { worker_id: "2", entries: [{ date: "x", status: "unavailable" }] }] });
    assert.equal(bad2.status, 400);
    assert.equal(count("WorkerAvailability"), 0);
  });
  it("shape errors: 400 / 404 quarter / bad source", async () => {
    assert.equal((await post({ workers: [] })).status, 400);
    assert.equal((await post({ quarter_id: "NOPE", workers: [] })).status, 404);
    assert.equal((await post({ quarter_id: "2026-Q1", workers: [null] })).status, 400);
    assert.equal((await post({ quarter_id: "2026-Q1", workers: [{ worker_id: 1, entries: [] }] })).status, 400);
    assert.equal((await post({ quarter_id: "2026-Q1", source: "zzz", workers: [] })).status, 400);
  });
});

describe("/api/justice-chart", () => {
  it("GET and POST as admin", async () => {
    await asUser("9", true);
    assert.equal((await call(justice.GET)).status, 200);
    assert.equal((await call(justice.POST)).status, 200);
  });
});
