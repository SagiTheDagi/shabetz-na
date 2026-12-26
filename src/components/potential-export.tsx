"use client";

import { useEffect, useMemo, useState } from "react";
import * as XLSX from "xlsx";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogFooter,
} from "@/components/ui/dialog";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Button } from "@/components/ui/button";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { Badge } from "@/components/ui/badge";
import { ChevronUp, ChevronDown } from "lucide-react";
import { toast } from "sonner";
import type { PotentialWorker, Quarter } from "@/lib/types";
import { exemptionLabel, exemptionState, isExemptToday, todayIso } from "@/lib/exemption";
import { toDisplayDate } from "@/lib/date-utils";

const NO_BRANCH = "__none__";

type SortKey = "name" | "worker_id" | "branch" | "shifts" | "weekends" | "is_exempt";
type SortDir = "asc" | "desc";

interface PotentialExportProps {
  open: boolean;
  onClose: () => void;
}

function SortHeader({
  label,
  sortKey,
  activeKey,
  dir,
  onSort,
  className,
}: {
  label: string;
  sortKey: SortKey;
  activeKey: SortKey;
  dir: SortDir;
  onSort: (key: SortKey) => void;
  className?: string;
}) {
  const active = activeKey === sortKey;
  return (
    <TableHead className={className}>
      <button
        type="button"
        onClick={() => onSort(sortKey)}
        className="inline-flex items-center gap-1 hover:text-foreground transition-colors"
      >
        {label}
        {active &&
          (dir === "asc" ? (
            <ChevronUp className="h-3 w-3" />
          ) : (
            <ChevronDown className="h-3 w-3" />
          ))}
      </button>
    </TableHead>
  );
}

