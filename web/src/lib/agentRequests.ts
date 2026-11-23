import { createHash, randomUUID } from "node:crypto";
import type { Address, Hex } from "viem";
import { atomic, db } from "./store";
export type AgentStep = { title: string; status: "done" | "blocked" | "waiting" | "failed"; detail: string };
export type AgentResult = { steps: AgentStep[]; outcome: string; tx?: Hex; shopId?: string; orderId?: Hex; requestId?: string; error?: string };
export interface SavedIntent { agent: Address; shopId: string; orderId: Hex; amount: string; deadline: string; signature: Hex; digest: Hex }
export interface SavedRun { claim?: string; intent?: SavedIntent; tx?: Hex; result?: AgentResult }
export const fingerprint = (value: unknown) => createHash("sha256").update(JSON.stringify(value)).digest("hex");
export function claimRun(key: string, hash: string, now = Date.now()): { state: "claimed" | "busy" | "conflict" | "done"; run: SavedRun } {
  return atomic(() => {
    const row = db().prepare("SELECT fingerprint,body,lease FROM runs WHERE key=?").get(key) as { fingerprint: string; body: string; lease: number } | undefined;
    if (row && row.fingerprint !== hash) return { state: "conflict", run: {} };
    const run: SavedRun = row ? JSON.parse(row.body) : {};
    if (run.result && run.result.outcome !== "approval") return { state: "done", run };
    if (row && row.lease > now) return { state: "busy", run };
    // Owner approvals are re-read so a later retry sees paid/declined instead of stale waiting state.
    delete run.result;
    run.claim = randomUUID();
    db().prepare("INSERT INTO runs VALUES (?,?,?,?) ON CONFLICT(key) DO UPDATE SET lease=excluded.lease,body=excluded.body").run(key, hash, JSON.stringify(run), now + 300_000);
    return { state: "claimed", run };
  });
}
export function saveRun(key: string, run: SavedRun, release = false) {
  const result = db().prepare("UPDATE runs SET body=?,lease=? WHERE key=? AND json_extract(body, '$.claim')=?").run(JSON.stringify(run), release ? 0 : Date.now() + 300_000, key, run.claim ?? "");
  if (result.changes !== 1) throw new Error("This request is now handled by another worker. Retry to check its status.");
}
