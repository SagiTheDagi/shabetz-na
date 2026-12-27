import { test, describe } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { parseWorkersXlsx, parseCsvWorkers, excelDateToIso, normalizePhone, autoMapRanks } from "../worker-file-parser";
import * as XLSX from "xlsx";
import { parseXlsxSheets, parseCsvFile, parseCsvDate, parseWeekendRange, parseSheetDates, classifyDayLabel, listDepartments, filterByDepartment, defaultDepartment } from "../shift-date-file-parser";
import { parseFormBuffer, autoMatchWorker, type WorkerOption } from "../form-response-parser";

const fx = (name: string) => join(import.meta.dirname, "fixtures", name);
const buf = (name: string): ArrayBuffer => {
  const b = readFileSync(fx(name));
  return b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) as ArrayBuffer;
};
const text = (name: string) => readFileSync(fx(name), "utf-8");

describe("excelDateToIso / normalizePhone", () => {
  test("serial -> ISO, invalid -> null", () => {
    assert.equal(excelDateToIso(46387), "2026-12-31");
    assert.equal(excelDateToIso(25569), "1970-01-01");
    for (const v of [null, undefined, "", "abc", 0, -5]) assert.equal(excelDateToIso(v), null);
  });
  test("phone: restores leading 0, strips separators, keeps +", () => {
    assert.equal(normalizePhone(501234567), "0501234567");
    assert.equal(normalizePhone("052-765-4321"), "0527654321");
    assert.equal(normalizePhone(" 050 123 4567 "), "0501234567");
    assert.equal(normalizePhone("+972501112222"), "+972501112222");
    assert.equal(normalizePhone("   "), null);
    assert.equal(normalizePhone(null), null);
  });
  test("phone: 9-digit non-5 numbers are left alone", () => {
    assert.equal(normalizePhone(212345678), "212345678");
  });
});

describe("parseWorkersXlsx (mock file)", () => {
  const { workers, errors } = parseWorkersXlsx(buf("workers.xlsx"));
  test("skips header, rows without id; reports missing mandatory fields", () => {
    assert.deepEqual(workers.map((w) => w.worker_id), ["1001", "1002", "1003", "A-77"]);
    assert.equal(errors.length, 1);
    assert.match(errors[0], /חסרים שדות חובה/);
  });
  test("name is 'first last'; phone/release normalised", () => {
    const w = workers[0];
    assert.equal(w.name, "דני כהן");
    assert.equal(w.file_rank, "סמל");
    assert.equal(w.phone, "0501234567");
    assert.equal(w.release_date, "2026-12-31");
    assert.equal(w.notes, "יום לימודים ג'");
    assert.equal(w.exemption_reason, null);
    assert.equal(workers[1].phone, "0527654321");
  });
  test("'לא כשיר' -> exempt, notes become exemption reason", () => {
    const w = workers[2];
    assert.equal(w.is_exempt, 1);
    assert.equal(w.exemption_reason, "פציעה בברך");
    assert.equal(w.notes, null);
  });
  test("release 0 -> null; missing eligibility -> not exempt", () => {
    assert.equal(workers[3].release_date, null);
    assert.equal(workers[3].is_exempt, 0);
  });
  test("headerless file keeps first row", () => {
    const r = parseWorkersXlsx(buf("workers-noheader.xlsx"));
    assert.equal(r.workers.length, 1);
    assert.equal(r.workers[0].worker_id, "2001");
  });
  test("empty sheet -> no workers, no crash", () => {
    const r = parseWorkersXlsx(buf("workers-empty.xlsx"));
    assert.deepEqual(r.workers, []);
  });
});

