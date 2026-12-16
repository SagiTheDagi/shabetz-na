import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { suggestShiftTypeForSheet } from "../sheet-shift-type-match";
import type { ShiftType } from "../types";

const types = [
  { shift_type_id: "GATE", name: "תורן שער", display_order: 1 },
  { shift_type_id: "YADIN_OFF", name: "קצין ידין", display_order: 2 },
  { shift_type_id: "LOTEM_NCO", name: "נגד תורן לוטם", display_order: 3 },
  { shift_type_id: "LOTEM_OFF", name: "קצין תורן לוטם", display_order: 4 },
  { shift_type_id: "OFFICER", name: "משמרת קצין", display_order: 5 },
] as ShiftType[];

describe("suggestShiftTypeForSheet", () => {
  it("matches exact names", () => {
    assert.equal(suggestShiftTypeForSheet("תורן שער", types), "GATE");
    assert.equal(suggestShiftTypeForSheet("קצין תורן לוטם", types), "LOTEM_OFF");
    assert.equal(suggestShiftTypeForSheet("נגד תורן לוטם", types), "LOTEM_NCO");
  });

  it("ignores whitespace, quotes and case; matches ids", () => {
    assert.equal(suggestShiftTypeForSheet("  תורן   שער ", types), "GATE");
    assert.equal(suggestShiftTypeForSheet("נג\"ד תורן לוטם", types), "LOTEM_NCO");
    assert.equal(suggestShiftTypeForSheet("officer", types), "OFFICER");
  });

  it("falls back to containment", () => {
    assert.equal(suggestShiftTypeForSheet("קצין ידין 2026", types), "YADIN_OFF");
  });

  it("returns empty when nothing matches", () => {
    assert.equal(suggestShiftTypeForSheet("מפקד ידין", types), "");
  });
});
