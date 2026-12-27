"use client";

import { useState, useEffect, useRef, useMemo } from "react";
import { Button } from "@/components/ui/button";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Badge } from "@/components/ui/badge";
import { toast } from "sonner";
import { handleImportInput } from "@/lib/file-import";
import { parseFormBuffer, autoMatchWorker, type WorkerOption } from "@/lib/form-response-parser";
import {
  AlertTriangle,
  Check,
  ChevronDown,
  ChevronUp,
  Calendar,
  FileText,
  Sparkles,
  Clock,
  X,
  RefreshCw,
  Info,
  Pencil,
  RotateCcw,
  Plus,
  Combine
} from "lucide-react";
import {
  parseConstraints,
  computeCoverage,
  type ParsedConstraints,
  type ConstraintChip,
  type ConstraintPolarity,
  type QuarterBounds
} from "@/lib/constraint-parser";
import { toShortDate, hebrewDayName, enumerateDates } from "@/lib/date-utils";
import type { Quarter } from "@/lib/types";
import { newStandingLines, appendStanding } from "@/lib/standing-constraints";
import { QUARTER_NOTE_SEPARATOR } from "@/lib/quarter-notes";

interface ChipOverride {
  start: string;
  end: string;
}

/** A date range the admin added by hand because the parser missed it. */
interface ManualRange {
  start: string;
  end: string;
  status: ConstraintPolarity;
  note: string;
}

/** Every date from start to end, clipped to the quarter. */
function rangeDates(start: string, end: string, quarterBounds: QuarterBounds | null): string[] {
  if (!quarterBounds || !start || !end) return [];
  const s = start < quarterBounds.start_date ? quarterBounds.start_date : start;
  const e = end > quarterBounds.end_date ? quarterBounds.end_date : end;
  if (e < s) return [];
  return enumerateDates(s, e);
}

/** Dates for a chip, honouring a manual range override if the admin set one. */
function effectiveDates(
  chip: ConstraintChip,
  override: ChipOverride | undefined,
  quarterBounds: QuarterBounds | null
): string[] {
  if (!override) return chip.dates;
  return rangeDates(override.start, override.end, quarterBounds);
}

/** A group of dates the admin created, with one status for all its dates. */
interface ExtraGroup {
  id: string; // "x<n>"
  polarity: ConstraintPolarity;
}

/** Id for a new admin-made group: one past the highest "x<n>" in use. */
function nextGroupId(groups: ExtraGroup[]): string {
  return `x${Math.max(0, ...groups.map((g) => Number(g.id.slice(1)))) + 1}`;
}

/** "01/02 - 05/02 (5 ימים)" for several dates, "01/02 (ראשון)" for one, "" for none. */
function formatDateSpan(dates: string[]): string {
  if (dates.length === 0) return "";
  if (dates.length === 1) return `${toShortDate(dates[0])} (${hebrewDayName(dates[0])})`;
  return `${toShortDate(dates[0])} - ${toShortDate(dates.at(-1)!)} (${dates.length} ימים)`;
}

/** Status names and chip colours, one place for the whole import screen. */
const POLARITY: Record<ConstraintPolarity, { short: string; colour: string; style: string }> = {
  unavailable: { short: "לא יכול", colour: "אדום", style: "bg-red-500/10 border-red-500/20 text-red-300" },
  prefer_not_work: { short: "מעדיף לא", colour: "כתום", style: "bg-amber-500/10 border-amber-500/20 text-amber-300" },
  prefer_work: { short: "מעדיף", colour: "ירוק", style: "bg-green-500/10 border-green-500/20 text-green-300" },
};
const POLARITY_ORDER = Object.keys(POLARITY) as ConstraintPolarity[];
const polarityLabel = (p: ConstraintPolarity) => `${POLARITY[p].short} (${POLARITY[p].colour})`;

/** The group a chip is in: a parsed block ("b<idx>") or one the admin made. */
function chipGroupId(row: FormRow, bIdx: number, cIdx: number): string {
  const gid = row.chipGroup[`${bIdx}:${cIdx}`];
  // A moved-to group that was since removed falls back to the parsed block.
  if (gid && row.extraGroups.some((g) => g.id === gid)) return gid;
  return `b${bIdx}`;
}

/** Status of a group: the block's (possibly overridden) one, or the admin's group's. */
function groupPolarity(row: FormRow, parsed: ParsedConstraints, gid: string): ConstraintPolarity {
  if (gid.startsWith("b")) {
    const bIdx = Number(gid.slice(1));
    return row.blockPolarities[bIdx] ?? parsed.blocks[bIdx]?.polarity ?? "unavailable";
  }
  return row.extraGroups.find((g) => g.id === gid)?.polarity ?? "unavailable";
}