describe("parseWorkersXlsx (header-mapped layout)", () => {
  const aoaBuf = (aoa: unknown[][]): ArrayBuffer => {
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(aoa), "Sheet1");
    const out = XLSX.write(wb, { type: "array", bookType: "xlsx" }) as ArrayBuffer;
    return out;
  };
  // Personnel-export layout: different column order, no כשירות/הערות
  const header = ["מספר אישי", "דרגה מחושבת", "שם משפחה", "פרופיל", "מספר טלפון נייד", 'הת"ש - ימי לינה',
    "שם פרטי", "סוג שירות", 'תאריך תום שירות (תת"ש )', "מסגרת"];
  const { workers, errors } = parseWorkersXlsx(aoaBuf([
    header,
    [8492731, "סרן", "בן זיקרי", 72, "052-4894403", null, "דביר", "קבע", 46387, "ענף"],
    [8583762, 'רב"ט', "חנצינסקי", 97, null, 3, "דניאל", "חובה", 46387, "ענף"],
  ]));
  test("columns resolved by header name", () => {
    assert.deepEqual(errors, []);
    assert.equal(workers[0].name, "דביר בן זיקרי");
    assert.equal(workers[0].file_rank, "סרן");
    assert.equal(workers[0].phone, "0524894403");
    assert.equal(workers[0].release_date, "2026-12-31");
    assert.equal(workers[1].phone, null);
  });
  test("no כשירות column -> is_exempt null; allocation always null (keep DB value)", () => {
    for (const w of workers) {
      assert.equal(w.is_exempt, null);
      assert.equal(w.exemption_reason, null);
      assert.equal(w.receives_shift_allocation, null);
    }
  });
  test("legacy fixture with כשירות column still yields 0/1", () => {
    const r = parseWorkersXlsx(buf("workers.xlsx"));
    assert.deepEqual(r.workers.map((w) => w.is_exempt), [0, 0, 1, 0]);
  });
});

describe("autoMapRanks", () => {
  const ranks = [{ rank_id: "NOL2", name: "רסל" }, { rank_id: "OL3", name: "סרן" }, { rank_id: "AO", name: "קמא" }];
  test("matches by name ignoring quotes; by rank_id; unmatched -> empty", () => {
    assert.deepEqual(autoMapRanks(['רס"ל', "סרן", "קמ״א", "OL3", "טוראי"], ranks), {
      'רס"ל': "NOL2", "סרן": "OL3", "קמ״א": "AO", OL3: "OL3", "טוראי": "",
    });
  });
});

describe("parseCsvWorkers (mock file)", () => {
  const ranks = new Set(["סמל", "רב סמל"]);
  const { workers, errors } = parseCsvWorkers(text("workers.csv"), ranks);
  test("BOM/CRLF/comment/tab handled", () => {
    assert.deepEqual(workers.map((w) => w.worker_id), ["1001", "1002", "1003", "1005"]);
    assert.equal(workers[2].name, "יוסי");
  });
  test("exempt + reason + receives_shift_allocation=0", () => {
    assert.equal(workers[1].is_exempt, 1);
    assert.equal(workers[1].exemption_reason, "פטור רפואי");
    assert.equal(workers[1].receives_shift_allocation, 0);
    assert.equal(workers[0].receives_shift_allocation, 1);
  });
  test("errors: missing name; unknown rank flagged but worker kept", () => {
    assert.equal(errors.length, 2);
    assert.match(errors[0], /חסרים/);
    assert.match(errors[1], /לא-קיים/);
  });
  test("empty rank set disables rank validation", () => {
    assert.equal(parseCsvWorkers("1,a,zzz", new Set()).errors.length, 0);
  });
  test("empty input", () => {
    assert.deepEqual(parseCsvWorkers("", ranks), { workers: [], errors: [] });
  });
  test("exemption reason ignored when not exempt", () => {
    assert.equal(parseCsvWorkers("1,a,r,0,reason", new Set()).workers[0].exemption_reason, null);
  });
});