export function PotentialExport({ open, onClose }: PotentialExportProps) {
  const [quarters, setQuarters] = useState<Quarter[]>([]);
  const [selectedQuarter, setSelectedQuarter] = useState("");
  const [workers, setWorkers] = useState<PotentialWorker[]>([]);
  const [loading, setLoading] = useState(false);
  // Empty selection = all branches.
  const [selectedBranches, setSelectedBranches] = useState<string[]>([]);
  // Default sort: fewest shifts first, so workers with no shifts float to the top.
  const [sortKey, setSortKey] = useState<SortKey>("shifts");
  const [sortDir, setSortDir] = useState<SortDir>("asc");

  useEffect(() => {
    if (!open) return;
    async function loadQuarters() {
      const data: Quarter[] = await (await fetch("/api/quarters")).json();
      setQuarters(data);
      if (data.length > 0) setSelectedQuarter((prev) => prev || data[0].quarter_id);
    }
    loadQuarters();
  }, [open]);

  useEffect(() => {
    if (!open || !selectedQuarter) return;
    async function loadWorkers() {
      setLoading(true);
      try {
        const data: PotentialWorker[] = await (
          await fetch(`/api/workers/potential?quarter_id=${selectedQuarter}`)
        ).json();
        setWorkers(data);
      } finally {
        setLoading(false);
      }
    }
    loadWorkers();
  }, [open, selectedQuarter]);

  const branches = useMemo(
    () =>
      Array.from(new Set(workers.map((w) => w.branch).filter((b): b is string => !!b))).sort(
        (a, b) => a.localeCompare(b, "he")
      ),
    [workers]
  );
  // Some workers (e.g. exempt / releasing this quarter) have no branch assigned;
  // give them their own bucket so a branch filter never hides them entirely.
  const hasNoBranch = useMemo(() => workers.some((w) => !w.branch), [workers]);

  const rows = useMemo(() => {
    const filtered =
      selectedBranches.length === 0
        ? workers
        : workers.filter((w) => selectedBranches.includes(w.branch ?? NO_BRANCH));

    const dir = sortDir === "asc" ? 1 : -1;
    return [...filtered].sort((a, b) => {
      let cmp = 0;
      switch (sortKey) {
        case "name":
          cmp = a.name.localeCompare(b.name, "he");
          break;
        case "worker_id":
          cmp = a.worker_id.localeCompare(b.worker_id, "he");
          break;
        case "branch":
          cmp = (a.branch ?? "").localeCompare(b.branch ?? "", "he");
          break;
        case "shifts":
          cmp = a.shifts - b.shifts;
          break;
        case "weekends":
          cmp = a.weekends - b.weekends;
          break;
        case "is_exempt":
          // Effective state today; an expired exemption sorts with non-exempt.
          cmp = Number(isExemptToday(a)) - Number(isExemptToday(b));
          break;
      }
      // Stable tie-breaker so equal rows keep a predictable order.
      if (cmp === 0) cmp = a.name.localeCompare(b.name, "he");
      return cmp * dir;
    });
  }, [workers, selectedBranches, sortKey, sortDir]);

  function toggleBranch(b: string) {
    setSelectedBranches((prev) =>
      prev.includes(b) ? prev.filter((x) => x !== b) : [...prev, b]
    );
  }

  const branchLabel =
    selectedBranches.length === 0
      ? "כל הענפים"
      : selectedBranches.map((b) => (b === NO_BRANCH ? "ללא ענף" : b)).join(", ");

  function toggleSort(key: SortKey) {
    if (sortKey === key) {
      setSortDir((d) => (d === "asc" ? "desc" : "asc"));
    } else {
      setSortKey(key);
      // Numeric columns are most useful low→high; text columns a→z.
      setSortDir("asc");
    }
  }

  function handleExport() {
    if (rows.length === 0) {
      toast.error("אין עובדים לייצוא");
      return;
    }
    const aoa = [
      ['שם', 'מספר עובד', 'ענף', 'משמרות', 'סופ"ש', "פטור?", "סיבת פטור", "תוקף פטור"],
      ...rows.map((w) => [
        w.name,
        w.worker_id,
        w.branch ?? "",
        w.shifts,
        w.weekends,
        // Effective today (matches the on-screen badge): expired -> "לא".
        isExemptToday(w) ? "כן" : "לא",
        w.exemption_reason ?? "",
        // Stored expiry; marked when already past. "" when not exempt / no expiry.
        w.is_exempt && w.exemption_expires_at
          ? toDisplayDate(w.exemption_expires_at) + (exemptionState(w, todayIso()) === "expired" ? " (פג)" : "")
          : "",
      ]),
    ];
    const ws = XLSX.utils.aoa_to_sheet(aoa);
    // Display the sheet right-to-left so Hebrew columns read naturally.
    ws["!views"] = [{ RTL: true }];
    ws["!cols"] = [
      { wch: 22 },
      { wch: 12 },
      { wch: 16 },
      { wch: 10 },
      { wch: 8 },
      { wch: 8 },
      { wch: 30 },
    ];
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, "פוטנציאלים");
    const safeBranch = branchLabel.replace(/[\\/:*?"<>|]/g, "-");
    XLSX.writeFile(wb, `shabetz-potential-${selectedQuarter}-${safeBranch}.xlsx`);
  }

  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-w-3xl max-h-[90vh] flex flex-col gap-3" dir="rtl">
        <DialogHeader>
          <DialogTitle>ייצוא פוטנציאלים</DialogTitle>
        </DialogHeader>

        <div className="flex items-end gap-3 flex-wrap">
          <div className="space-y-1">
            <p className="text-xs text-muted-foreground">רבעון</p>
            <Select value={selectedQuarter} onValueChange={(v) => v && setSelectedQuarter(v)}>
              <SelectTrigger className="w-36">
                <SelectValue placeholder="רבעון" />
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

          <div className="space-y-1">
            <p className="text-xs text-muted-foreground">ענף</p>
            <DropdownMenu>
              <DropdownMenuTrigger className="flex h-8 w-44 items-center justify-between gap-1.5 rounded-lg border border-input bg-transparent py-2 pr-2.5 pl-2 text-sm whitespace-nowrap transition-colors outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 dark:bg-input/30 dark:hover:bg-input/50">
                <span className="truncate">{branchLabel}</span>
                <ChevronDown className="size-4 shrink-0 text-muted-foreground" />
              </DropdownMenuTrigger>
              <DropdownMenuContent align="start">
                <DropdownMenuCheckboxItem
                  checked={selectedBranches.length === 0}
                  onCheckedChange={() => setSelectedBranches([])}
                >
                  כל הענפים
                </DropdownMenuCheckboxItem>
                <DropdownMenuSeparator />
                {branches.map((b) => (
                  <DropdownMenuCheckboxItem
                    key={b}
                    checked={selectedBranches.includes(b)}
                    onCheckedChange={() => toggleBranch(b)}
                  >
                    {b}
                  </DropdownMenuCheckboxItem>
                ))}
                {hasNoBranch && (
                  <DropdownMenuCheckboxItem
                    checked={selectedBranches.includes(NO_BRANCH)}
                    onCheckedChange={() => toggleBranch(NO_BRANCH)}
                  >
                    ללא ענף
                  </DropdownMenuCheckboxItem>
                )}
              </DropdownMenuContent>
            </DropdownMenu>
          </div>

          <span className="text-xs text-muted-foreground pb-2">{rows.length} עובדים</span>
        </div>

        <div className="flex-1 overflow-auto border rounded">
          {loading ? (
            <p className="text-sm text-muted-foreground text-center py-8">טוען...</p>
          ) : rows.length === 0 ? (
            <p className="text-sm text-muted-foreground text-center py-8">אין עובדים להצגה.</p>
          ) : (
            <Table>
              <TableHeader className="sticky top-0 bg-background">
                <TableRow>
                  {(
                    [
                      { label: "שם", key: "name" as const },
                      { label: "מספר עובד", key: "worker_id" as const },
                      { label: "ענף", key: "branch" as const },
                      { label: "משמרות", key: "shifts" as const, center: true },
                      { label: 'סופ"ש', key: "weekends" as const, center: true },
                      { label: "פטור?", key: "is_exempt" as const, center: true },
                    ]
                  ).map((col) => (
                    <SortHeader
                      key={col.key}
                      label={col.label}
                      sortKey={col.key}
                      activeKey={sortKey}
                      dir={sortDir}
                      onSort={toggleSort}
                      className={col.center ? "text-center" : undefined}
                    />
                  ))}
                  <TableHead>סיבת פטור</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {rows.map((w) => (
                  <TableRow key={w.worker_id}>
                    <TableCell className="font-medium">{w.name}</TableCell>
                    <TableCell className="font-mono text-sm text-muted-foreground">{w.worker_id}</TableCell>
                    <TableCell className="text-sm">{w.branch ?? "—"}</TableCell>
                    <TableCell className="text-center">{w.shifts}</TableCell>
                    <TableCell className="text-center">{w.weekends}</TableCell>
                    <TableCell className="text-center">
                      {exemptionState(w, todayIso()) === "active" ? (
                        <Badge variant="destructive" className="text-xs">
                          {exemptionLabel(w, todayIso())}
                        </Badge>
                      ) : exemptionState(w, todayIso()) === "expired" ? (
                        <Badge variant="outline" className="text-xs text-muted-foreground">
                          {exemptionLabel(w, todayIso())}
                        </Badge>
                      ) : (
                        <span className="text-muted-foreground">—</span>
                      )}
                    </TableCell>
                    <TableCell className="text-sm text-muted-foreground">
                      {w.exemption_reason ?? ""}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          )}
        </div>

        <DialogFooter>
          <Button variant="outline" onClick={onClose}>
            סגור
          </Button>
          <Button onClick={handleExport} disabled={loading || rows.length === 0}>
            הורד Excel
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
