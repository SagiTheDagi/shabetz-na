import type { Worker } from "./types";

/** Worker as sent to the browser: the hash never leaves the server, only whether one is set. */
export type PublicWorker<W extends Worker = Worker> = Omit<W, "password_hash"> & { has_password: boolean };

/** Every API response built from `SELECT w.*` on Worker must go through this. */
export function toPublicWorker<W extends Worker>(row: W): PublicWorker<W> {
  const { password_hash, ...rest } = row;
  return { ...rest, has_password: !!password_hash };
}