describe("shift-date parsers", () => {
  test("parseCsvDate formats and rejects", () => {
    const iso = (d: Date | null) => d && `${d.getFullYear()}-${d.getMonth() + 1}-${d.getDate()}`;
    assert.equal(iso(parseCsvDate("05/01/2026")), "2026-1-5");
    assert.equal(iso(parseCsvDate("5 . 1 . 26")), "2026-1-5");
    assert.equal(parseCsvDate("garbage"), null);
    assert.equal(parseCsvDate(""), null);
  });
  test("parseCsvDate ISO is timezone-stable (local calendar day preserved)", () => {
    const d = parseCsvDate("2026-01-05")!;
    assert.equal(d.getDate(), 5);
    assert.equal(d.getMonth(), 0);
  });
  test("parseWeekendRange: dot and slash forms, bad input", () => {
    assert.equal(parseWeekendRange("9-10/1/2026")?.getDate(), 9);
    assert.equal(parseWeekendRange("15.1-16.1.2026")?.getMonth(), 0);
    assert.equal(parseWeekendRange("9-10"), null);
  });
  test("parseCsvFile: header skipped, sorted, default type, BOM", () => {
    const d = parseCsvFile(text("shift-dates.csv"), "DEF");
    assert.deepEqual(d.map((x) => x.date), ["2026-01-05", "2026-01-07", "2026-01-08"]);
    assert.deepEqual(d.map((x) => x.shift_type_id), ["DEF", "ערב", "בוקר"]);
    assert.equal(d[2].is_weekend, true); // Thursday
    assert.equal(d[0].day_name, "שני");
  });
  test("parseCsvFile: first line a date -> not treated as header", () => {
    assert.equal(parseCsvFile("2026-01-05\n2026-01-06", "A").length, 2);
  });
  test("parseCsvFile empty", () => assert.deepEqual(parseCsvFile("", "A"), []));
  test("parseSheetDates: empty rows & junk skipped", () => {
    assert.deepEqual(parseSheetDates([["תאריך"], [null], [""], ["junk"]]), []);
  });
  test("classifyDayLabel: weekdays (incl. Thursday) not weekend, anything else is", () => {
    assert.equal(classifyDayLabel("חמישי")?.isWeekend, false);
    assert.equal(classifyDayLabel(" ראשון ")?.isWeekend, false);
    assert.equal(classifyDayLabel("יום שני")?.isWeekend, false);
    assert.equal(classifyDayLabel("סופ״ש")?.isWeekend, true);
    assert.equal(classifyDayLabel('סופ"ש')?.isWeekend, true);
    assert.equal(classifyDayLabel("פסח א'")?.isWeekend, true);
    assert.equal(classifyDayLabel(""), null);
    assert.equal(classifyDayLabel(null), null);
  });
  test("parseSheetDates: day column overrides date-based weekend", () => {
    const r = parseSheetDates([
      ["תאריך", "יום"],
      ["07/01/2027", "חמישי"],      // Thursday -> not weekend
      ["14-16/01/2027", "סופ״ש"],   // weekend
      ["20/04/2027", "פסח א'"],     // Tuesday holiday -> weekend
      ["21/01/2027", ""],           // empty label -> fall back to date (Thursday)
    ]);
    assert.deepEqual(r.map((x) => x.isWeekend), [false, true, true, true]);
    assert.deepEqual(r.map((x) => x.dayLabel), ["חמישי", "סופ״ש", "פסח א'", undefined]);
  });
  test("classifyDayLabel: שישי/שבת labels are weekend", () => {
    assert.equal(classifyDayLabel("שישי")?.isWeekend, true);
    assert.equal(classifyDayLabel("יום שבת")?.isWeekend, true);
    const r = parseSheetDates([
      ["תאריך", "יום"],
      ["08/01/2027", "שישי"], // Friday
      ["09/01/2027", "שבת"],  // Saturday
    ]);
    assert.deepEqual(r.map((x) => x.isWeekend), [true, true]);
  });
  test("classifyDayLabel: non-string cells (e.g. date serial shown as dddd) fall back to the date", () => {
    assert.equal(classifyDayLabel(46026), null);
    const r = parseSheetDates([
      ["תאריך", "יום"],
      ["11/01/2027", 46398], // Monday, numeric day cell
      ["07/01/2027", 46394], // Thursday, numeric day cell
    ]);
    assert.deepEqual(r.map((x) => x.isWeekend), [false, true]);
    assert.deepEqual(r.map((x) => x.dayLabel), [undefined, undefined]);
  });
  test("classifyDayLabel: weekday name contradicting the date falls back to the date", () => {
    const sat = new Date(2027, 0, 9);
    assert.equal(classifyDayLabel("חמישי", sat), null);
    assert.deepEqual(classifyDayLabel("שבת", sat), { label: "שבת", isWeekend: true });
    const r = parseSheetDates([
      ["תאריך", "יום"],
      ["09/01/2027", "חמישי"], // actually Saturday
      ["11/01/2027", "שבת"],   // actually Monday
    ]);
    assert.deepEqual(r.map((x) => x.isWeekend), [true, false]);
    assert.deepEqual(r.map((x) => x.dayLabel), [undefined, undefined]);
  });
  test("classifyDayLabel: bare 'יום' placeholder falls back to the date", () => {
    assert.equal(classifyDayLabel("יום"), null);
    assert.equal(classifyDayLabel(" יום' "), null);
    const r = parseSheetDates([["תאריך", "יום"], ["11/01/2027", "יום"]]); // Monday
    assert.deepEqual(r.map((x) => x.isWeekend), [false]);
  });
  test("classifyDayLabel: unrecognised labels (incl. abbreviations) stay holiday/weekend", () => {
    assert.equal(classifyDayLabel("ב'")?.isWeekend, true);
  });
  test("parseSheetDates: day column header matched loosely", () => {
    const r = parseSheetDates([
      ["תאריך", "יום בשבוע"],
      ["07/01/2027", "חמישי"],
    ]);
    assert.deepEqual(r.map((x) => [x.isWeekend, x.dayLabel]), [[false, "חמישי"]]);
  });
  test("parseSheetDates: department column read; filter keeps only that department", () => {
    const r = parseSheetDates([
      ["תאריך", "יום", "מחלקה", "שם"],
      ["03/01/2027", "ראשון", "מעוף"],
      ["06/01/2027", "רביעי"],
      ["11/01/2027", "שני", " מעוף "],
      ["12/01/2027", "שלישי", "אחר"],
    ]);
    assert.deepEqual(r.map((x) => x.department), ["מעוף", undefined, "מעוף", "אחר"]);
    assert.deepEqual(listDepartments(r), ["מעוף", "אחר"]);
    assert.equal(filterByDepartment(r, "מעוף").length, 2);
    assert.equal(filterByDepartment(r, "").length, 4);
  });
  test("parseCsvFile: department column is read, not used as shift type", () => {
    const d = parseCsvFile("תאריך,יום,מחלקה,סוג\n07/01/2027,חמישי,מעוף,בוקר\n10/01/2027,ראשון,,ערב", "DEF");
    assert.deepEqual(d.map((x) => [x.shift_type_id, x.department]), [["בוקר", "מעוף"], ["ערב", undefined]]);
    assert.deepEqual(filterByDepartment(d, "מעוף").map((x) => x.date), ["2027-01-07"]);
    assert.equal(filterByDepartment(d, null).length, 2);
    const noType = parseCsvFile("תאריך,יום,מחלקה\n07/01/2027,חמישי,מעוף", "DEF");
    assert.deepEqual(noType.map((x) => x.shift_type_id), ["DEF"]);
  });
  test("parseCsvFile: day column is used for labels, not as shift type", () => {
    const d = parseCsvFile(
      "תאריך,יום,סוג\n07/01/2027,חמישי,בוקר\n08/01/2027,שישי\n20/04/2027,פסח א',ערב\n21/01/2027,,בוקר",
      "DEF"
    );
    // sorted by date: 07/01 (Thu), 08/01 (Fri), 21/01 (Thu, empty label → date), 20/04 (holiday)
    assert.deepEqual(d.map((x) => x.shift_type_id), ["בוקר", "DEF", "בוקר", "ערב"]);
    assert.deepEqual(d.map((x) => x.is_weekend), [false, true, true, true]);
    assert.deepEqual(d.map((x) => x.day_name), ["חמישי", "שישי", "חמישי", "פסח א'"]);
  });
  test("parseCsvFile: day column without shift-type column uses the default", () => {
    const d = parseCsvFile("תאריך,יום\n07/01/2027,חמישי", "DEF");
    assert.equal(d[0].shift_type_id, "DEF");
    assert.equal(d[0].is_weekend, false);
  });
  test("parseXlsxSheets (mock file): per-sheet groups, empty/junk sheets dropped", () => {
    const g = parseXlsxSheets(buf("shift-dates.xlsx"));
    assert.deepEqual(g.map((x) => x.sheetName), ["בוקר", "ערב"]);
    assert.equal(g[0].dates.length, 5); // 2 serial + 05/01 string + 2 ranges
    assert.equal(g[1].dates.length, 2);
    const days = g[0].dates.map((d) => d.date.getDate());
    assert.deepEqual(days, [4, 8, 5, 9, 15]);
    assert.equal(g[0].dates[1].isWeekend, true);
  });
});

