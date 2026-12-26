"use client";

/**
 * Date input + quick presets for Worker.exemption_expires_at.
 * Value is 'YYYY-MM-DD' or "" (= no expiry). Past dates are allowed on
 * purpose. Semantics (inclusive, computed at read time) live in
 * src/lib/exemption.ts. Used by the worker detail page (mobile) and the
 * inspector panel (desktop workers page).
 *
 * A half-typed date also reports value "" (= no expiry), so parents MUST check
 * isExpiryIncomplete(inputRef.current) before saving, or it is stored as a
 * permanent exemption.
 */
import { useState, type RefObject } from "react";
import { EXPIRY_PRESETS, exemptionState, resolveExpiryPreset, todayIso } from "@/lib/exemption";
import { toDisplayDate } from "@/lib/date-utils";

export const EXPIRY_INCOMPLETE_MESSAGE = "תאריך תוקף הפטור לא הושלם";

/** Partly filled / impossible date: the browser reports value "" with badInput. */
export function isExpiryIncomplete(el: HTMLInputElement | null): boolean {
  return !!el?.validity.badInput;
}

export function ExemptionExpiryInput({
  inputRef,
  value,
  onChange,
  inputClassName = "",
}: {
  inputRef: RefObject<HTMLInputElement | null>;
  value: string;
  onChange: (v: string) => void;
  inputClassName?: string;
}) {
  // Typing into an empty field fires no change event until the date is
  // complete, so this is also refreshed on key up / blur.
  const [incomplete, setIncomplete] = useState(false);
  const today = todayIso();
  const expired = value !== "" && exemptionState({ is_exempt: 1, exemption_expires_at: value }, today) === "expired";
  return (
    <div className="flex flex-col gap-1.5">
      <input
        ref={inputRef}
        type="date"
        dir="ltr"
        className={`${inputClassName} font-sans`}
        value={value}
        onChange={(e) => {
          setIncomplete(isExpiryIncomplete(e.target));
          onChange(e.target.value);
        }}
        onKeyUp={(e) => setIncomplete(isExpiryIncomplete(e.currentTarget))}
        onBlur={(e) => setIncomplete(isExpiryIncomplete(e.currentTarget))}
        aria-invalid={incomplete}
        aria-label="תוקף פטור"
      />
      <div className="flex flex-wrap gap-1.5">
        {EXPIRY_PRESETS.map((p) => (
          <button
            key={p.value}
            type="button"
            onClick={() => {
              const next = resolveExpiryPreset(p.value, today) ?? "";
              // React skips the DOM write when value stays "", which would leave a half-typed date behind.
              if (inputRef.current) inputRef.current.value = next;
              setIncomplete(false);
              onChange(next);
            }}
            className="text-[11.5px] px-2 py-0.5 rounded-md border border-white/10 hover:bg-white/5"
          >
            {p.label}
          </button>
        ))}
      </div>
      <span className={`text-[11.5px] ${incomplete ? "text-red-400" : "text-muted-foreground"}`}>
        {incomplete
          ? EXPIRY_INCOMPLETE_MESSAGE
          : value === ""
          ? "ללא תפוגה — פטור עד לביטול ידני"
          : expired
            ? `הפטור פג ב-${toDisplayDate(value)} (נשמר כהיסטוריה; העובד משובץ כרגיל)`
            : `פטור עד ${toDisplayDate(value)} כולל`}
      </span>
    </div>
  );
}
