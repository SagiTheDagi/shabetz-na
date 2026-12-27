"use client";

import { useState, useEffect, useCallback } from "react";
import { QUARTER_ID_MAX } from "@/lib/quarter-id";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { toast } from "sonner";
import { handleImportInput, isExcelFile } from "@/lib/file-import";
import type { Quarter, ShiftType } from "@/lib/types";
import type { ParsedShiftDate } from "@/lib/file-parser";
import {
  parseXlsxSheets,
  parseCsvFile,
  makeParsedDate,
  listDepartments,
  filterByDepartment,
  defaultDepartment,
  type SheetGroup,
} from "@/lib/shift-date-file-parser";
import { suggestShiftTypeForSheet } from "@/lib/sheet-shift-type-match";

function chooseDepartmentMessage(depts: string[]): string {
  return depts.length === 1
    ? "בקובץ יש שורות שהמחלקה שלהן לא הוחלטה — בחר מחלקה"
    : `בקובץ ${depts.length} מחלקות — בחר מחלקה`;
}

export function ShiftDateImport() {
  const [quarters, setQuarters] = useState<Quarter[]>([]);
  const [shiftTypes, setShiftTypes] = useState<ShiftType[]>([]);
  const [selectedQuarter, setSelectedQuarter] = useState<string>("");
  const [showNewQuarter, setShowNewQuarter] = useState(false);
  const [newQuarterId, setNewQuarterId] = useState("");
  const [newStartDate, setNewStartDate] = useState("");
  const [newEndDate, setNewEndDate] = useState("");
  const [sheetGroups, setSheetGroups] = useState<SheetGroup[]>([]);
  const [sheetMappings, setSheetMappings] = useState<Record<string, string>>({});
  const [departments, setDepartments] = useState<string[]>([]);
  // null = the admin must choose and hasn't yet (see defaultDepartment); "" = all rows.
  const [department, setDepartment] = useState<string | null>("");
  const [parsedDates, setParsedDates] = useState<ParsedShiftDate[]>([]);
  const [uploading, setUploading] = useState(false);

  const loadData = useCallback(async () => {
    const [qRes, stRes] = await Promise.all([fetch("/api/quarters"), fetch("/api/shift-types")]);
    setQuarters(await qRes.json());
    setShiftTypes(await stRes.json());
  }, []);

  useEffect(() => {
    async function run() {
      await loadData();
    }
    run();
  }, [loadData]);

  function handleFileChange(e: React.ChangeEvent<HTMLInputElement>) {
    return handleImportInput(e, async (file) => {
      setSheetGroups([]);
      setSheetMappings({});
      setDepartments([]);
      setDepartment("");
      setParsedDates([]);

      const defaultType = shiftTypes[0]?.shift_type_id ?? "";

      if (isExcelFile(file)) {
        const groups = parseXlsxSheets(await file.arrayBuffer());
        if (groups.length === 0) {
          toast.error("לא נמצאו תאריכים בקובץ");
          return;
        }
        const suggested: Record<string, string> = {};
        for (const g of groups) suggested[g.sheetName] = suggestShiftTypeForSheet(g.sheetName, shiftTypes);
        const unmatched = groups.filter((g) => !suggested[g.sheetName]).length;
        const allDates = groups.flatMap((g) => g.dates);
        const depts = listDepartments(allDates);
        const defaultDept = defaultDepartment(allDates);
        setSheetGroups(groups);
        setSheetMappings(suggested);
        setDepartments(depts);
        setDepartment(defaultDept);
        const total = groups.reduce((s, g) => s + filterByDepartment(g.dates, defaultDept).length, 0);
        toast.success(
          defaultDept
            ? `נמצאו ${groups.length} גיליונות עם ${total} תאריכים למחלקה ${defaultDept}`
            : defaultDept === null
              ? `נמצאו ${groups.length} גיליונות`
              : `נמצאו ${groups.length} גיליונות עם ${total} תאריכים`
        );
        if (defaultDept === null) toast.info(chooseDepartmentMessage(depts));
        if (unmatched > 0) toast.info(`${unmatched} גיליונות לא שויכו אוטומטית — בחר סוג משמרת ידנית`);
      } else {
        const content = await file.text();
        const dates = parseCsvFile(content, defaultType);
        if (dates.length === 0) {
          toast.error("לא נמצאו תאריכים תקינים בקובץ");
          return;
        }
        const depts = listDepartments(dates);
        const defaultDept = defaultDepartment(dates);
        setDepartments(depts);
        setDepartment(defaultDept);
        setParsedDates(dates);
        toast.success(
          defaultDept
            ? `נמצאו ${filterByDepartment(dates, defaultDept).length} תאריכים למחלקה ${defaultDept}`
            : `נמצאו ${dates.length} תאריכים`
        );
        if (defaultDept === null) toast.info(chooseDepartmentMessage(depts));
      }
    });
  }

  function confirmSheetMappings() {
    if (department === null) return;
    const all: ParsedShiftDate[] = [];
    for (const g of sheetGroups) {
      const rows = filterByDepartment(g.dates, department);
      if (rows.length === 0) continue;
      const shiftTypeId = sheetMappings[g.sheetName] ?? shiftTypes[0]?.shift_type_id ?? "";
      for (const raw of rows) {
        all.push(
          makeParsedDate(
            raw.date,
            shiftTypeId,
            raw.dayLabel ? { label: raw.dayLabel, isWeekend: raw.isWeekend } : null,
            raw.department
          )
        );
      }
    }
    all.sort((a, b) => a.date.localeCompare(b.date));
    // The mapped rows only hold the chosen department, so only it stays selectable.
    setDepartments(listDepartments(all));
    setParsedDates(all);
    setSheetGroups([]);
    toast.success(`${all.length} תאריכים מוכנים להעלאה`);
  }

  async function handleCreateQuarter() {
    if (!newQuarterId || !newStartDate || !newEndDate) return;
    const res = await fetch("/api/quarters", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ quarter_id: newQuarterId, start_date: newStartDate, end_date: newEndDate }),
    });
    if (res.ok) {
      toast.success("רבעון נוצר");
      setSelectedQuarter((await res.json()).quarter_id); // the server trims the id
      setShowNewQuarter(false);
      loadData();
    } else {
      toast.error((await res.json()).error);
    }
  }

  async function handleUpload() {
    if (!selectedQuarter || department === null || visibleDates.length === 0) return;
    setUploading(true);

    const quarter = quarters.find((q) => q.quarter_id === selectedQuarter);
    const filtered = quarter
      ? visibleDates.filter((d) => d.date >= quarter.start_date && d.date <= quarter.end_date)
      : visibleDates;

    if (filtered.length < visibleDates.length) {
      toast.info(`סוננו ${visibleDates.length - filtered.length} תאריכים מחוץ לטווח הרבעון`);
    }

    const res = await fetch("/api/shifts", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        quarter_id: selectedQuarter,
        dates: filtered.map((d) => ({ date: d.date, shift_type_id: d.shift_type_id, is_weekend: d.is_weekend })),
      }),
    });

    if (res.ok) {
      toast.success(`${filtered.length} תאריכים הועלו בהצלחה`);
      setParsedDates([]);
    } else {
      toast.error((await res.json()).error);
    }
    setUploading(false);
  }

  const shiftTypeMap = new Map(shiftTypes.map((st) => [st.shift_type_id, st.name]));
  // XLSX rows are already filtered when the sheet mapping is confirmed; CSV rows are filtered here.
  const visibleDates = filterByDepartment(parsedDates, department);
  const weekendCount = visibleDates.filter((d) => d.is_weekend).length;
  const sheetsWithRows = sheetGroups.filter((g) => filterByDepartment(g.dates, department).length > 0);
  const allMapped =
    department !== null && sheetsWithRows.length > 0 && sheetsWithRows.every((g) => sheetMappings[g.sheetName]);
  const showDepartmentPicker = departments.length > 0 && (sheetGroups.length > 0 || parsedDates.length > 0);

  return (
    <div className="space-y-6">
      <Card>
        <CardHeader><CardTitle>בחירת רבעון</CardTitle></CardHeader>
        <CardContent className="space-y-4">
          <div className="flex gap-3 items-end">
            <div className="flex-1">
              <Label>רבעון</Label>
              <Select value={selectedQuarter} onValueChange={(v) => v && setSelectedQuarter(v)}>
                <SelectTrigger><SelectValue placeholder="בחר רבעון" /></SelectTrigger>
                <SelectContent>
                  {quarters.map((q) => (
                    <SelectItem key={q.quarter_id} value={q.quarter_id}>{q.quarter_id}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <Button variant="outline" onClick={() => setShowNewQuarter(!showNewQuarter)}>+ רבעון חדש</Button>
          </div>

          {showNewQuarter && (
            <>
              <div className="flex gap-2 items-end border-t pt-4">
                <div className="space-y-1">
                  <Label>מזהה (<bdi dir="ltr">2026-Q3</bdi> או <bdi dir="ltr">2026-Q3-New</bdi>)</Label>
                  <Input dir="ltr" value={newQuarterId} onChange={(e) => setNewQuarterId(e.target.value)} placeholder="2026-Q3" maxLength={QUARTER_ID_MAX} className="w-48" />
                </div>
                <div className="space-y-1">
                  <Label>תחילה</Label>
                  <Input type="date" value={newStartDate} onChange={(e) => setNewStartDate(e.target.value)} />
                </div>
                <div className="space-y-1">
                  <Label>סיום</Label>
                  <Input type="date" value={newEndDate} onChange={(e) => setNewEndDate(e.target.value)} />
                </div>
                <Button onClick={handleCreateQuarter}>צור</Button>
              </div>
              <p className="text-xs text-muted-foreground">
                רבעון עם סיומת הוא טיוטה: המשמרות בו לא נספרות בהיסטוריה, במגבלת סופי השבוע ובטבלת הצדק.
              </p>
            </>
          )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader><CardTitle>העלאת קובץ תאריכים</CardTitle></CardHeader>
        <CardContent className="space-y-4">
          <div className="border-2 border-dashed border-border rounded-lg p-6 text-center">
            <input
              type="file"
              accept=".csv,.txt,.tsv,.xlsx,.xls"
              onChange={handleFileChange}
              className="block mx-auto text-sm"
            />
            <p className="text-xs text-muted-foreground mt-2">XLSX / CSV — כל גיליון = סוג משמרת</p>
          </div>

          {showDepartmentPicker && (
            <div className="flex items-center gap-3">
              <Label className="shrink-0">מחלקה</Label>
              <Select
                value={department === null ? null : department || "__all__"}
                onValueChange={(v) => v && setDepartment(v === "__all__" ? "" : (v as string))}
              >
                <SelectTrigger className="w-48">
                  <SelectValue>
                    {(v: string | null) => (v == null ? "בחר מחלקה" : v === "__all__" ? "כל השורות" : v)}
                  </SelectValue>
                </SelectTrigger>
                <SelectContent>
                  {departments.map((d) => (
                    <SelectItem key={d} value={d}>{d}</SelectItem>
                  ))}
                  <SelectItem value="__all__">כל השורות</SelectItem>
                </SelectContent>
              </Select>
              <span className="text-xs text-muted-foreground">רק שורות שבעמודת &quot;מחלקה&quot; שלהן מופיעה המחלקה הנבחרת</span>
            </div>
          )}
          {sheetGroups.length > 0 && (
            <div className="space-y-3">
              <p className="text-sm font-medium">שייך כל גיליון לסוג משמרת:</p>
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>גיליון</TableHead>
                    <TableHead>תאריכים</TableHead>
                    <TableHead>סוג משמרת</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {sheetGroups.map((g) => (
                    <TableRow key={g.sheetName}>
                      <TableCell className="font-medium">{g.sheetName}</TableCell>
                      <TableCell>
                        {department === null ? "—" : filterByDepartment(g.dates, department).length}
                      </TableCell>
                      <TableCell>
                        <Select
                          value={sheetMappings[g.sheetName] ?? ""}
                          onValueChange={(v) => setSheetMappings((prev) => ({ ...prev, [g.sheetName]: v as string }))}
                        >
                          <SelectTrigger className="w-48">
                            <SelectValue placeholder="בחר סוג משמרת">
                              {(v: string | null) => (v ? shiftTypeMap.get(v) ?? v : "בחר סוג משמרת")}
                            </SelectValue>
                          </SelectTrigger>
                          <SelectContent>
                            {shiftTypes.map((st) => (
                              <SelectItem key={st.shift_type_id} value={st.shift_type_id}>
                                {st.name}
                              </SelectItem>
                            ))}
                          </SelectContent>
                        </Select>
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
              <Button onClick={confirmSheetMappings} disabled={!allMapped} className="w-full">
                אישור מיפוי וטעינת תאריכים
              </Button>
            </div>
          )}

          {parsedDates.length > 0 && (
            <>
              <div className="flex items-center gap-4 text-sm text-muted-foreground">
                <span>{visibleDates.length} תאריכים</span>
                <span>{weekendCount} סופ&quot;ש / חגים</span>
                {selectedQuarter && (() => {
                  const q = quarters.find((q) => q.quarter_id === selectedQuarter);
                  if (!q) return null;
                  const inRange = visibleDates.filter((d) => d.date >= q.start_date && d.date <= q.end_date).length;
                  return inRange < visibleDates.length
                    ? <span className="text-amber-500">{inRange} בטווח הרבעון הנבחר</span>
                    : null;
                })()}
              </div>

              <div className="max-h-80 overflow-auto">
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>#</TableHead>
                      <TableHead>תאריך</TableHead>
                      <TableHead>יום</TableHead>
                      <TableHead>סוג משמרת</TableHead>
                      <TableHead>סופ&quot;ש</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {visibleDates.map((d, i) => (
                      <TableRow key={i}>
                        <TableCell>{i + 1}</TableCell>
                        <TableCell>{d.display_date}</TableCell>
                        <TableCell>{d.day_name}</TableCell>
                        <TableCell>{shiftTypeMap.get(d.shift_type_id) || d.shift_type_id}</TableCell>
                        <TableCell>{d.is_weekend ? "✓" : ""}</TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </div>

              <Button onClick={handleUpload} disabled={!selectedQuarter || department === null || visibleDates.length === 0 || uploading} className="w-full">
                {uploading ? "מעלה..." : "אישור והעלאה"}
              </Button>
            </>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
