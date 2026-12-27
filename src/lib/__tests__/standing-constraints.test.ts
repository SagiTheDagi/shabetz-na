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
  it("a weekday already restricted counts as existing, whatever the wording", () => {
    assert.deepEqual(newStandingLines("בלי ימי שני", "ימי שני לימודים"), []);
    assert.deepEqual(newStandingLines("לא יכול בימי שני", "ימי שני לימודים"), []);
    assert.deepEqual(newStandingLines("בלי שבתות", "ימי שני לימודים, בלי שבתות"), []);
  });
  it("needs every requested weekday covered", () => {
    assert.deepEqual(newStandingLines("בלי ימי שני ורביעי", "ימי שני לימודים"), ["בלי ימי שני ורביעי"]);
    assert.deepEqual(newStandingLines("בלי ימי שני ורביעי", "ימי שני לימודים\nימי רביעי עבודה"), []);
  });
  it("opposite sense is new: wanting to work a day the worker avoids", () => {
    assert.deepEqual(newStandingLines("מעדיף לעבוד בימי שני", "ימי שני לימודים"), ["מעדיף לעבוד בימי שני"]);
    assert.deepEqual(newStandingLines("בלי ימי חמישי", "מעדיף לעבוד בימי חמישי"), ["בלי ימי חמישי"]);
  });
  it("a different weekday is new", () => {
    assert.deepEqual(newStandingLines("בלי ימי שלישי", "ימי שני לימודים"), ["בלי ימי שלישי"]);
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
