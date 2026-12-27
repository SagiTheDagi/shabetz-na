import * as XLSX from "xlsx";
import type { ParsedShiftDate } from "@/lib/file-parser";
import { HEBREW_DAYS, isWeekend, toIsoDate, toDisplayDate } from "@/lib/date-utils";

function serialToDate(serial: number): Date {
  const info = XLSX.SSF.parse_date_code(serial);
  return new Date(info.y, info.m - 1, info.d);
}

export function parseWeekendRange(s: string): Date | null {
  const yearMatch = s.match(/(\d{4})$/);
  if (!yearMatch) return null;
  const year = parseInt(yearMatch[1]);
  const dotStart = s.match(/^(\d{1,2})\.(\d{1,2})-/);
  if (dotStart) {
    const d = new Date(year, parseInt(dotStart[2]) - 1, parseInt(dotStart[1]));
    return isNaN(d.getTime()) ? null : d;
  }
  const dashStart = s.match(/^(\d{1,2})-/);
  const monthMatch = s.match(/\/(\d{1,2})[-\/]/);
  if (dashStart && monthMatch) {
    const d = new Date(year, parseInt(monthMatch[1]) - 1, parseInt(dashStart[1]));
    return isNaN(d.getTime()) ? null : d;
  }
  return null;
}

export function parseCsvDate(s: string): Date | null {
  const dmyMatch = s.match(/^(\d{1,2})\s*[/.\-]\s*(\d{1,2})\s*[/.\-]\s*(\d{2,4})$/);
  if (dmyMatch) {
    let year = parseInt(dmyMatch[3]);
    if (year < 100) year += 2000;
    const d = new Date(year, parseInt(dmyMatch[2]) - 1, parseInt(dmyMatch[1]));
    return isNaN(d.getTime()) ? null : d;
  }
  const isoMatch = s.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (isoMatch) {
    const d = new Date(parseInt(isoMatch[1]), parseInt(isoMatch[2]) - 1, parseInt(isoMatch[3]));
    return isNaN(d.getTime()) ? null : d;
  }
  return null;
}

