/** Worker order on the assign screens. Run: npm test */
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { compareSuggestions, worstSeverity, SUGGESTION_SORTS, type SortableSuggestion, type SuggestionSortKey } from "../suggestion-sort";

const w = (id: string, o: Partial<SortableSuggestion> = {}): SortableSuggestion => ({
  worker_id: id, name: id, is_exempt: 0, pair_partner_of: null, warnings: [],
  eligibility_priority: 1, availability_status: null, days_since_last_shift: 10, ...o,
});
const warn = (severity: "red" | "amber" | "orange" | "green") => [{ type: "exempt" as const, severity, message: "" }];
const order = (list: SortableSuggestion[], key: SuggestionSortKey = "default", counts?: Map<string, number>) =>
  [...list].sort(compareSuggestions(key, counts)).map((x) => x.worker_id);
const pref = { availability_status: "prefer_work" as const };

describe("compareSuggestions", () => {
  it("default: color, then priority, then prefers to work, then days", () => {
    const list = [
      w("red", { ...pref, warnings: warn("red") }), w("amber", { ...pref, warnings: warn("amber") }),
      w("pri2", { ...pref, eligibility_priority: 2 }), w("waited", { days_since_last_shift: 300 }), w("prefers", pref),
      w("partner", { pair_partner_of: "x", warnings: warn("red") }),
    ];
    assert.deepEqual(order(list), ["partner", "prefers", "waited", "pri2", "amber", "red"]);
  });
  it("preference: everyone who prefers comes first, except with a red warning", () => {
    const list = [
      w("plain"), w("red", { ...pref, warnings: warn("red") }), w("amber", { ...pref, warnings: warn("amber") }),
      w("noPri", { ...pref, eligibility_priority: null }), w("partner", { pair_partner_of: "x" }),
    ];
    assert.deepEqual(order(list, "preference"), ["partner", "noPri", "amber", "plain", "red"]);
  });
  it("name and count order workers within the same color, priority and preference", () => {
    const list = [w("ב"), w("א"), w("ת", pref)];
    assert.deepEqual(order(list, "name"), ["ת", "א", "ב"]);
    assert.deepEqual(order(list, "count", new Map([["א", 5], ["ב", 1]])), ["ת", "ב", "א"]);
  });
  it("name and count never lift a worker over color or priority; equal ones fall back to days", () => {
    const list = [w("א", { warnings: warn("orange") }), w("ב", { eligibility_priority: 2 }), w("ג"), w("ד", { days_since_last_shift: 99 })];
    assert.deepEqual(order(list, "name"), ["ג", "ד", "ב", "א"]);
    assert.deepEqual(order(list, "count", new Map([["א", 0], ["ב", 0], ["ג", 3], ["ד", 3]])), ["ד", "ג", "ב", "א"]);
  });
  it("count: a missing count is 0, but unknown (last) for a worker flagged exempt; works before the chart loads", () => {
    const list = [w("exempt", { is_exempt: 1 }), w("two"), w("none")];
    assert.deepEqual(order(list, "count", new Map([["two", 2]])), ["none", "two", "exempt"]);
    assert.deepEqual(order(list, "count"), ["two", "none", "exempt"]);
  });
  it("days and priority give the automatic order", () => {
    const list = [w("a"), w("b", { days_since_last_shift: 50 }), w("c", { eligibility_priority: 2 }), w("d", pref), w("e", { warnings: warn("amber") })];
    for (const key of ["days", "priority"] as const) assert.deepEqual(order(list, key), order(list), key);
  });
  it("colors go green, orange, amber, red; no priority goes after any priority", () => {
    const list = [
      w("red", { warnings: warn("red") }), w("amber", { warnings: warn("amber") }), w("orange", { warnings: warn("orange") }),
      w("noPri", { eligibility_priority: null }), w("pri2", { eligibility_priority: 2 }), w("green", { warnings: warn("green") }),
    ];
    assert.deepEqual(order(list), ["green", "pri2", "noPri", "orange", "amber", "red"]);
  });
  it("preference: ties among those who prefer, and among the rest, use the automatic order", () => {
    const list = [
      w("rest-amber", { warnings: warn("amber") }), w("rest"), w("not", { availability_status: "prefer_not_work", warnings: warn("orange") }),
      w("p-amber", { ...pref, warnings: warn("amber") }), w("p2", { ...pref, eligibility_priority: 2 }), w("p", pref), w("p-waited", { ...pref, days_since_last_shift: 80 }),
      w("red", { warnings: warn("red") }), w("p-red", { ...pref, warnings: warn("red") }),
    ];
    assert.deepEqual(order(list, "preference"), ["p-waited", "p", "p2", "p-amber", "rest", "not", "rest-amber", "p-red", "red"]);
  });
  it("never worked counts as the longest wait, in every sort; it doesn't beat color, priority or preference", () => {
    const list = [
      w("future", { name: "x", days_since_last_shift: -5 }), w("today", { name: "x", days_since_last_shift: 0 }), w("waited", { name: "x", days_since_last_shift: 300 }),
      w("never-amber", { name: "x", days_since_last_shift: null, warnings: warn("amber") }), w("never-pri2", { name: "x", days_since_last_shift: null, eligibility_priority: 2 }),
      w("never", { name: "x", days_since_last_shift: null }), w("never2", { name: "x", days_since_last_shift: null }), w("prefers", { ...pref, name: "x" }),
    ];
    for (const { value } of SUGGESTION_SORTS) {
      assert.deepEqual(order(list, value), ["prefers", "never", "never2", "waited", "today", "future", "never-pri2", "never-amber"], value);
    }
  });
  it("full ties keep the server's order", () => {
    const list = [w("z"), w("a"), w("m")];
    for (const { value } of SUGGESTION_SORTS.filter((s) => s.value !== "name")) assert.deepEqual(order(list, value), ["z", "a", "m"], value);
  });
});

describe("worstSeverity", () => {
  it("is green with no warnings, else the worst one whatever the order", () => {
    assert.equal(worstSeverity([]), "green");
    assert.equal(worstSeverity([...warn("orange"), ...warn("red"), ...warn("amber")]), "red");
    assert.equal(worstSeverity([...warn("amber"), ...warn("orange")]), "amber");
  });
});
