import { NextResponse } from "next/server";
import { runAgentTask } from "@/lib/agentRun";
import { authFailure, requireOwner } from "@/lib/ownerAuth";
import { defaultNetwork } from "@/lib/env";
import { clientIp, reserveLimits } from "@/lib/limits";
export const runtime = "nodejs";
export async function POST(req: Request) {
  try {
    const b = await req.json();
    if (!b || typeof b !== "object" || typeof b.vault !== "string" || typeof b.task !== "string" || typeof b.requestId !== "string") return NextResponse.json({ error: "Invalid task request." }, { status: 400 });
    const chainId = b.chainId === undefined ? defaultNetwork.chain.id : Number(b.chainId);
    await requireOwner(req, chainId, b.vault);
    if (!reserveLimits([{ key: `agent:${clientIp(req)}`, max: 20, window: 60_000 }, { key: `agent:${chainId}:${b.vault.toLowerCase()}`, max: 10, window: 60_000 }])) return NextResponse.json({ error: "Too many agent runs. Wait a minute." }, { status: 429 });
    const r = await runAgentTask({ chainId, vault: b.vault, task: b.task, requestId: b.requestId, source: "console" });
    return NextResponse.json(r.body, { status: r.status });
  } catch (e) { return authFailure(e); }
}
