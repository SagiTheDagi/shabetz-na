/**
 * Standing constraints (אילוצים קבועים) are approved by the admin: text an
 * admin typed is approved by definition. A recurring request found in a
 * worker's form answer (e.g. "בלי שבתות") is NOT added automatically: the
 * import flags it when it's new and the admin decides.
 */
import { detectPolarity, mentionedWeekdays } from "./constraint-parser";

const norm = (s: string) => s.replace(/\s+/g, " ").trim();

/**
 * What a line says about weekdays: which days, and whether the worker wants
 * to avoid them or to work them. A standing constraint is a restriction
 * unless it says otherwise ("ימי שני לימודים" = avoid Mondays), so only a
 * positive marker ("מעדיף לעבוד", "פנוי") makes it "work".
 */
function weekdayRule(line: string): { days: number[]; sense: "avoid" | "work" } {
  const sense = detectPolarity(line)?.polarity === "prefer_work" ? "work" : "avoid";
  return { days: mentionedWeekdays(line), sense };
}

/**
 * Whether the existing standing constraints already cover a requested line:
 * - it names weekdays, and each of them already appears in an existing part
 *   with the same sense ("בלי ימי שני" is covered by "ימי שני לימודים",
 *   "מעדיף לעבוד בימי שני" is not); or
 * - its text appears in the existing text (whitespace-insensitive).
 */
function isCovered(line: string, existing: string): boolean {
  if (norm(existing).includes(line)) return true;
  const { days, sense } = weekdayRule(line);
  if (days.length === 0) return false;
  // An admin may list several constraints on one line.
  const parts = existing.split(/[\n;,]/).map(weekdayRule).filter((r) => r.sense === sense);
  return days.every((d) => parts.some((p) => p.days.includes(d)));
}

/**
 * Lines of `requested` that the worker's current standing constraints don't
 * already cover (see isCovered). Empty when nothing is new.
 */
export function newStandingLines(requested: string | null, existing: string | null): string[] {
  if (!requested) return [];
  const have = existing ?? "";
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of requested.split("\n")) {
    const line = norm(raw);
    if (!line || seen.has(line) || isCovered(line, have)) continue;
    seen.add(line);
    out.push(raw.trim());
  }
  return out;
}

/** Appends lines to the standing constraints, one per line. */
export function appendStanding(existing: string | null, lines: string[]): string {
  return [existing?.trim(), ...lines].filter(Boolean).join("\n");
}
