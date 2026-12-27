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

/** Only weekday names, e.g. "שני", "ובימי שלישי": the tail of a comma-separated list. */
function isBareWeekdays(part: string): boolean {
  const words = part.trim().split(/\s+/).filter((w) => !/^[ובל]{0,2}(ימי|ימים|יום)$/.test(w));
  return words.length > 0 && words.every((w) => mentionedWeekdays(w).length > 0);
}

/** Weekday rules in the existing text. An admin may list several constraints on one line. */
function weekdayRules(existing: string) {
  return existing.split(/[\n;]/).flatMap((line) => {
    const rules: ReturnType<typeof weekdayRule>[] = [];
    for (const part of line.split(",")) {
      const rule = weekdayRule(part);
      // "מעדיף לעבוד בימי ראשון, שני": the marker applies to the whole list.
      const prev = rules.at(-1);
      rules.push(prev && isBareWeekdays(part) ? { ...rule, sense: prev.sense } : rule);
    }
    return rules;
  });
}

/** `line` appears in `existing`, and not as the negated "לא <line>". */
function containsText(existing: string, line: string): boolean {
  return existing.split(line).slice(0, -1).some((before) => !/(^|\s)לא $/.test(before));
}

/**
 * Whether the existing standing constraints already cover a requested line:
 * - its text appears in the existing text (whitespace-insensitive); or
 * - it names weekdays, and each of them already appears in an existing part
 *   with the same sense ("בלי ימי שני" is covered by "ימי שני לימודים",
 *   "מעדיף לעבוד בימי שני" is not).
 */
function isCovered(line: string, existing: string): boolean {
  if (containsText(norm(existing), line)) return true;
  const { days, sense } = weekdayRule(line);
  if (days.length === 0) return false;
  const rules = weekdayRules(existing).filter((r) => r.sense === sense);
  return days.every((d) => rules.some((r) => r.days.includes(d)));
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
