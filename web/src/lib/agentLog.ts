import { createHash } from "node:crypto";
import { appendFileSync, existsSync, mkdirSync, readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";

/**
 * Server-side record of every task given to an AI agent: paid, waiting, refused, blocked as a scam,
 * not understood, failed. Blocked attempts never reach the chain, so this log is where the owner
 * (and a judge) can see the guardrails working. One JSON line per task, appended, never rewritten.
 * Server-only.
 */
export interface AgentTask {
  at: number;
  chainId: number;
  vault: string;
  key: string;
  task: string;
  outcome: string;
  reason: string;
  tx?: string;
  shopId?: string;
  orderId?: string;
  source?: "console" | "inbox";
}

const FILE = resolve(process.env.AGENT_LOG_FILE ?? ".data/agent-log.jsonl");
let cache: AgentTask[] | null = null;

function load(): AgentTask[] {
  if (cache) return cache;
  cache = [];
  if (existsSync(FILE)) {
    for (const line of readFileSync(FILE, "utf8").split("\n")) {
      if (!line.trim()) continue;
      try {
        cache.push(JSON.parse(line) as AgentTask);
      } catch {
        // A torn last line from a crash: skip it.
      }
    }
  }
  return cache;
}

export function recordTask(entry: AgentTask) {
  load().push(entry);
  try {
    mkdirSync(dirname(FILE), { recursive: true });
    appendFileSync(FILE, JSON.stringify(entry) + "\n");
  } catch (e) {
    console.error("[agent-log] couldn't write", e);
  }
}

export function tasksFor(chainId: number, vault: string): AgentTask[] {
  const v = vault.toLowerCase();
  return load().filter((t) => t.chainId === chainId && t.vault === v);
}

/** The same order to the same card: lower-cased, spaces collapsed. */
export function taskKey(chainId: number, vault: string, task: string): string {
  const norm = task.toLowerCase().replace(/\s+/g, " ").trim();
  return createHash("sha256").update(`${chainId}|${vault.toLowerCase()}|${norm}`).digest("hex").slice(0, 32);
}

/** A recent task with the same key that went through (paid, or waiting for the owner's OK). */
export function recentDuplicate(key: string, withinMs: number): AgentTask | undefined {
  const since = Date.now() - withinMs;
  return [...load()].reverse().find((t) => t.key === key && t.at >= since && (t.outcome === "paid" || t.outcome === "approval"));
}
