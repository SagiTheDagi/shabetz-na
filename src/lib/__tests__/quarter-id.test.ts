/** Quarter id pattern, max length and start month. Run: npm test */
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import Database from "better-sqlite3";
import { QUARTER_ID_MAX, QUARTER_ID_RE, baseQuarterId, draftQuarterSql, isDraftQuarter, quarterStartMonth } from "../quarter-id";

const VALID = [
  "2026-Q1", "2026-Q4", "2026-Q1-New", "2026-Q1-טיוטה", "2026-Q1-אבגדהוזחטיכ", "2026-Q1-תםןץףך",
  "2026-Q1-2", "2026-Q1-_", "2026-Q1--", "2026-Q1-v_2-b", "2026-Q1-abcdefghijkl",
];
const INVALID = [
  "", "2026", "2026Q1", "26-Q1", "2026-q1", "2026-Q0", "2026-Q5", "2026-Q12", "2026-Q1-", "2026-Q1New",
  "2026-Q1-a b", "2026-Q1-a/b", "2026-Q1-a.b", "2026-Q1-a&b", "2026-Q1-a%b", "2026-Q1-a;b", "2026-Q1-$(x)",
  "2026-Q1-é", "2026-Q1-שׁ", "2026-Q1-abcdefghijklm", " 2026-Q1", "2026-Q1 ", "2026-Q1\n", "2026-Q1-New\n", "x2026-Q1",
];

describe("QUARTER_ID_RE", () => {
  it("accepts a plain id and a letters/digits/_/- suffix, up to QUARTER_ID_MAX", () => {
    for (const id of VALID) {
      assert.ok(QUARTER_ID_RE.test(id), id);
      assert.ok(id.length <= QUARTER_ID_MAX, id);
    }
    assert.ok(VALID.some((id) => id.length === QUARTER_ID_MAX), "the longest valid id uses the whole limit");
  });
  it("rejects everything else", () => {
    for (const id of INVALID) assert.ok(!QUARTER_ID_RE.test(id), JSON.stringify(id));
  });
  it("scripts/deploy.sh --notes-quarter uses the same pattern", () => {
    const sh = readFileSync(join(process.cwd(), "scripts/deploy.sh"), "utf8");
    const bash = sh.match(/"\$NOTES_QUARTER" =~ (\S+) \]\]/);
    assert.ok(bash, "pattern found in deploy.sh");
    const re = new RegExp(bash[1]);
    for (const id of VALID) assert.ok(re.test(id), id);
    for (const id of INVALID) assert.ok(!re.test(id), JSON.stringify(id));
  });
});

describe("draft quarters", () => {
  it("suffix = draft; the JS and SQL checks agree", () => {
    const db = new Database(":memory:");
    const sql = db.prepare(`SELECT ${draftQuarterSql("q")} FROM (SELECT ? AS q)`).pluck();
    for (const id of VALID) assert.equal(isDraftQuarter(id), id.length > "2026-Q1".length, id);
    for (const id of [...VALID, ...INVALID]) assert.equal(sql.get(id), isDraftQuarter(id) ? 1 : 0, JSON.stringify(id));
    db.close();
  });
});

describe("baseQuarterId", () => {
  it("drops the suffix; a plain id, or anything that isn't a quarter id, is unchanged", () => {
    for (const id of VALID) assert.equal(baseQuarterId(id), id.slice(0, 7), id);
    for (const id of ["", "2026", "2026Q1", "2026-Q5-New"]) assert.equal(baseQuarterId(id), id);
  });
});

describe("quarterStartMonth", () => {
  it("gives the first month, with or without a suffix", () => {
    for (const suffix of ["", "-New", "-טיוטה", "-2030-Q3"]) {
      assert.deepEqual(
        [1, 2, 3, 4].map((q) => quarterStartMonth(`2026-Q${q}${suffix}`)),
        [0, 3, 6, 9].map((month) => ({ year: 2026, month })),
        suffix
      );
    }
  });
  it("is null for anything that isn't a quarter id", () => {
    for (const id of INVALID) assert.equal(quarterStartMonth(id), null, JSON.stringify(id));
  });
});
