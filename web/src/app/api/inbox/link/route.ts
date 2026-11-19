import { NextResponse } from "next/server";
import { isAddress, type Address } from "viem";
import { defaultNetwork, networkByChainId } from "@/lib/env";
import { inboxToken } from "@/lib/inbox";

/** GET /api/inbox/link?chainId&vault: the card's bill link token (the page builds the full URL). */
export const runtime = "nodejs";

export async function GET(req: Request) {
  const url = new URL(req.url);
  const c = url.searchParams.get("chainId");
  const net = c ? networkByChainId(Number(c)) : defaultNetwork;
  const vault = url.searchParams.get("vault");
  if (!net || !vault || !isAddress(vault)) return NextResponse.json({ error: "Pick a card." }, { status: 400 });
  return NextResponse.json({ token: inboxToken(net.chain.id, vault as Address) });
}
