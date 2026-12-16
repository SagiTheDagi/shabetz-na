import type { ShiftType } from "@/lib/types";

/** Normalizes a name for loose comparison: drops quotes/geresh/punctuation, collapses whitespace, lowercases. */
function normalize(s: string): string {
  return s
    .replace(/["'״׳`]/g, "")
    .replace(/[-_.,/\\()]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .toLowerCase();
}

/**
 * Suggests a shift type for a spreadsheet sheet by its name.
 * Order: exact name/id match → one name contains the other (longest shift-type name wins).
 * Returns "" when nothing matches, so the admin has to pick.
 */
export function suggestShiftTypeForSheet(sheetName: string, shiftTypes: ShiftType[]): string {
  const sheet = normalize(sheetName);
  if (!sheet) return "";

  const exact = shiftTypes.find(
    (st) => normalize(st.name) === sheet || normalize(st.shift_type_id) === sheet
  );
  if (exact) return exact.shift_type_id;

  const partial = shiftTypes
    .filter((st) => {
      const name = normalize(st.name);
      return name.length > 0 && (sheet.includes(name) || name.includes(sheet));
    })
    .sort((a, b) => normalize(b.name).length - normalize(a.name).length);
  return partial[0]?.shift_type_id ?? "";
}
