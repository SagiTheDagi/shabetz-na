"use client";

import { useCallback, useEffect, useState } from "react";

/**
 * Loads one worker's note for a quarter (WorkerQuarterNote), holds the admin's
 * unsaved edit, and saves it back.
 *
 * - `note` is null until loaded (or when loading failed, see `error`); "" means
 *   no note for that quarter. Never show a failed load as an empty, editable
 *   field: saving it would overwrite the real note (keep the field disabled
 *   while `note === null`).
 * - `value` / `setValue` / `changed`: the edit. It belongs to one worker and
 *   quarter, so switching either drops it and the loaded value shows again.
 * - `saveEdit()` saves the edit if there is one; returns an error message or null.
 */
export function useQuarterNote(workerId: string | null | undefined, quarterId: string | null) {
  const key = workerId && quarterId ? `${workerId}|${quarterId}` : null;
  const [loaded, setLoaded] = useState<{ key: string; note: string | null; error?: string } | null>(null);
  const [edit, setEdit] = useState<{ key: string; value: string } | null>(null);

  useEffect(() => {
    if (!key || !workerId || !quarterId) return;
    let cancelled = false;
    fetch(
      `/api/workers/quarter-notes?quarter_id=${encodeURIComponent(quarterId)}&worker_id=${encodeURIComponent(workerId)}`
    )
      .then((r) => {
        if (!r.ok) throw new Error(String(r.status));
        return r.json();
      })
      .then((rows: { notes: string }[]) => {
        if (!cancelled) setLoaded({ key, note: rows[0]?.notes ?? "" });
      })
      .catch(() => {
        if (!cancelled) setLoaded({ key, note: null, error: "טעינת הערות הרבעון נכשלה" });
      });
    return () => {
      cancelled = true;
    };
  }, [key, workerId, quarterId]);

  // A stale result (other worker/quarter) counts as not loaded yet / not edited.
  const current = loaded && loaded.key === key ? loaded : null;
  const note = current?.note ?? null;
  const edited = edit && edit.key === key ? edit.value : null;
  const changed = edited !== null && edited !== (note ?? "");

  const setValue = useCallback((value: string) => {
    if (key) setEdit({ key, value });
  }, [key]);

  const saveEdit = useCallback(async (): Promise<string | null> => {
    if (!changed || edited === null) return null;
    if (!key || !workerId || !quarterId) return "לא נבחר רבעון";
    const res = await fetch("/api/workers/quarter-notes", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ quarter_id: quarterId, notes: [{ worker_id: workerId, notes: edited }] }),
    }).catch(() => null); // network failure: report it like a rejected save
    if (!res?.ok) {
      const err = await res?.json().catch(() => null);
      return err?.error ?? "שמירת הערות הרבעון נכשלה";
    }
    setLoaded({ key, note: edited.trim() });
    setEdit(null);
    return null;
  }, [changed, edited, key, workerId, quarterId]);

  return {
    note,
    error: current?.error ?? null,
    value: edited ?? note ?? "",
    setValue,
    changed,
    saveEdit,
  };
}

/** Error text when the worker's fields saved but the quarter note didn't. */
export function quarterNoteSaveError(err: string, workerSaved: boolean): string {
  return workerSaved ? `פרטי העובד נשמרו, אבל ${err}` : err;
}
