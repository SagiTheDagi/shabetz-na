/**
 * Standing constraints (אילוצים קבועים) are approved by the admin: text an
 * admin typed is approved by definition. A recurring request found in a
 * worker's form answer (e.g. "בלי שבתות") is NOT added automatically: the
 * import flags it when it's new and the admin decides.
 */

const norm = (s: string) => s.replace(/\s+/g, " ").trim();

/**
 * Lines of `requested` that the worker's current standing constraints don't
 * already contain (whitespace-insensitive). Empty when nothing is new.
 */
export function newStandingLines(requested: string | null, existing: string | null): string[] {
  if (!requested) return [];
  const have = norm(existing ?? "");
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of requested.split("\n")) {
    const line = norm(raw);
    if (!line || seen.has(line) || have.includes(line)) continue;
    seen.add(line);
    out.push(raw.trim());
  }
  return out;
}

/** Appends lines to the standing constraints, one per line. */
export function appendStanding(existing: string | null, lines: string[]): string {
  return [existing?.trim(), ...lines].filter(Boolean).join("\n");
}
