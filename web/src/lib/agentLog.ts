import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { atomic, db } from "./store";
export interface AgentTask {
  at: number; chainId: number; vault: string; key: string; task: string; outcome: string;
  reason: string; tx?: string; shopId?: string; orderId?: string; source?: "console" | "inbox";
}
function migrate() {
  const file = resolve(/* turbopackIgnore: true */ process.env.AGENT_LOG_FILE ?? ".data/agent-log.jsonl");
  atomic(() => {
    if (db().prepare("SELECT name FROM migrations WHERE name=?").get(file)) return;
    if (existsSync(/* turbopackIgnore: true */ file)) for (const line of readFileSync(/* turbopackIgnore: true */ file, "utf8").split("\n")) {
      if (!line.trim()) continue;
      let t: AgentTask;
      try { t = JSON.parse(line); } catch { continue; }
      if (Number.isInteger(t.chainId) && typeof t.vault === "string") insert(t);
    }
    db().prepare("INSERT INTO migrations VALUES (?)").run(file);
  });
}
function insert(entry: AgentTask) {
  db().prepare("INSERT INTO tasks(chain,vault,body) VALUES (?,?,?)").run(entry.chainId, entry.vault.toLowerCase(), JSON.stringify(entry));
}
export function recordTask(entry: AgentTask) { migrate(); insert(entry); }
export function tasksFor(chainId: number, vault: string): AgentTask[] {
  migrate();
  return (db().prepare("SELECT body FROM tasks WHERE chain=? AND vault=? ORDER BY id DESC LIMIT 100").all(chainId, vault.toLowerCase()) as { body: string }[]).map((r) => JSON.parse(r.body));
}
export function taskKey(chainId: number, vault: string, task: string): string {
  return createHash("sha256").update(`${chainId}|${vault.toLowerCase()}|${task.toLowerCase().replace(/\s+/g, " ").trim()}`).digest("hex");
}
