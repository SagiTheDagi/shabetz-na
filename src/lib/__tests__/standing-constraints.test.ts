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
  it("a marker applies to the whole comma-separated weekday list", () => {
    const work = "מעדיף לעבוד בימי ראשון, שני";
    assert.deepEqual(newStandingLines("בלי ימי שני", work), ["בלי ימי שני"]);
    assert.deepEqual(newStandingLines("מעדיף לעבוד בימי ראשון ושני", work), []);
    assert.deepEqual(newStandingLines("לא זמין בימי שני", "לא יכול בימי ראשון, שני"), []);
  });
  it("a part with its own wording keeps its own sense", () => {
    assert.deepEqual(newStandingLines("בלי שבתות", "מעדיף לעבוד בימי חמישי, בלי שבתות"), []);
    assert.deepEqual(newStandingLines("בלי ימי שני", "מעדיף לעבוד בימי ראשון, ימי שני לימודים"), []);
    assert.deepEqual(newStandingLines("בלי ימי שני", "מעדיף לעבוד בימי ראשון\nשני"), []);
  });
  it("identical mixed text is not new again", () => {
    const mixed = "מעדיף לעבוד בימי שני, בלי שבתות";
    assert.deepEqual(newStandingLines(mixed, `קודם\n${mixed}`), []);
  });
  it("text found only as the negated 'לא ...' does not count as existing", () => {
    assert.deepEqual(newStandingLines("זמין בערב", "לא זמין בערב"), ["זמין בערב"]);
    assert.deepEqual(newStandingLines("זמין בערב", "לא זמין בערב\nזמין בערב"), []);
  });
  it("negated wording is a restriction", () => {
    assert.deepEqual(newStandingLines("מעדיף לעבוד בימי שני", "לא מעדיף לעבוד בימי שני"), ["מעדיף לעבוד בימי שני"]);
    assert.deepEqual(newStandingLines("לא רוצה לעבוד בימי שני", "ימי שני לימודים"), []);
    assert.deepEqual(newStandingLines("לא פנוי בימי שני", "ימי שני לימודים"), []);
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