describe("form responses", () => {
  test("xlsx: skips header + nameless rows, trims, keeps multiline", () => {
    const rows = parseFormBuffer(buf("form-responses.xlsx"), false);
    assert.deepEqual(rows.map((r) => r.name), ["דני כהן", "לוי רונית", "יוסי ישראלי"]);
    assert.equal(rows[2].constraints, "שורה1\nשורה2");
    assert.equal(rows[0].included, true);
    assert.deepEqual(rows.map((r) => r.id), [0, 1, 2]);
  });
  test("csv: BOM stripped, quoted field", () => {
    const rows = parseFormBuffer(buf("form-responses.csv"), true);
    assert.equal(rows.length, 2);
    assert.equal(rows[0].name, "דני כהן");
    assert.equal(rows[0].constraints, "לא יכול 5.1");
  });
  test("empty workbook -> []", () => {
    assert.deepEqual(parseFormBuffer(buf("workers-empty.xlsx"), false), []);
  });
});

describe("placeholder department", () => {
  test("xlsx: ? is not a department, so only the real one is listed", () => {
    const r = parseSheetDates([
      ["תאריך", "יום", "מחלקה"],
      [46390, "ראשון", "מעוף"],
      ["21-23/01/2027", 'סופ"ש', "?"],
      [46393, "רביעי", " - "],
    ]);
    assert.equal(r.length, 3);
    assert.deepEqual(listDepartments(r), ["מעוף"]);
    assert.equal(filterByDepartment(r, "מעוף").length, 1);
  });
  test("csv: ? is not a department", () => {
    const d = parseCsvFile("תאריך,יום,מחלקה\n07/01/2027,חמישי,מעוף\n10/01/2027,ראשון,?", "DEF");
    assert.deepEqual(listDepartments(d), ["מעוף"]);
    assert.deepEqual(d.map((x) => x.department), ["מעוף", undefined]);
  });
  // One row per department value, through both parsers.
  const bothParsers = (values: unknown[]): { department?: string; departmentUndecided?: true }[][] => {
    const rows = [["תאריך", "יום", "מחלקה"], ...values.map((v, i) => [`${i + 3}/01/2027`, "", v])];
    const csv = rows.map((r) => r.join(",")).join("\n");
    return [parseSheetDates(rows), parseCsvFile(csv, "DEF")];
  };
  test("any punctuation-only value is a placeholder; its row is kept", () => {
    for (const r of bothParsers(["?", "???", "-", "–", "...", "_", "/"])) {
      assert.equal(r.length, 7);
      assert.deepEqual(listDepartments(r), []);
      assert.equal(filterByDepartment(r, "").length, 7);
    }
  });
  test("several real departments stay a choice; placeholder rows only show under all rows", () => {
    for (const r of bothParsers(["מעוף", "אחר", "?"])) {
      assert.deepEqual(listDepartments(r), ["מעוף", "אחר"]);
      assert.equal(filterByDepartment(r, "אחר").length, 1);
      assert.equal(filterByDepartment(r, null).length, 3);
    }
  });
  test("defaultDepartment: preselects a single department only when no row is undecided", () => {
    const cases: [unknown[], string | null][] = [
      [["מעוף", "מעוף"], "מעוף"],
      [["מעוף", "", null], "מעוף"], // blank is not "undecided"
      [["מעוף", "?"], null],
      [["-", "מעוף"], null],
      [["מעוף", "אחר"], null],
      [["מעוף", "אחר", "?"], null],
      [["?", "?"], ""],
      [["?", ""], ""],
      [["", null], ""],
    ];
    for (const [values, expected] of cases) {
      for (const r of bothParsers(values)) assert.equal(defaultDepartment(r), expected, JSON.stringify(values));
    }
    assert.equal(defaultDepartment([]), "");
    assert.equal(defaultDepartment(parseSheetDates([["תאריך"], ["03/01/2027"]])), ""); // no department column
  });
  test("names with punctuation, digits or Latin letters are kept as written", () => {
    for (const r of bothParsers([5, 0, "א'", "B-2", "מעוף?"])) {
      assert.deepEqual(listDepartments(r), ["5", "0", "א'", "B-2", "מעוף?"]);
    }
  });
});

describe("autoMatchWorker", () => {
  const W = (id: string, name: string): WorkerOption => ({ worker_id: id, name, notes: null, standing_constraints: null });
  const ws = [W("1", "דני כהן"), W("2", "רונית לוי"), W("3", "")];
  test("exact (case/space-insensitive)", () => assert.equal(autoMatchWorker("  דני כהן ", ws), "1"));
  test("reversed name", () => assert.equal(autoMatchWorker("לוי רונית", ws), "2"));
  test("substring", () => assert.equal(autoMatchWorker("רונית", ws), "2"));
  test("no match / empty", () => {
    assert.equal(autoMatchWorker("משה", [W("1", "דני כהן")]), "");
    assert.equal(autoMatchWorker("", ws), "");
  });
  test("worker with empty name never matches by substring", () => {
    assert.equal(autoMatchWorker("מישהו אחר", [W("3", "")]), "");
  });
});
