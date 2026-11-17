import { NextResponse } from "next/server";
import { agentAccount } from "@/lib/agent";

/** GET /api/agent: the demo agent's address, so the owner can give it a budget in their vault. */
export const runtime = "nodejs";

export async function GET() {
  const agent = agentAccount();
  return NextResponse.json({ address: agent?.address ?? null });
}
