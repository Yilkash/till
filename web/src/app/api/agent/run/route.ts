import { NextResponse } from "next/server";
import { runAgentTask } from "@/lib/agentRun";

/**
 * POST /api/agent/run { chainId, vault, task }
 * The owner gives the demo purchasing agent a task from the console. The pipeline is in lib/agentRun.
 */
export const runtime = "nodejs";

const hits = new Map<string, number[]>();
function limited(key: string, max = 10): boolean {
  const now = Date.now();
  const recent = (hits.get(key) ?? []).filter((t) => now - t < 60_000);
  recent.push(now);
  hits.set(key, recent);
  return recent.length > max;
}

export async function POST(req: Request) {
  const ip = req.headers.get("x-forwarded-for")?.split(",").at(-1)?.trim() ?? "local";
  if (limited(ip)) return NextResponse.json({ error: "Too many agent runs. Wait a minute." }, { status: 429 });
  let body: Record<string, unknown>;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON." }, { status: 400 });
  }
  const r = await runAgentTask({
    chainId: body.chainId === undefined ? undefined : Number(body.chainId),
    vault: typeof body.vault === "string" ? body.vault : "",
    task: typeof body.task === "string" ? body.task : "",
    source: "console",
  });
  return NextResponse.json(r.body, { status: r.status });
}
