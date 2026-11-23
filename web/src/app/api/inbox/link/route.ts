import { NextResponse } from "next/server";
import type { Address } from "viem";
import { authFailure, requireOwner } from "@/lib/ownerAuth";
import { inboxToken, revokeInboxToken } from "@/lib/inbox";
export const runtime = "nodejs";

export async function GET(req: Request) {
  try {
    const u = new URL(req.url);
    const chainId = Number(u.searchParams.get("chainId"));
    const vault = u.searchParams.get("vault") ?? "";
    const owner = await requireOwner(req, chainId, vault);
    return NextResponse.json({ token: inboxToken(chainId, vault as Address, owner.address) }, { headers: { "Cache-Control": "no-store" } });
  } catch (e) { return authFailure(e); }
}
export async function POST(req: Request) {
  try {
    const { chainId, vault } = await req.json();
    const owner = await requireOwner(req, chainId, vault);
    return NextResponse.json({ token: inboxToken(chainId, vault, owner.address, true) });
  } catch (e) { return authFailure(e); }
}
export async function DELETE(req: Request) {
  try {
    const { chainId, vault } = await req.json();
    await requireOwner(req, chainId, vault);
    revokeInboxToken(chainId, vault);
    return NextResponse.json({ ok: true });
  } catch (e) { return authFailure(e); }
}