/** Status dropdown that shows the Hebrew label, not the raw value. */
function PolaritySelect({
  value,
  onChange,
  className = "h-6 w-28",
}: {
  value: ConstraintPolarity;
  onChange: (v: ConstraintPolarity) => void;
  className?: string;
}) {
  return (
    <Select value={value} onValueChange={(v) => v && onChange(v as ConstraintPolarity)}>
      <SelectTrigger className={`${className} text-[11px] px-2 bg-white/[0.03] border-white/10`}>
        <SelectValue>{(v: ConstraintPolarity | null) => (v ? polarityLabel(v) : "")}</SelectValue>
      </SelectTrigger>
      <SelectContent>
        {POLARITY_ORDER.map((p) => (
          <SelectItem key={p} value={p}>{polarityLabel(p)}</SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}

interface GroupOption {
  id: string;
  label: string;
  polarity: ConstraintPolarity;
}

/** Per-date menu: move this date to another group, or to a new one. */
function GroupPicker({
  value,
  groups,
  onChange,
}: {
  value: string;
  groups: GroupOption[];
  onChange: (target: string) => void;
}) {
  const current = groups.find((g) => g.id === value);
  return (
    <Select value={value} onValueChange={(v) => v && v !== value && onChange(v as string)}>
      <SelectTrigger
        className="h-5 w-auto mr-auto gap-1 px-1.5 text-[10px] bg-white/[0.03] border-white/10"
        title="העבר לקבוצה אחרת"
      >
        <SelectValue>{() => (current ? `קבוצה: ${POLARITY[current.polarity].short}` : "")}</SelectValue>
      </SelectTrigger>
      <SelectContent>
        {groups.map((g) => (
          <SelectItem key={g.id} value={g.id} className="text-[11px]">
            {g.label} · {polarityLabel(g.polarity)}
          </SelectItem>
        ))}
        {POLARITY_ORDER.map((p) => (
          <SelectItem key={`new:${p}`} value={`new:${p}`} className="text-[11px]">
            + קבוצה חדשה: {polarityLabel(p)}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}

/** Small form for adding a date (or range) the parser didn't catch. */
function ManualDateAdder({
  quarterBounds,
  onAdd,
}: {
  quarterBounds: QuarterBounds | null;
  onAdd: (range: ManualRange) => void;
}) {
  const [start, setStart] = useState("");
  const [end, setEnd] = useState("");
  const [status, setStatus] = useState<ConstraintPolarity>("unavailable");
  const [note, setNote] = useState("");

  // The admin may pick the dates in either order.
  const effectiveEnd = end || start;
  const [s, e] = effectiveEnd < start ? [effectiveEnd, start] : [start, effectiveEnd];
  const count = rangeDates(s, e, quarterBounds).length;
  const outOfQuarter = !!start && count === 0;

  function add() {
    if (!start || count === 0) return;
    onAdd({ start: s, end: e, status, note: note.trim() });
    setStart("");
    setEnd("");
    setNote("");
  }

  const inputCls = "h-7 text-[11px] bg-white/[0.03] border border-white/10 rounded px-1.5";

  return (
    <div className="flex items-center gap-1.5 flex-wrap text-[11px]">
      <input
        type="date"
        value={start}
        min={quarterBounds?.start_date}
        max={quarterBounds?.end_date}
        onChange={(e) => setStart(e.target.value)}
        className={`${inputCls} w-[120px]`}
        title="מתאריך"
      />
      <span className="nocturne-text-muted">עד</span>
      <input
        type="date"
        value={end}
        min={quarterBounds?.start_date}
        max={quarterBounds?.end_date}
        onChange={(e) => setEnd(e.target.value)}
        className={`${inputCls} w-[120px]`}
        title="עד תאריך (ריק = יום אחד)"
      />
      <PolaritySelect value={status} onChange={setStatus} className="h-7 w-28" />
      <input
        type="text"
        value={note}
        onChange={(e) => setNote(e.target.value)}
        onKeyDown={(e) => { if (e.key === "Enter") add(); }}
        placeholder="סיבה (לא חובה)"
        className={`${inputCls} w-36`}
      />
      <Button
        type="button"
        variant="ghost"
        size="sm"
        className="h-7 px-2 text-[11px]"
        disabled={!start || count === 0}
        onClick={add}
      >
        <Plus className="h-3 w-3 ml-1" />
        הוסף{count > 1 ? ` (${count} ימים)` : ""}
      </Button>
      {outOfQuarter && <span className="text-amber-400">מחוץ לרבעון</span>}
    </div>
  );
}


interface FormRow {
  id: number;
  timestamp: string;
  name: string;
  branch: string;
  constraints: string;
  workerId: string;
  included: boolean;
  // Custom user overrides per row
  blockPolarities: Record<number, ConstraintPolarity>;
  // Groups the admin created (e.g. "available"), and which group each chip
  // was moved to. A chip not in chipGroup stays in its parsed block ("b<idx>").
  extraGroups: ExtraGroup[];
  chipGroup: Record<string, string>; // key: "blockIdx:chipIdx" -> group id
  disabledChips: Record<string, boolean>; // key: "blockIdx:chipIdx"
  chipOverrides: Record<string, ChipOverride>; // key: "blockIdx:chipIdx"
  manualRanges: ManualRange[];
  // Other responses merged into this row ("name · date"), for display.
  mergedFrom: string[];
  includeRecurring: boolean;
  includeLeftover: boolean;
  expanded: boolean;
}

function WorkerCombobox({
  workers,
  value,
  onChange,
}: {
  workers: WorkerOption[];
  value: string;
  onChange: (v: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const [search, setSearch] = useState("");
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    function onClickOutside(e: MouseEvent) {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false);
    }
    document.addEventListener("mousedown", onClickOutside);
    return () => document.removeEventListener("mousedown", onClickOutside);
  }, [open]);

  const selected = workers.find((w) => w.worker_id === value);
  const filtered = workers.filter(
    (w) =>
      w.name.includes(search) ||
      w.worker_id.includes(search)
  );

  return (
    <div ref={ref} className="relative">
      <button
        type="button"
        onClick={() => { setOpen((o) => !o); setSearch(""); }}
        className="w-full h-8 px-2.5 text-xs text-right border border-white/10 rounded-md bg-white/[0.02] flex items-center justify-between gap-1 hover:bg-white/[0.05] transition-colors"
      >
        <span className={selected ? "font-medium" : "nocturne-text-muted"}>
          {selected ? `${selected.name} (${selected.worker_id})` : "בחר עובד..."}
        </span>
        <ChevronDown className="h-3 w-3 shrink-0 opacity-50" />
      </button>
      {open && (
        <div className="absolute z-50 mt-1 w-full min-w-[200px] rounded-md border border-white/10 nocturne-surface shadow-xl">
          <div className="p-1 border-b border-white/10">
            <input
              autoFocus
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="חיפוש לפי שם או מספר..."
              className="w-full text-xs px-2 py-1.5 rounded bg-white/[0.03] outline-none nocturne-text placeholder:nocturne-text-muted border border-transparent focus:border-white/10"
            />
          </div>
          <ul className="max-h-48 overflow-y-auto py-1">
            {filtered.length === 0 && (
              <li className="text-xs nocturne-text-muted px-3 py-2 text-center">לא נמצאו תוצאות</li>
            )}
            {filtered.map((w) => (
              <li
                key={w.worker_id}
                onMouseDown={(e) => { e.preventDefault(); onChange(w.worker_id); setOpen(false); }}
                className={`text-xs px-3 py-1.5 cursor-pointer hover:bg-white/10 flex justify-between gap-2 ${value === w.worker_id ? "bg-white/10 font-medium nocturne-accent-light" : ""}`}
              >
                <span>{w.name}</span>
                <span className="font-mono text-[11px] nocturne-text-muted">{w.worker_id}</span>
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}

export function FormResponseImport() {
  const [quarters, setQuarters] = useState<Quarter[]>([]);
  const [selectedQuarter, setSelectedQuarter] = useState<string>("");
  const [fetchedShiftDates, setShiftDates] = useState<string[]>([]);
  const [workers, setWorkers] = useState<WorkerOption[]>([]);
  const [rows, setRows] = useState<FormRow[]>([]);
  const [importing, setImporting] = useState(false);
  const [editingKey, setEditingKey] = useState<string | null>(null);

  // Fetch initial data
  useEffect(() => {
    async function init() {
      try {
        const [qRes, wRes] = await Promise.all([
          fetch("/api/quarters"),
          fetch("/api/workers?include_exempt=true")
        ]);

        if (!qRes.ok || !wRes.ok) {
          toast.error("שגיאה בטעינת נתונים ראשוניים");
          return;
        }

        const qData: Quarter[] = await qRes.json();
        const wData: WorkerOption[] = await wRes.json();

        setQuarters(qData);
        setWorkers(wData);

        if (qData.length > 0) {
          setSelectedQuarter(qData[0].quarter_id);
        }
      } catch (error) {
        toast.error("שגיאת רשת בטעינת נתונים");
        console.error("Init error:", error);
      }
    }
    init();
  }, []);

  // Fetch shift dates when selected quarter changes
  useEffect(() => {
    if (!selectedQuarter) return;
    fetch(`/api/shifts?quarter_id=${selectedQuarter}`)
      .then((r) => r.json())
      .then((data: { date: string }[]) => {
        setShiftDates(Array.from(new Set(data.map((s) => s.date))).sort());
      })
      .catch(() => setShiftDates([]));
  }, [selectedQuarter]);

  const shiftDates = selectedQuarter ? fetchedShiftDates : [];

  const activeQuarterObj = useMemo(
    () => quarters.find((q) => q.quarter_id === selectedQuarter),
    [quarters, selectedQuarter]
  );

  const quarterBounds: QuarterBounds | null = useMemo(() => {
    if (!activeQuarterObj) return null;
    return {
      start_date: activeQuarterObj.start_date,
      end_date: activeQuarterObj.end_date,
    };
  }, [activeQuarterObj]);


  function handleFile(e: React.ChangeEvent<HTMLInputElement>) {
    return handleImportInput(e, async (file) => {
      const buffer = await file.arrayBuffer();
      const isCsv = /\.csv$/i.test(file.name);
      const parsedRaw = parseFormBuffer(buffer, isCsv);

      if (parsedRaw.length === 0) {
        toast.error("לא נמצאו שורות בקובץ");
        return;
      }

      // Auto-match workers and set defaults
      const fullRows: FormRow[] = parsedRaw.map((r) => {
        const autoId = autoMatchWorker(r.name, workers);
        return {
          ...r,
          workerId: autoId,
          blockPolarities: {},
          extraGroups: [],
          chipGroup: {},
          disabledChips: {},
          chipOverrides: {},
          manualRanges: [],
          mergedFrom: [],
          // Standing constraints need the admin's approval: never on by default.
          includeRecurring: false,
          includeLeftover: true,
          expanded: false,
        };
      });

      setRows(fullRows);
      const matchedCount = fullRows.filter((r) => r.workerId).length;
      toast.success(`נמצאו ${fullRows.length} תגובות (${matchedCount} שויכו אוטומטית)`);
    });
  }

  function updateRow(id: number, patch: Partial<FormRow>) {
    setRows((prev) => prev.map((r) => (r.id === id ? { ...r, ...patch } : r)));
  }

  /**
   * Merge other responses into one row: their texts are joined (in file
   * order) and parsed again as one answer, and the other rows are removed.
   * Per-date edits are tied to positions in the parsed text, so they are
   * reset; dates added by hand are kept.
   */
  function mergeRows(targetId: number, sourceIds: number[]) {
    const ids = new Set([targetId, ...sourceIds]);
    const group = rows.filter((r) => ids.has(r.id)).sort((a, b) => a.id - b.id);
    const target = rows.find((r) => r.id === targetId);
    if (!target || group.length < 2) return;
    const sources = group.filter((r) => r.id !== targetId);
    const hadEdits = group.some(
      (r) =>
        Object.keys(r.blockPolarities).length > 0 ||
        Object.keys(r.chipGroup).length > 0 ||
        Object.keys(r.disabledChips).length > 0 ||
        Object.keys(r.chipOverrides).length > 0
    );
    if (hadEdits) toast.info("השינויים בתאריכים שפוענחו אופסו בעקבות האיחוד (תאריכים שהוספו ידנית נשמרו)");
    const merged: FormRow = {
      ...target,
      constraints: group.map((r) => r.constraints).filter(Boolean).join("\n"),
      workerId: target.workerId || sources.find((r) => r.workerId)?.workerId || "",
      included: true,
      blockPolarities: {},
      extraGroups: [],
      chipGroup: {},
      disabledChips: {},
      chipOverrides: {},
      manualRanges: group.flatMap((r) => r.manualRanges),
      mergedFrom: [
        ...target.mergedFrom,
        ...sources.flatMap((r) => [`${r.name} · ${r.timestamp.split(" ")[0]}`, ...r.mergedFrom]),
      ],
      includeRecurring: group.some((r) => r.includeRecurring),
      includeLeftover: group.some((r) => r.includeLeftover),
    };
    setRows((prev) =>
      prev.filter((r) => !sourceIds.includes(r.id)).map((r) => (r.id === targetId ? merged : r))
    );
  }

  function toggleAll(included: boolean) {
    setRows((prev) => prev.map((r) => ({ ...r, included })));
  }

  // Parsed results computed for each row
  const parsedRowsData = useMemo(() => {
    if (!quarterBounds) return new Map<number, ParsedConstraints>();
    const map = new Map<number, ParsedConstraints>();
    for (const r of rows) {
      if (!r.constraints) continue;
      // Deliberately not restricted to existing shift dates: a worker's
      // stated unavailability should be recorded for every requested date in
      // the quarter, even ones without a shift yet (one may be added later).
      const res = parseConstraints(r.constraints, quarterBounds);
      map.set(r.id, res);
    }
    return map;
  }, [rows, quarterBounds]);

  // Overall summary statistics
  const summary = useMemo(() => {
    let totalFlags = 0;
    let newStandingRequests = 0;
    // Distinct dates per worker, the way the import sends them: a date that is
    // both parsed and added by hand, in two overlapping chips, or in two
    // responses of the same worker counts once.
    const datesByWorker = new Map<string, Set<string>>();

    for (const r of rows) {
      if (!r.included || !r.workerId) continue;
      const dates = datesByWorker.get(r.workerId) ?? new Set<string>();
      datesByWorker.set(r.workerId, dates);
      for (const m of r.manualRanges) {
        for (const d of rangeDates(m.start, m.end, quarterBounds)) dates.add(d);
      }

      const parsed = parsedRowsData.get(r.id);
      if (!parsed) continue;
      const w = workers.find((x) => x.worker_id === r.workerId);
      if (newStandingLines(parsed.recurringText, w?.standing_constraints ?? null).length > 0) newStandingRequests++;

      parsed.blocks.forEach((block, bIdx) => {
        block.chips.forEach((chip, cIdx) => {
          const key = `${bIdx}:${cIdx}`;
          if (r.disabledChips[key]) return;
          const override = r.chipOverrides[key];
          for (const d of effectiveDates(chip, override, quarterBounds)) dates.add(d);
          if (!override) totalFlags += chip.flags.length;
        });
      });
    }

    let totalParsedDates = 0;
    let totalWorkersWithDates = 0;
    for (const dates of datesByWorker.values()) {
      if (dates.size === 0) continue;
      totalParsedDates += dates.size;
      totalWorkersWithDates++;
    }

    return {
      totalParsedDates,
      totalFlags,
      totalWorkersWithDates,
      newStandingRequests,
    };
  }, [rows, parsedRowsData, quarterBounds, workers]);

  async function handleImport() {
    if (!selectedQuarter) {
      toast.error("יש לבחור רבעון לפני ייבוא");
      return;
    }

    const toImport = rows.filter((r) => r.included && r.workerId);
    if (toImport.length === 0) {
      toast.error("אין שורות מסומנות עם עובד משויך");
      return;
    }

    setImporting(true);
    let totalEntriesCount = 0;

    // Fresh worker rows: standing constraints may have changed since the
    // screen loaded (e.g. an earlier import), and we append to them.
    let freshWorkers: WorkerOption[] = workers;
    try {
      const wRes = await fetch("/api/workers?include_exempt=true");
      if (!wRes.ok) throw new Error(String(wRes.status));
      freshWorkers = await wRes.json();
    } catch {
      toast.error("טעינת נתוני העובדים נכשלה");
      setImporting(false);
      return;
    }
    // A worker may have sent the form more than once. Everything from all
    // their responses is combined into one update, in file order: dates from
    // a later response win over an earlier one for the same date, and the
    // quarter texts are joined.
    type Entry = { date: string; status: ConstraintPolarity; note: string | null };
    const entriesByWorker = new Map<string, Entry[]>();
    const quarterTextsByWorker = new Map<string, string[]>();
    const standingLinesByWorker = new Map<string, string[]>();
    const pushTo = <T,>(map: Map<string, T[]>, key: string, ...items: T[]) => {
      const list = map.get(key) ?? [];
      list.push(...items);
      map.set(key, list);
    };

    for (const row of toImport) {
      const parsed = parsedRowsData.get(row.id);
      const workerObj = freshWorkers.find((w) => w.worker_id === row.workerId);
      const entriesForWorker: Entry[] = [];

      if (parsed) {
        // Collect entries from active chips
        parsed.blocks.forEach((block, bIdx) => {
          block.chips.forEach((chip, cIdx) => {
            const key = `${bIdx}:${cIdx}`;
            if (row.disabledChips[key]) return;
            const polarity = groupPolarity(row, parsed, chipGroupId(row, bIdx, cIdx));
            const dates = effectiveDates(chip, row.chipOverrides[key], quarterBounds);
            for (const d of dates) {
              entriesForWorker.push({
                date: d,
                status: polarity,
                note: chip.reason || null,
              });
            }
          });
        });
      }

      // Dates the admin added by hand. Pushed last so they win over a parsed
      // entry for the same date.
      for (const m of row.manualRanges) {
        for (const d of rangeDates(m.start, m.end, quarterBounds)) {
          entriesForWorker.push({ date: d, status: m.status, note: m.note || null });
        }
      }

      pushTo(entriesByWorker, row.workerId, ...entriesForWorker);

      // Recurring requests ("בלי שבתות"): only lines not already in the
      // standing constraints, and only when the admin ticked "add".
      const newLines = newStandingLines(parsed?.recurringText ?? null, workerObj?.standing_constraints ?? null);
      if (newLines.length > 0 && row.includeRecurring) {
        pushTo(standingLinesByWorker, row.workerId, ...newLines);
      }

      // This quarter's constraints text: unparsed leftovers, plus any new
      // recurring request the admin didn't approve, so it isn't lost.
      const quarterParts: string[] = [];
      const hasLeftovers = parsed && parsed.leftover.length > 0;
      if (hasLeftovers && row.includeLeftover) quarterParts.push(parsed.leftover.join("\n"));
      else if (!parsed && row.constraints) quarterParts.push(row.constraints);
      if (newLines.length > 0 && !row.includeRecurring) {
        quarterParts.push(`בקשה לאילוץ קבוע (לא אושר): ${newLines.join("; ")}`);
      }
      if (quarterParts.length > 0) pushTo(quarterTextsByWorker, row.workerId, quarterParts.join("\n"));
    }

    const bulkWorkersPayload: { worker_id: string; entries: Entry[] }[] = [];
    const quarterNotesPayload: { worker_id: string; notes: string }[] = [];
    const patchedStanding = new Map<string, string>();
    const workerPatchRequests: Promise<{ workerId: string; ok: boolean }>[] = [];

    for (const [workerId, entries] of entriesByWorker) {
      // The bulk endpoint rejects a date listed twice: keep the last one, so a
      // manual date overrides a parsed one, and a later response an earlier one.
      const uniqueEntries = Array.from(new Map(entries.map((e) => [e.date, e])).values());
      if (uniqueEntries.length > 0) {
        bulkWorkersPayload.push({ worker_id: workerId, entries: uniqueEntries });
        totalEntriesCount += uniqueEntries.length;
      }
    }

    // Added to the worker's existing text for the quarter (append, below).
    for (const [workerId, texts] of quarterTextsByWorker) {
      const unique = Array.from(new Set(texts));
      quarterNotesPayload.push({ worker_id: workerId, notes: unique.join(QUARTER_NOTE_SEPARATOR) });
    }

    // Standing constraints are always appended to; a form answer never
    // replaces approved ones.
    for (const [workerId, lines] of standingLinesByWorker) {
      const existing = freshWorkers.find((w) => w.worker_id === workerId)?.standing_constraints ?? null;
      const toAdd = newStandingLines(Array.from(new Set(lines)).join("\n"), existing);
      if (toAdd.length === 0) continue;
      const merged = appendStanding(existing, toAdd);
      patchedStanding.set(workerId, merged);
      workerPatchRequests.push(
        fetch(`/api/workers/${workerId}`, {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ standing_constraints: merged }),
        }).then(
          (r) => ({ workerId, ok: r.ok }),
          () => ({ workerId, ok: false })
        )
      );
    }
    const workerCount = new Set(toImport.map((r) => r.workerId)).size;
    const mergedCount = toImport.length - workerCount;

    // Parts that failed. The import goes on with the rest, but then it isn't
    // reported as a success and the rows stay on screen so it can be re-run
    // (re-running is safe: standing lines already added are skipped, the
    // quarter text already there is skipped, and the dates are replaced).
    const failures: string[] = [];

    try {
      // Execute all worker PATCH requests in parallel
      if (workerPatchRequests.length > 0) {
        const patchResults = await Promise.all(workerPatchRequests);
        const failedPatches = patchResults.filter((r) => !r.ok);
        for (const f of failedPatches) patchedStanding.delete(f.workerId);
        if (failedPatches.length > 0) {
          failures.push(`${failedPatches.length} עדכוני אילוצים קבועים`);
        }
      }

      if (quarterNotesPayload.length > 0) {
        const res = await fetch("/api/workers/quarter-notes", {
          method: "PUT",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ quarter_id: selectedQuarter, notes: quarterNotesPayload, append: true }),
        });
        if (!res.ok) {
          const err = await res.json().catch(() => null);
          failures.push(err?.error ? `אילוצים לרבעון (${err.error})` : "אילוצים לרבעון");
        }
      }

      // Call bulk availability write endpoint if we have parsed dates
      if (bulkWorkersPayload.length > 0) {
        const res = await fetch("/api/availability/bulk", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            quarter_id: selectedQuarter,
            source: "form_import",
            workers: bulkWorkersPayload,
          }),
        });

        if (!res.ok) {
          const err = await res.json().catch(() => null);
          failures.push(err?.error ? `תאריכי אילוצים (${err.error})` : "תאריכי אילוצים");
        }
      }

      // Only the standing constraints that were actually saved.
      setWorkers(freshWorkers.map((w) => {
        const patched = patchedStanding.get(w.worker_id);
        return patched === undefined ? w : { ...w, standing_constraints: patched };
      }));

      if (failures.length > 0) {
        toast.error(`הייבוא הושלם חלקית. נכשלו: ${failures.join(" · ")}. אפשר לייבא שוב.`);
        return;
      }
      toast.success(
        `עודכנו ${workerCount} עובדים (${totalEntriesCount} תאריכי אילוצים יובאו ברבעון ${selectedQuarter})` +
          (mergedCount > 0 ? ` · ${mergedCount} תשובות כפולות אוחדו` : "")
      );
      setRows([]);
    } catch (error) {
      toast.error("שגיאת רשת בעת ייבוא האילוצים");
      console.error("Import error:", error);
    } finally {
      setImporting(false);
    }
  }

  const includedWithWorker = rows.filter((r) => r.included && r.workerId).length;
  const includedWithout = rows.filter((r) => r.included && !r.workerId).length;

  return (
    <div className="space-y-4">
      {/* Quarter Selection Header */}
      <div className="flex flex-wrap items-center justify-between gap-3 p-4 rounded-lg nocturne-surface border border-white/5">
        <div className="flex items-center gap-3">
          <Calendar className="h-5 w-5 nocturne-accent-light" />
          <div className="flex flex-col">
            <span className="text-[14px] font-medium">ייבוא אילוצים מטופס Google Forms</span>
            <span className="text-[12px] nocturne-text-muted">
              פענוח אוטומטי של תאריכים, אילוצים קבועים והערות לתוך לוח הזמינות
            </span>
          </div>
        </div>

        <div className="flex items-center gap-2">
          <span className="text-[12px] nocturne-text-muted">רבעון יעד:</span>
          <Select value={selectedQuarter} onValueChange={(v) => setSelectedQuarter(v ?? "")}>
            <SelectTrigger className="w-36 h-8 text-xs bg-white/[0.02] border-white/10">
              <SelectValue placeholder="בחר רבעון" />
            </SelectTrigger>
            <SelectContent>
              {quarters.map((q) => (
                <SelectItem key={q.quarter_id} value={q.quarter_id}>
                  {q.quarter_id}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
      </div>

      {/* File Upload Box */}
      <div className="border-2 border-dashed border-white/10 rounded-lg p-6 text-center nocturne-surface hover:border-white/20 transition-colors">
        <input
          type="file"
          accept=".csv,.xlsx,.xls"
          onChange={handleFile}
          className="block mx-auto text-xs nocturne-text-muted file:mr-4 file:py-1.5 file:px-3 file:rounded-md file:border-0 file:text-xs file:font-medium file:nocturne-accent-bg file:hover:opacity-90 cursor-pointer"
        />
        <p className="text-[11px] nocturne-text-tertiary mt-2">
          עמודות מצופות: Timestamp, שם פרטי + משפחה, ענף, אילוצים
        </p>
      </div>

      {/* Summary Bar & Table */}
      {rows.length > 0 && (
        <>
          <div className="flex flex-wrap items-center justify-between gap-3 p-3 rounded-lg bg-white/[0.02] border border-white/5">
            <div className="flex items-center gap-3 text-xs flex-wrap">
              <span className="font-medium">{rows.length} תגובות</span>
              <span className="w-1 h-1 rounded-full bg-white/20" />
              {includedWithWorker > 0 && (
                <Badge variant="secondary" className="bg-green-500/10 text-green-400 border-green-500/20">
                  {includedWithWorker} משויכות
                </Badge>
              )}
              {includedWithout > 0 && (
                <Badge variant="outline" className="bg-amber-500/10 text-amber-400 border-amber-500/20">
                  {includedWithout} ללא שיוך
                </Badge>
              )}
              {summary.totalParsedDates > 0 && (
                <>
                  <span className="w-1 h-1 rounded-full bg-white/20" />
                  <span className="flex items-center gap-1 nocturne-accent-light font-medium">
                    <Sparkles className="h-3.5 w-3.5" />
                    {summary.totalParsedDates} תאריכי אילוץ פעונחו
                  </span>
                </>
              )}
              {summary.totalFlags > 0 && (
                <Badge variant="outline" className="bg-amber-500/10 text-amber-400 border-amber-500/20 flex items-center gap-1">
                  <AlertTriangle className="h-3 w-3" />
                  {summary.totalFlags} התראות לפענוח
                </Badge>
              )}
              {summary.newStandingRequests > 0 && (
                <Badge variant="outline" className="bg-purple-500/10 text-purple-300 border-purple-500/20 flex items-center gap-1">
                  <Clock className="h-3 w-3" />
                  {summary.newStandingRequests} בקשות לאילוץ קבוע חדש
                </Badge>
              )}
            </div>

            <div className="flex gap-2">
              <Button variant="ghost" size="sm" className="h-7 text-xs" onClick={() => toggleAll(true)}>סמן הכל</Button>
              <Button variant="ghost" size="sm" className="h-7 text-xs" onClick={() => toggleAll(false)}>בטל הכל</Button>
            </div>
          </div>

          {/* Response Rows Table */}
          <div className="space-y-3">
            {rows.map((row) => {
              const parsed = parsedRowsData.get(row.id);
              // Other included responses matched to the same worker: their
              // constraints are combined with this one on import.
              const sameWorker = row.workerId
                ? rows.filter((r) => r.included && r.workerId === row.workerId)
                : [];
              const dupIndex = sameWorker.findIndex((r) => r.id === row.id);
              const rowNewStanding = newStandingLines(
                parsed?.recurringText ?? null,
                workers.find((w) => w.worker_id === row.workerId)?.standing_constraints ?? null
              );

              return (
                <div
                  key={row.id}
                  className={`rounded-lg border transition-all nocturne-surface ${
                    !row.included 
                      ? "opacity-40 border-white/5" 
                      : row.workerId 
                      ? "border-white/10" 
                      : "border-amber-500/30 bg-amber-500/[0.02]"
                  }`}
                >
                  {/* Row Header */}
                  <div className="p-3 flex items-start gap-3">
                    {/* Checkbox */}
                    <input
                      type="checkbox"
                      checked={row.included}
                      onChange={(e) => updateRow(row.id, { included: e.target.checked })}
                      className="mt-1 rounded cursor-pointer accent-primary"
                    />

                    {/* Respondent Info */}
                    <div className="w-44 flex-none">
                      <div className="font-medium text-[13px]">{row.name}</div>
                      {row.branch && <div className="text-[11px] nocturne-text-muted">{row.branch}</div>}
                      <div className="text-[10px] nocturne-text-tertiary font-mono">{row.timestamp.split(" ")[0]}</div>
                      {row.included && sameWorker.length > 1 && (
                        <div className="mt-1 flex flex-wrap items-center gap-1">
                          <span
                            title="לעובד יש כמה תשובות. גם בלי ללחוץ על איחוד, האילוצים מכולן יאוחדו בייבוא; בתאריך שמופיע בכמה תשובות קובעת התשובה האחרונה."
                            className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[10px] bg-sky-500/10 text-sky-300 border border-sky-500/20"
                          >
                            תשובה {dupIndex + 1} מתוך {sameWorker.length}
                          </span>
                          {dupIndex === 0 && (
                            <button
                              type="button"
                              onClick={() => mergeRows(row.id, sameWorker.slice(1).map((r) => r.id))}
                              className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[10px] bg-sky-500/20 text-sky-200 border border-sky-500/30 hover:bg-sky-500/30"
                            >
                              <Combine className="h-3 w-3" />
                              אחד לשורה אחת
                            </button>
                          )}
                        </div>
                      )}
                      {row.mergedFrom.length > 0 && (
                        <span
                          title={row.mergedFrom.join("\n")}
                          className="mt-1 inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[10px] bg-white/[0.04] nocturne-text-muted border border-white/10"
                        >
                          <Combine className="h-3 w-3" />
                          אוחדו {row.mergedFrom.length + 1} תשובות
                        </span>
                      )}
                      {rowNewStanding.length > 0 && (
                        <span
                          title={rowNewStanding.join("\n")}
                          className="mt-1 inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[10px] bg-purple-500/10 text-purple-300 border border-purple-500/20"
                        >
                          <Clock className="h-3 w-3" />
                          {row.includeRecurring ? "יתווסף לאילוצים קבועים" : "ביקש אילוץ קבוע חדש"}
                        </span>
                      )}
                    </div>

                    {/* System Worker Picker */}
                    <div className="w-52 flex-none">
                      <WorkerCombobox
                        workers={workers}
                        value={row.workerId}
                        onChange={(v) => updateRow(row.id, { workerId: v })}
                      />
                    </div>

                    {/* Manual merge: pull another response into this row */}
                    {rows.length > 1 && (
                      <div className="w-36 flex-none">
                        <Select
                          value=""
                          onValueChange={(v) => {
                            if (v) mergeRows(row.id, [Number(v)]);
                          }}
                        >
                          <SelectTrigger className="w-full text-xs h-8 bg-white/[0.02] border-white/10">
                            <SelectValue>{() => (
                              <span className="inline-flex items-center gap-1 nocturne-text-muted">
                                <Combine className="h-3 w-3" />
                                מזג לכאן...
                              </span>
                            )}</SelectValue>
                          </SelectTrigger>
                          <SelectContent alignItemWithTrigger={false}>
                            {rows
                              .filter((r) => r.id !== row.id)
                              .map((r) => {
                                const w = r.workerId ? workers.find((x) => x.worker_id === r.workerId) : undefined;
                                return (
                                  <SelectItem key={r.id} value={String(r.id)}>
                                    {r.name} · {r.timestamp.split(" ")[0]}
                                    {w && w.name !== r.name ? ` (${w.name})` : ""}
                                  </SelectItem>
                                );
                              })}
                          </SelectContent>
                        </Select>
                      </div>
                    )}

                    {/* Expand/Collapse details */}
                    <Button
                      variant="ghost"
                      size="sm"
                      className="h-8 px-2 text-xs mr-auto nocturne-text-muted hover:nocturne-text"
                      onClick={() => updateRow(row.id, { expanded: !row.expanded })}
                    >
                      {row.expanded ? "הסתר פרטים" : "הצג פרטים"}
                      {row.expanded ? <ChevronUp className="h-3.5 w-3.5 mr-1" /> : <ChevronDown className="h-3.5 w-3.5 mr-1" />}
                    </Button>
                  </div>

                  {/* Raw Text & Structured Parsed Preview */}
                  <div className="px-3 pb-3 pt-0 mr-7 border-t border-white/5 mt-1 space-y-2">
                    {/* Constraints prose preview */}
                    <div className="text-[12px] nocturne-text-muted p-2 rounded bg-white/[0.02] border border-white/5">
                      <span className="text-[10px] uppercase font-medium nocturne-text-tertiary block mb-0.5">טקסט מקורי:</span>
                      <p className={`whitespace-pre-line ${!row.expanded ? "line-clamp-2" : ""}`}>
                        {row.constraints || <span className="italic nocturne-text-tertiary">ללא אילוצים</span>}
                      </p>
                    </div>

                    {/* Parsed Output Blocks & Chips */}
                    {parsed && (parsed.blocks.length > 0 || parsed.recurringWeekdays.length > 0 || parsed.leftover.length > 0) && (
                      <div className="p-3 rounded-lg bg-white/[0.03] border border-white/10 space-y-3">
                        <div className="flex items-center justify-between">
                          <span className="text-[11px] font-medium uppercase tracking-wide nocturne-accent-light flex items-center gap-1.5">
                            <Sparkles className="h-3.5 w-3.5" />
                            אילוצים שפעונחו ({parsed.allDates.length} תאריכים)
                          </span>

                          {shiftDates.length > 0 && (
                            <span className="text-[11px] nocturne-text-muted">
                              כיסוי חסום: {computeCoverage(parsed, shiftDates).pct}% ברבעון
                            </span>
                          )}
                        </div>

                          {/* Parsed blocks, then groups the admin created. Each date takes
                              the status of the group it's in; dates can be moved between groups. */}
                          {(() => {
                            const groups: GroupOption[] = [
                              ...parsed.blocks.map((block, bIdx) => ({
                                id: `b${bIdx}`,
                                label: block.headerText || `קבוצה ${bIdx + 1}`,
                                polarity: groupPolarity(row, parsed, `b${bIdx}`),
                              })),
                              ...row.extraGroups.map((g, i) => ({
                                id: g.id,
                                label: `קבוצה חדשה ${i + 1}`,
                                polarity: g.polarity,
                              })),
                            ];

                            const chipsIn = (gid: string) =>
                              parsed.blocks.flatMap((block, bIdx) =>
                                block.chips
                                  .map((_, cIdx) => [bIdx, cIdx] as const)
                                  .filter(([b, c]) => chipGroupId(row, b, c) === gid)
                              );

                            const moveChip = (key: string, bIdx: number, target: string) => {
                              const chipGroup = { ...row.chipGroup };
                              let extraGroups = row.extraGroups;
                              if (target.startsWith("new:")) {
                                const group: ExtraGroup = { id: nextGroupId(extraGroups), polarity: target.slice(4) as ConstraintPolarity };
                                extraGroups = [...extraGroups, group];
                                chipGroup[key] = group.id;
                              } else if (target === `b${bIdx}`) {
                                delete chipGroup[key];
                              } else {
                                chipGroup[key] = target;
                              }
                              updateRow(row.id, { chipGroup, extraGroups });
                            };

                            const renderChip = (bIdx: number, cIdx: number) => {
                              const chip = parsed.blocks[bIdx].chips[cIdx];
                              const key = `${bIdx}:${cIdx}`;
                              const gid = chipGroupId(row, bIdx, cIdx);
                              const polarity = groupPolarity(row, parsed, gid);
                              const disabled = !!row.disabledChips[key];
                              const override = row.chipOverrides[key];
                              const dates = effectiveDates(chip, override, quarterBounds);
                              const editKey = `${row.id}:${key}`;
                              const isEditing = editingKey === editKey;

                              return (
                                <div
                                  key={key}
                                  className={`inline-flex flex-col gap-1 p-2 rounded-md border text-[11px] transition-colors ${
                                    disabled ? "opacity-30 border-white/10 bg-white/[0.01]" : POLARITY[polarity].style
                                  }`}
                                >
                                  <div className="flex items-center gap-2">
                                    <button
                                      type="button"
                                      onClick={() => {
                                        updateRow(row.id, {
                                          disabledChips: { ...row.disabledChips, [key]: !disabled },
                                        });
                                      }}
                                      className="p-0.5 rounded hover:bg-white/10"
                                      title={disabled ? "הפעל תאריך זה" : "התעלם מתאריך זה"}
                                    >
                                      {disabled ? <X className="h-3 w-3" /> : <Check className="h-3 w-3" />}
                                    </button>

                                    <span className="font-medium font-mono">
                                      {dates.length > 0 ? (
                                        formatDateSpan(dates)
                                      ) : (
                                        <>
                                          {chip.matchedText}
                                          <span className="nocturne-text-muted font-normal"> · אין משמרות בטווח</span>
                                        </>
                                      )}
                                    </span>

                                    {chip.reason && (
                                      <span className="nocturne-text-muted truncate max-w-[150px]">
                                        • {chip.reason}
                                      </span>
                                    )}

                                    <GroupPicker
                                      value={gid}
                                      groups={groups}
                                      onChange={(v) => moveChip(key, bIdx, v)}
                                    />

                                    <button
                                      type="button"
                                      onClick={() => setEditingKey(isEditing ? null : editKey)}
                                      className="p-0.5 rounded hover:bg-white/10"
                                      title="ערוך טווח תאריכים"
                                    >
                                      <Pencil className="h-3 w-3" />
                                    </button>
                                  </div>

                                  {/* Manual range editor */}
                                  {isEditing && (
                                    <div className="flex items-center gap-1 pt-1 border-t border-white/10">
                                      <input
                                        type="date"
                                        value={override?.start ?? chip.rawStart}
                                        onChange={(e) =>
                                          updateRow(row.id, {
                                            chipOverrides: {
                                              ...row.chipOverrides,
                                              [key]: { start: e.target.value, end: override?.end ?? chip.rawEnd },
                                            },
                                          })
                                        }
                                        className="text-[10px] bg-white/[0.03] border border-white/10 rounded px-1 py-0.5 w-[112px]"
                                      />
                                      <span>-</span>
                                      <input
                                        type="date"
                                        value={override?.end ?? chip.rawEnd}
                                        onChange={(e) =>
                                          updateRow(row.id, {
                                            chipOverrides: {
                                              ...row.chipOverrides,
                                              [key]: { start: override?.start ?? chip.rawStart, end: e.target.value },
                                            },
                                          })
                                        }
                                        className="text-[10px] bg-white/[0.03] border border-white/10 rounded px-1 py-0.5 w-[112px]"
                                      />
                                      <button
                                        type="button"
                                        onClick={() => {
                                          const next = { ...row.chipOverrides };
                                          delete next[key];
                                          updateRow(row.id, { chipOverrides: next });
                                          setEditingKey(null);
                                        }}
                                        className="p-0.5 rounded hover:bg-white/10 nocturne-text-muted"
                                        title="אפס לפענוח האוטומטי"
                                      >
                                        <RotateCcw className="h-3 w-3" />
                                      </button>
                                    </div>
                                  )}

                                  {/* Manual-override badge, replaces the auto flags once reviewed */}
                                  {override && !disabled && (
                                    <div className="flex items-center gap-1 pt-0.5 border-t border-white/10 text-[10px] text-blue-400">
                                      <Pencil className="h-2.5 w-2.5 shrink-0" />
                                      טווח נערך ידנית — אין צורך באישור
                                    </div>
                                  )}

                                  {/* Flags / Warnings on Chip */}
                                  {chip.flags.length > 0 && !disabled && !override && (
                                    <div className="flex flex-col gap-0.5 pt-0.5 border-t border-white/10">
                                      {chip.flags.map((flag, fIdx) => (
                                        <span
                                          key={fIdx}
                                          className={`text-[10px] flex items-center gap-1 ${
                                            flag.severity === "error"
                                              ? "text-red-400 font-medium"
                                              : flag.severity === "warning"
                                              ? "text-amber-400"
                                              : "text-blue-400"
                                          }`}
                                        >
                                          <Info className="h-2.5 w-2.5 shrink-0" />
                                          {flag.message}
                                        </span>
                                      ))}
                                    </div>
                                  )}
                                </div>
                              );
                            };

                            const renderChips = (gid: string) => {
                              const chips = chipsIn(gid);
                              return chips.length > 0 ? (
                                <div className="flex flex-wrap gap-2 pt-1">{chips.map(([b, c]) => renderChip(b, c))}</div>
                              ) : (
                                <div className="text-[11px] nocturne-text-tertiary italic">אין תאריכים בקבוצה</div>
                              );
                            };

                            return (
                              <>
                                {parsed.blocks.map((block, bIdx) => (
                                  <div key={bIdx} className="p-2.5 rounded bg-black/20 border border-white/5 space-y-2">
                                    <div className="flex items-center justify-between gap-2 flex-wrap">
                                      {block.headerText && (
                                        <span className="text-[12px] font-medium nocturne-text">{block.headerText}</span>
                                      )}
                                      <div className="flex items-center gap-1.5 mr-auto">
                                        <span className="text-[11px] nocturne-text-muted">סטטוס גורף:</span>
                                        <PolaritySelect
                                          value={groupPolarity(row, parsed, `b${bIdx}`)}
                                          onChange={(val) =>
                                            updateRow(row.id, { blockPolarities: { ...row.blockPolarities, [bIdx]: val } })
                                          }
                                        />
                                      </div>
                                    </div>
                                    {renderChips(`b${bIdx}`)}
                                  </div>
                                ))}

                                {row.extraGroups.map((g, i) => (
                                  <div key={g.id} className="p-2.5 rounded bg-black/20 border border-dashed border-white/15 space-y-2">
                                    <div className="flex items-center justify-between gap-2 flex-wrap">
                                      <span className="text-[12px] font-medium nocturne-text">קבוצה חדשה {i + 1}</span>
                                      <div className="flex items-center gap-1.5 mr-auto">
                                        <span className="text-[11px] nocturne-text-muted">סטטוס גורף:</span>
                                        <PolaritySelect
                                          value={g.polarity}
                                          onChange={(val) =>
                                            updateRow(row.id, {
                                              extraGroups: row.extraGroups.map((x) => (x.id === g.id ? { ...x, polarity: val } : x)),
                                            })
                                          }
                                        />
                                        <button
                                          type="button"
                                          onClick={() => {
                                            const chipGroup = Object.fromEntries(
                                              Object.entries(row.chipGroup).filter(([, v]) => v !== g.id)
                                            );
                                            updateRow(row.id, {
                                              extraGroups: row.extraGroups.filter((x) => x.id !== g.id),
                                              chipGroup,
                                            });
                                          }}
                                          className="p-1 rounded hover:bg-white/10 nocturne-text-muted"
                                          title="מחק קבוצה (התאריכים יחזרו לקבוצה המקורית)"
                                        >
                                          <X className="h-3 w-3" />
                                        </button>
                                      </div>
                                    </div>
                                    {renderChips(g.id)}
                                  </div>
                                ))}

                                {parsed.blocks.some((b) => b.chips.length > 0) && (
                                  <div className="flex items-center gap-1.5 text-[11px] nocturne-text-muted">
                                    <span>קבוצה חדשה:</span>
                                    {POLARITY_ORDER.map((p) => (
                                      <button
                                        key={p}
                                        type="button"
                                        onClick={() => {
                                          updateRow(row.id, {
                                            extraGroups: [...row.extraGroups, { id: nextGroupId(row.extraGroups), polarity: p }],
                                          });
                                        }}
                                        className={`inline-flex items-center gap-1 px-2 py-0.5 rounded border ${POLARITY[p].style} hover:opacity-80`}
                                      >
                                        <Plus className="h-3 w-3" />
                                        {polarityLabel(p)}
                                      </button>
                                    ))}
                                    <span className="nocturne-text-tertiary">— ואז העבר אליה תאריכים מהתפריט שעל כל תאריך</span>
                                  </div>
                                )}
                              </>
                            );
                          })()}

                        {/* Recurring Weekdays Option */}
                        {parsed.recurringWeekdays.length > 0 && rowNewStanding.length === 0 && (
                          <div className="p-2 rounded bg-white/[0.02] border border-white/5 text-[11px] flex items-center gap-2 nocturne-text-muted">
                            <Clock className="h-3.5 w-3.5 shrink-0" />
                            <span>אילוץ קבוע שביקש כבר קיים: {parsed.recurringText}</span>
                          </div>
                        )}
                        {rowNewStanding.length > 0 && (
                          <div className="p-2 rounded bg-purple-500/10 border border-purple-500/20 text-[11px] flex items-center justify-between gap-3">
                            <div className="flex items-center gap-2">
                              <Clock className="h-3.5 w-3.5 text-purple-400 shrink-0" />
                              <span>
                                ביקש אילוץ קבוע שלא קיים:{" "}
                                <strong className="text-purple-300">{rowNewStanding.join("; ")}</strong>
                                <span className="block nocturne-text-muted">
                                  {row.includeRecurring
                                    ? "יתווסף לאילוצים הקבועים (מאושר)"
                                    : "לא יתווסף — יישמר באילוצים לרבעון כבקשה שלא אושרה"}
                                </span>
                              </span>
                            </div>
                            <label className="flex items-center gap-1.5 cursor-pointer shrink-0">
                              <input
                                type="checkbox"
                                checked={row.includeRecurring}
                                onChange={(e) => updateRow(row.id, { includeRecurring: e.target.checked })}
                                className="accent-primary"
                              />
                              <span>הוסף לאילוצים קבועים</span>
                            </label>
                          </div>
                        )}

                        {/* Leftover Text Option */}
                        {parsed.leftover.length > 0 && (
                          <div className="p-2 rounded bg-white/[0.02] border border-white/5 text-[11px] flex items-center justify-between">
                            <div className="flex items-center gap-2 nocturne-text-muted">
                              <FileText className="h-3.5 w-3.5 shrink-0" />
                              <span>טקסט שלא פוענח: <span className="italic">{parsed.leftover.join("; ")}</span></span>
                            </div>
                            <label className="flex items-center gap-1.5 cursor-pointer">
                              <input
                                type="checkbox"
                                checked={row.includeLeftover}
                                onChange={(e) => updateRow(row.id, { includeLeftover: e.target.checked })}
                                className="accent-primary"
                              />
                              <span>שמור באילוצים לרבעון</span>
                            </label>
                          </div>
                        )}
                      </div>
                    )}

                    {/* Manually added dates (ones the parser missed) */}
                    <div className="p-2.5 rounded-lg bg-white/[0.02] border border-white/5 space-y-2">
                      <span className="text-[11px] font-medium nocturne-text-muted flex items-center gap-1.5">
                        <Plus className="h-3.5 w-3.5" />
                        הוספת תאריך שלא פוענח
                      </span>
                      {row.manualRanges.length > 0 && (
                        <div className="flex flex-wrap gap-2">
                          {row.manualRanges.map((m, mIdx) => {
                            const dates = rangeDates(m.start, m.end, quarterBounds);
                            return (
                              <div
                                key={mIdx}
                                className={`inline-flex items-center gap-2 p-1.5 rounded-md border text-[11px] ${POLARITY[m.status].style}`}
                              >
                                <span className="font-medium font-mono">
                                  {formatDateSpan(dates) || `${m.start} · מחוץ לרבעון`}
                                </span>
                                {m.note && (
                                  <span className="nocturne-text-muted truncate max-w-[150px]">• {m.note}</span>
                                )}
                                <span className="text-[10px] text-blue-400">ידני</span>
                                <button
                                  type="button"
                                  onClick={() =>
                                    updateRow(row.id, {
                                      manualRanges: row.manualRanges.filter((_, i) => i !== mIdx),
                                    })
                                  }
                                  className="p-0.5 rounded hover:bg-white/10"
                                  title="הסר"
                                >
                                  <X className="h-3 w-3" />
                                </button>
                              </div>
                            );
                          })}
                        </div>
                      )}
                      <ManualDateAdder
                        quarterBounds={quarterBounds}
                        onAdd={(range) =>
                          updateRow(row.id, { manualRanges: [...row.manualRanges, range] })
                        }
                      />
                    </div>
                  </div>
                </div>
              );
            })}
          </div>

          {/* Import Action Button */}
          <Button
            onClick={handleImport}
            disabled={importing || includedWithWorker === 0}
            className="w-full nocturne-accent-bg hover:opacity-90 h-10 text-sm font-medium"
          >
            {importing ? (
              <span className="flex items-center gap-2">
                <RefreshCw className="h-4 w-4 animate-spin" />
                מייבא אילוצים ללוח הזמינות...
              </span>
            ) : (
              `אישור וייבוא אילוצים עבור ${includedWithWorker} עובדים (${summary.totalParsedDates} תאריכי משמרות)`
            )}
          </Button>
        </>
      )}
    </div>
  );
}