function normalizeDayLabel(label: string): string {
  return label
    .replace(/["'״׳`]/g, "")
    .replace(/^יום(\s+|$)/, "")
    .replace(/\s+/g, " ")
    .trim();
}

const WEEKEND_DAY_INDEXES = new Set([5, 6]); // שישי, שבת

export type DayInfo = { label: string; isWeekend: boolean };

/**
 * Classifies the "יום" column from a shift-dates sheet.
 * - ראשון…חמישי → not a weekend (Thursday is a regular day when labelled so).
 * - שישי / שבת → weekend.
 * - Anything else (סופ"ש, a holiday name such as פסח א') → weekend/holiday.
 * Returns null — so the caller falls back to the date — when the cell is empty,
 * not a string (e.g. an Excel date serial formatted as "dddd"), a bare "יום",
 * or a weekday name that contradicts the row's date.
 */
export function classifyDayLabel(raw: unknown, date?: Date): DayInfo | null {
  if (typeof raw !== "string") return null;
  const label = raw.trim();
  const normalized = normalizeDayLabel(label);
  if (!normalized) return null;
  const dayIndex = HEBREW_DAYS.indexOf(normalized);
  if (dayIndex === -1) return { label, isWeekend: true };
  if (date && date.getDay() !== dayIndex) return null;
  return { label, isWeekend: WEEKEND_DAY_INDEXES.has(dayIndex) };
}

/** Index of the day-label column in a header row ("יום", "יום בשבוע", …), or -1. */
export function findDayColumn(header: string[]): number {
  return header.findIndex((h, i) => i > 0 && h.startsWith("יום"));
}

export function makeParsedDate(
  date: Date,
  shiftTypeId: string,
  dayInfo?: DayInfo | null,
  department?: string
): ParsedShiftDate {
  const isoDate = toIsoDate(date);
  const parsed: ParsedShiftDate = {
    date: isoDate,
    shift_type_id: shiftTypeId,
    is_weekend: dayInfo ? dayInfo.isWeekend : isWeekend(date),
    display_date: toDisplayDate(isoDate),
    day_name: dayInfo ? dayInfo.label : HEBREW_DAYS[date.getDay()],
  };
  if (department) parsed.department = department;
  return parsed;
}

type HasDepartment = { department?: string; departmentUndecided?: true };

export type RawDate = { date: Date; isWeekend: boolean; dayLabel?: string } & HasDepartment;
export type SheetGroup = { sheetName: string; dates: RawDate[] };

/** Index of the department column ("מחלקה") in a header row, or -1. */
export function findDepartmentColumn(header: string[]): number {
  return header.findIndex((h, i) => i > 0 && h.startsWith("מחלקה"));
}

/** Distinct department values, in order of first appearance. */
export function listDepartments(dates: Iterable<HasDepartment>): string[] {
  const seen = new Set<string>();
  for (const d of dates) if (d.department) seen.add(d.department);
  return [...seen];
}

/**
 * Keeps only the rows of one department. A shared file lists every unit's shifts;
 * the "מחלקה" column marks which rows belong to which unit. Empty/null department = no filter.
 */
export function filterByDepartment<T extends HasDepartment>(dates: T[], department: string | null): T[] {
  return department ? dates.filter((d) => d.department === department) : dates;
}

/**
 * Department to preselect: none in the file → "" (all rows); exactly one and no undecided
 * rows → that one; otherwise null, so the admin must choose and no "?" row is skipped unnoticed.
 */
export function defaultDepartment(dates: HasDepartment[]): string | null {
  const depts = listDepartments(dates);
  if (depts.length === 0) return "";
  return depts.length === 1 && !dates.some((d) => d.departmentUndecided) ? depts[0] : null;
}

function cellText(v: unknown): string {
  return v == null ? "" : String(v).trim();
}

/** Reads a department cell; a placeholder such as "?" or "-" means "not decided", not a department. */
function readDepartment(v: unknown): HasDepartment {
  const text = cellText(v);
  if (!text) return {};
  return /[\p{L}\p{N}]/u.test(text) ? { department: text } : { departmentUndecided: true };
}

export function parseSheetDates(rows: unknown[][]): RawDate[] {
  const header = (rows[0] ?? []).map((c) => (c == null ? "" : String(c).trim()));
  const hasHeader = header[0] === "תאריך";
  const dataStart = hasHeader ? 1 : 0;
  const dayCol = hasHeader ? findDayColumn(header) : -1;
  const deptCol = hasHeader ? findDepartmentColumn(header) : -1;
  const result: RawDate[] = [];

  for (let i = dataStart; i < rows.length; i++) {
    const row = rows[i] as unknown[];
    const rawDate = row[0];
    if (rawDate == null || rawDate === "") continue;

    let date: Date | null = null;

    if (typeof rawDate === "number") {
      date = serialToDate(rawDate);
    } else if (typeof rawDate === "string") {
      if (/^\d{1,2}[-.]/.test(rawDate)) {
        date = parseWeekendRange(rawDate);
      } else {
        date = parseCsvDate(rawDate);
        if (!date) continue;
      }
    }

    if (!date || isNaN(date.getTime())) continue;
    const dayInfo = dayCol >= 0 ? classifyDayLabel(row[dayCol], date) : null;
    const entry: RawDate = dayInfo
      ? { date, isWeekend: dayInfo.isWeekend, dayLabel: dayInfo.label }
      : { date, isWeekend: isWeekend(date) };
    result.push(deptCol >= 0 ? { ...entry, ...readDepartment(row[deptCol]) } : entry);
  }

  return result;
}

export function parseXlsxSheets(buffer: ArrayBuffer): SheetGroup[] {
  const wb = XLSX.read(buffer, { type: "array" });
  const groups: SheetGroup[] = [];

  for (const sheetName of wb.SheetNames) {
    const ws = wb.Sheets[sheetName];
    if (!ws || !ws["!ref"]) continue;
    const rows = XLSX.utils.sheet_to_json<unknown[]>(ws, { header: 1, raw: true }) as unknown[][];
    const dates = parseSheetDates(rows);
    if (dates.length > 0) {
      groups.push({ sheetName, dates });
    }
  }

  return groups;
}

export function parseCsvFile(content: string, defaultShiftTypeId: string): ParsedShiftDate[] {
  const lines = content
    .replace(/^﻿/, "")
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l.length > 0 && !l.startsWith("#"));
  const split = (line: string) => line.split(/[,\t]/).map((p) => p.trim());

  const hasHeader = lines.length > 0 && parseCsvDate(split(lines[0])[0]) === null;
  const header = hasHeader ? split(lines[0]) : [];
  const dayCol = hasHeader ? findDayColumn(header) : -1;
  const deptCol = hasHeader ? findDepartmentColumn(header) : -1;
  // Shift type is the first column after the date that isn't the day-label or department column.
  let typeCol = 1;
  while (typeCol === dayCol || typeCol === deptCol) typeCol++;
  const dates: ParsedShiftDate[] = [];

  for (let i = hasHeader ? 1 : 0; i < lines.length; i++) {
    const parts = split(lines[i]);
    const date = parseCsvDate(parts[0]);
    if (!date) continue;
    const dayInfo = dayCol >= 0 ? classifyDayLabel(parts[dayCol], date) : null;
    const parsed = makeParsedDate(date, parts[typeCol] || defaultShiftTypeId, dayInfo);
    dates.push(deptCol >= 0 ? { ...parsed, ...readDepartment(parts[deptCol]) } : parsed);
  }

  return dates.sort((a, b) => a.date.localeCompare(b.date));
}
