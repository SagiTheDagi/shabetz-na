import { validateString, validateOptionalString, validateBoolean, validateExemptionExpiry } from "./validation";

/** Worker fields POST /api/workers and PUT /api/workers/[id] share. Throws ValidationError. */
export function parseWorkerBody(body: Record<string, unknown>) {
  const is_exempt = validateBoolean(body.is_exempt);
  return {
    name: validateString(body.name, "שם עובד", 100),
    rank_id: validateString(body.rank_id, "דרגה", 20),
    is_admin: validateBoolean(body.is_admin),
    is_exempt,
    exemption_reason: is_exempt ? validateString(body.exemption_reason, "סיבת פטור", 500) : null,
    // Invariant: expiry only exists while exempt (src/lib/exemption.ts).
    // Both callers write every field, so a missing expiry means no expiry.
    exemption_expires_at: is_exempt ? validateExemptionExpiry(body.exemption_expires_at) : null,
    receives_shift_allocation: validateBoolean(body.receives_shift_allocation ?? true),
    branch: validateOptionalString(body.branch, "ענף", 100),
    team: validateOptionalString(body.team, "צוות", 100),
  };
}
