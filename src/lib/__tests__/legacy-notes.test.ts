/** Moving the old Worker.notes into one quarter's constraints. Run: npm test */
import { resetTestDb } from "./test-db";
import { describe, it, beforeEach } from "node:test";
import assert from "node:assert/strict";
import type Database from "better-sqlite3";
import { moveLegacyNotesToQuarter, countLegacyNotes } from "../legacy-notes";

let db: Database.Database;
const note = (w: string, q = "2026-Q3") =>
  (db.prepare("SELECT notes FROM WorkerQuarterNote WHERE worker_id = ? AND quarter_id = ?").get(w, q) as { notes: string } | undefined)?.notes;
const legacy = (w: string) => (db.prepare("SELECT notes FROM Worker WHERE worker_id = ?").get(w) as { notes: string | null }).notes;

beforeEach(() => {
  db = resetTestDb();
  db.exec(`
    INSERT INTO Rank (rank_id,name) VALUES ('R1','r');
    INSERT INTO Quarter VALUES ('2026-Q3','2026-07-01','2026-09-30','draft',datetime('now'));
    INSERT INTO Worker (worker_id,name,rank_id,notes) VALUES
      ('1','a','R1','1-3/7, 22-30/7'), ('2','b','R1','  '), ('3','c','R1',NULL), ('4','d','R1',' 5/8 ');
  `);
});

describe("moveLegacyNotesToQuarter", () => {
  it("moves non-empty notes (trimmed) into the quarter and clears Worker.notes", () => {
    assert.equal(countLegacyNotes(db), 2);
    assert.deepEqual(moveLegacyNotesToQuarter(db, "2026-Q3"), { moved: 2 });
    assert.equal(note("1"), "1-3/7, 22-30/7");
    assert.equal(note("4"), "5/8");
    assert.equal(note("2"), undefined); // whitespace only: nothing to move
    assert.equal(note("3"), undefined);
    assert.equal(legacy("1"), null);
    assert.equal(legacy("4"), null);
    assert.equal(countLegacyNotes(db), 0);
  });

  it("appends to existing quarter text, and doesn't duplicate text already there", () => {
    db.exec(`INSERT INTO WorkerQuarterNote (worker_id,quarter_id,notes) VALUES
      ('1','2026-Q3','מהטופס'), ('4','2026-Q3','כבר: 5/8')`);
    moveLegacyNotesToQuarter(db, "2026-Q3");
    assert.equal(note("1"), "מהטופס\n---\n1-3/7, 22-30/7");
    assert.equal(note("4"), "כבר: 5/8");
  });

  it("is safe to re-run (second run moves nothing)", () => {
    moveLegacyNotesToQuarter(db, "2026-Q3");
    assert.deepEqual(moveLegacyNotesToQuarter(db, "2026-Q3"), { moved: 0 });
    assert.equal(note("1"), "1-3/7, 22-30/7");
  });

  it("unknown quarter -> error, nothing changes", () => {
    const r = moveLegacyNotesToQuarter(db, "2099-Q1");
    assert.ok("error" in r);
    assert.equal(legacy("1"), "1-3/7, 22-30/7");
    assert.equal((db.prepare("SELECT COUNT(*) c FROM WorkerQuarterNote").get() as { c: number }).c, 0);
  });
});
