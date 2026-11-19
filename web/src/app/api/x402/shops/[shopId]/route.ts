import { NextResponse } from "next/server";
import { parseUnits, type Hex } from "viem";
import { createPublicClient, http } from "viem";
import { tillAbi, TUSD8_DECIMALS } from "@aevum-kit/aevum";
import { defaultNetwork, networkByChainId } from "@/lib/env";
import { cleanNote, createOrder, readOrder } from "@/lib/orders";
import { decodePaymentHeader, X402_VERSION } from "@/lib/x402";
import { x402Respond } from "@/lib/x402Route";

/**
 * GET /api/x402/shops/{shopId}?amount=1.50&note=laces[&chainId=44005]
 * Any AI agent can buy from any Till shop over x402. The first call creates an order and answers 402
 * with what to sign; the agent retries the same URL with X-PAYMENT and Till settles it.
 */
export const runtime = "nodejs";

const MIN = 10n ** 4n; // $0.01
const MAX = 1_000n * 10n ** 6n; // $1,000 per x402 order on the testnet demo
const pending = new Map<string, { token: string; at: number }>(); // nonce -> order token

const hits = new Map<string, number[]>();
function limited(key: string, max: number): boolean {
  const now = Date.now();
  const recent = (hits.get(key) ?? []).filter((t) => now - t < 60_000);
  recent.push(now);
  hits.set(key, recent);
  return recent.length > max;
}

export async function GET(req: Request, ctx: { params: Promise<{ shopId: string }> }) {
  const { shopId } = await ctx.params;
  const url = new URL(req.url);
  const ip = req.headers.get("x-forwarded-for")?.split(",").at(-1)?.trim() ?? "local";
  if (limited(ip, 20)) return NextResponse.json({ x402Version: X402_VERSION, error: "Too many requests. Wait a minute." }, { status: 429 });
  const c = url.searchParams.get("chainId");
  const net = c ? networkByChainId(Number(c)) : defaultNetwork;
  if (!net?.till || !net.registry) return NextResponse.json({ x402Version: X402_VERSION, error: "Till isn't set up on this network." }, { status: 400 });
  if (!/^\d{1,9}$/.test(shopId) || shopId === "0") return NextResponse.json({ x402Version: X402_VERSION, error: "Unknown shop." }, { status: 404 });

  // A retry with X-PAYMENT: find the order this payment is for by its nonce.
  const payment = decodePaymentHeader(req.headers.get("x-payment"));
  if (payment) {
    const now = Date.now();
    for (const [k, v] of pending) if (now - v.at > 30 * 60_000) pending.delete(k);
    const hit = pending.get(payment.payload.authorization.nonce.toLowerCase());
    const read = hit ? readOrder(hit.token) : null;
    if (!read || "error" in read || read.order.shopId !== shopId) {
      return NextResponse.json({ x402Version: X402_VERSION, error: "Unknown or expired payment request. GET this URL without X-PAYMENT for a fresh one." }, { status: 402 });
    }
    return x402Respond(req, net, read.order, req.url, payment);
  }

  const amountText = (url.searchParams.get("amount") ?? "").trim();
  if (!/^\d{1,9}(\.\d{1,2})?$/.test(amountText)) return NextResponse.json({ x402Version: X402_VERSION, error: "Add ?amount= like 1.50" }, { status: 400 });
  const amount = parseUnits(amountText, TUSD8_DECIMALS);
  if (amount < MIN || amount > MAX) return NextResponse.json({ x402Version: X402_VERSION, error: "Amount must be between 0.01 and 1,000." }, { status: 400 });
  const { order, token } = createOrder({ chainId: net.chain.id, shopId, amount: amount.toString(), note: cleanNote(url.searchParams.get("note") ?? "") });
  try {
    const client = createPublicClient({ chain: net.chain, transport: http(undefined, { retryCount: 3 }) });
    const nonce = (await client.readContract({ address: net.till, abi: tillAbi, functionName: "paymentNonce", args: [BigInt(shopId), order.orderId] })) as Hex;
    pending.set(nonce.toLowerCase(), { token, at: Date.now() });
  } catch {
    return NextResponse.json({ x402Version: X402_VERSION, error: "Couldn't reach the chain just now." }, { status: 502 });
  }
  return x402Respond(req, net, order, req.url, null);
}
