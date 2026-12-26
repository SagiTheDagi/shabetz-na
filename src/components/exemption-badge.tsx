import type { ReactNode } from "react";
import { exemptionLabel, exemptionState, todayIso, type ExemptionFields } from "@/lib/exemption";

/** Exemption status TODAY: active or expired label, nothing when not exempt. Colours come from the caller's surface. */
export function ExemptionBadge({
  worker,
  className,
  activeClass,
  expiredClass,
  icon,
  expiredText,
  hideExpired = false,
}: {
  worker: ExemptionFields;
  className: string;
  activeClass: string;
  expiredClass: string;
  /** Shown only while active. */
  icon?: ReactNode;
  /** Short text for narrow rows; default includes the date. */
  expiredText?: string;
  hideExpired?: boolean;
}) {
  const today = todayIso();
  const state = exemptionState(worker, today);
  if (state === "none" || (state === "expired" && hideExpired)) return null;
  const active = state === "active";
  return (
    <span className={`${className} ${active ? activeClass : expiredClass}`}>
      {active && icon}
      {(!active && expiredText) || exemptionLabel(worker, today)}
    </span>
  );
}
