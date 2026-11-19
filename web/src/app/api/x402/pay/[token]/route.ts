import { NextResponse } from "next/server";
import { networkByChainId } from "@/lib/env";
import { readOrder } from "@/lib/orders";
import { X402_VERSION } from "@/lib/x402";
import { x402Respond } from "@/lib/x402Route";

/**
 * GET /api/x402/pay/{token}: the same order the cashier rang up (the QR code), payable by an AI agent
 * over x402. Without X-PAYMENT: 402 + what to sign. With it: Till settles it and returns the receipt.
 */
export const runtime = "nodejs";

export async function GET(req: Request, ctx: { params: Promise<{ token: string }> }) {
  const { token } = await ctx.params;
  const read = readOrder(token);
  if ("error" in read) return NextResponse.json({ x402Version: X402_VERSION, error: read.error }, { status: 404 });
  const net = networkByChainId(read.order.chainId);
  if (!net?.till || !net.registry) return NextResponse.json({ x402Version: X402_VERSION, error: "Till isn't set up on this network." }, { status: 400 });
  return x402Respond(req, net, read.order, req.url);
}
