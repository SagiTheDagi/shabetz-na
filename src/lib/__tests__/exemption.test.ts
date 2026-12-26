/** Pure exemption-expiry helpers (src/lib/exemption.ts). Run: npm test */
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import Database from "better-sqlite3";
import {
  exemptionState,
  isExemptOn,
  exemptionRecentlyExpired,
  exemptionExpiringSoon,
  resolveExpiryPreset,
  todayIso,
  exemptionLabel,
  activeExemptionLabel,
  exemptActiveSql,
} from "../exemption";

const w = (is_exempt: number, exemption_expires_at: string | null = null) => ({ is_exempt, exemption_expires_at });

describe("exemptionState / isExemptOn", () => {
  it("not exempt -> none, regardless of a stray date", () => {
    assert.equal(exemptionState(w(0), "2027-01-01"), "none");
    assert.equal(exemptionState(w(0, "2099-01-01"), "2027-01-01"), "none");
  });
  it("no expiry -> active forever", () => {
    assert.equal(exemptionState(w(1), "2099-12-31"), "active");
  });
  it("expiry is inclusive", () => {
    assert.equal(isExemptOn(w(1, "2027-02-15"), "2027-02-14"), true);
    assert.equal(isExemptOn(w(1, "2027-02-15"), "2027-02-15"), true);
    assert.equal(isExemptOn(w(1, "2027-02-15"), "2027-02-16"), false);
    assert.equal(exemptionState(w(1, "2027-02-15"), "2027-02-16"), "expired");
  });
});

describe("exemptionRecentlyExpired", () => {
  it("only when expiry is before the shift and inside the shift's quarter", () => {
    assert.equal(exemptionRecentlyExpired(w(1, "2027-02-15"), "2027-03-01", "2027-01-01"), true);
    assert.equal(exemptionRecentlyExpired(w(1, "2026-12-31"), "2027-03-01", "2027-01-01"), false, "previous quarter");
    assert.equal(exemptionRecentlyExpired(w(1, "2027-03-01"), "2027-03-01", "2027-01-01"), false, "still active on the day");
    assert.equal(exemptionRecentlyExpired(w(1), "2027-03-01", "2027-01-01"), false, "no expiry");
    assert.equal(exemptionRecentlyExpired(w(0, "2027-02-15"), "2027-03-01", "2027-01-01"), false, "not exempt");
  });
});

describe("exemptionExpiringSoon", () => {
  it("active and within N days (inclusive), across month/year boundary", () => {
    assert.equal(exemptionExpiringSoon(w(1, "2027-01-25"), "2026-12-26", 30), true);
    assert.equal(exemptionExpiringSoon(w(1, "2027-01-25"), "2026-12-26", 30), true);
    assert.equal(exemptionExpiringSoon(w(1, "2027-01-26"), "2026-12-26", 30), false);
    assert.equal(exemptionExpiringSoon(w(1, "2026-12-26"), "2026-12-26", 30), true, "today");
    assert.equal(exemptionExpiringSoon(w(1, "2026-12-25"), "2026-12-26", 30), false, "already expired");
    assert.equal(exemptionExpiringSoon(w(1), "2026-12-26", 30), false, "no expiry");
  });
});

describe("resolveExpiryPreset", () => {
  it("calendar quarter ends", () => {
    assert.equal(resolveExpiryPreset("quarter_end", "2026-12-26"), "2026-12-31");
    assert.equal(resolveExpiryPreset("next_quarter_end", "2026-12-26"), "2027-03-31");
    assert.equal(resolveExpiryPreset("quarter_end", "2027-02-10"), "2027-03-31");
    assert.equal(resolveExpiryPreset("next_quarter_end", "2027-05-01"), "2027-09-30");
    assert.equal(resolveExpiryPreset("year_end", "2027-05-01"), "2027-12-31");
    assert.equal(resolveExpiryPreset("none", "2027-05-01"), null);
  });
});

describe("todayIso", () => {
  it("uses Israel date, not UTC (22:30 UTC on Dec 31 is already Jan 1 in Israel)", () => {
    assert.equal(todayIso(new Date(Date.UTC(2026, 11, 31, 22, 30))), "2027-01-01");
    assert.equal(todayIso(new Date(Date.UTC(2026, 11, 31, 12, 0))), "2026-12-31");
  });
});

describe("exemptionLabel", () => {
  it("formats active/expired/none", () => {
    assert.equal(exemptionLabel(w(1, "2027-02-15"), "2027-01-01"), "פטור עד 15/02/2027");
    assert.equal(exemptionLabel(w(1, "2027-02-15"), "2027-03-01"), "פטור פג ב-15/02/2027");
    assert.equal(exemptionLabel(w(1), "2027-03-01"), "פטור");
    assert.equal(exemptionLabel(w(0), "2027-03-01"), "");
  });
});

describe("activeExemptionLabel", () => {
  it("with and without an expiry", () => {
    assert.equal(activeExemptionLabel({ exemption_expires_at: "2027-02-15" }), "פטור עד 15/02/2027");
    assert.equal(activeExemptionLabel({ exemption_expires_at: null }), "פטור");
  });
});

describe("exemptActiveSql", () => {
  it("agrees with isExemptOn for every flag/expiry combination", () => {
    const db = new Database(":memory:");
    db.exec("CREATE TABLE W (is_exempt INTEGER, exemption_expires_at TEXT)");
    const day = "2027-02-15";
    for (const flag of [0, 1])
      for (const exp of [null, "2027-02-14", day, "2027-02-16"]) {
        db.exec("DELETE FROM W");
        db.prepare("INSERT INTO W VALUES (?, ?)").run(flag, exp);
        const sql = db.prepare(`SELECT ${exemptActiveSql("w")} FROM W w`).pluck().get(day);
        assert.equal(sql === 1, isExemptOn(w(flag, exp), day), `${flag} ${exp}`);
        // used negated in WHERE: must be 0, never NULL
        assert.notEqual(sql, null);
      }
    db.close();
  });
});
