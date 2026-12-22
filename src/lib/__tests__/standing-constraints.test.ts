/** Flagging recurring requests that aren't in the standing constraints yet. Run: npm test */
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { newStandingLines, appendStanding } from "../standing-constraints";

describe("newStandingLines", () => {
  it("nothing requested -> nothing new", () => {
    assert.deepEqual(newStandingLines(null, "x"), []);
    assert.deepEqual(newStandingLines("", "x"), []);
  });
  it("everything is new when there are no standing constraints", () => {
    assert.deepEqual(newStandingLines("בלי שבתות\nימי שני לימודים", null), ["בלי שבתות", "ימי שני לימודים"]);
  });
  it("skips lines already present, ignoring whitespace differences", () => {
    assert.deepEqual(newStandingLines("בלי  שבתות\nימי שני לימודים", "ימי ראשון\nבלי שבתות"), ["ימי שני לימודים"]);
    assert.deepEqual(newStandingLines(" בלי שבתות ", "בלי שבתות"), []);
  });
  it("drops blank and repeated lines", () => {
    assert.deepEqual(newStandingLines("א\n\nא\n  \nב", null), ["א", "ב"]);
  });
});

describe("appendStanding", () => {
  it("appends one per line, tolerating empty existing text", () => {
    assert.equal(appendStanding(null, ["א"]), "א");
    assert.equal(appendStanding("  ", ["א", "ב"]), "א\nב");
    assert.equal(appendStanding("קיים\n", ["חדש"]), "קיים\nחדש");
  });
});
