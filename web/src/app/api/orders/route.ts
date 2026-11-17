import { NextResponse } from "next/server";
import { createPublicClient, http, parseUnits } from "viem";
import { tillRegistryAbi, TUSD8_DECIMALS } from "@aevum-kit/aevum";
import { defaultNetwork, networkByChainId } from "@/lib/env";
import { cleanNote, createOrder } from "@/lib/orders";

/**
 * The cashier rings up an order: POST { chainId, shopId, amount: "12.50", note }.
 * Returns a signed token for the QR code. Anyone may ring up an order for any active shop: the
 * money can only ever go to that shop's registered payout address, so this can't redirect funds.
 */
export const runtime = "nodejs";

const MAX_AMOUNT = 10_000n * 10n ** 6n; // 10,000 tUSD8 per order on the testnet demo
const MIN_AMOUNT = 10n ** 4n; // 0.01 tUSD8, so nobody makes the relayer pay gas for dust
const hits = new Map<string, number[]>();

function limited(key: string, max = 30): boolean {
  const now = Date.now();
  const recent = (hits.get(key) ?? []).filter((t) => now - t < 60_000);
  recent.push(now);
  hits.set(key, recent);
  return recent.length > max;
}

const fail = (error: string, status = 400) => NextResponse.json({ error }, { status });

export async function POST(req: Request) {
  const ip = req.headers.get("x-forwarded-for")?.split(",").at(-1)?.trim() ?? "local";
  if (limited(ip)) return fail("Too many orders. Wait a minute.", 429);

  let body: Record<string, unknown>;
  try {
    body = await req.json();
  } catch {
    return fail("Invalid JSON.");
  }

  const net = body.chainId === undefined ? defaultNetwork : networkByChainId(Number(body.chainId));
  if (!net?.registry) return fail("Till isn't set up on this network.");
  if (typeof body.shopId !== "string" || !/^\d{1,20}$/.test(body.shopId) || body.shopId === "0") return fail("Pick a shop first.");
  if (typeof body.amount !== "string" || !/^\d{1,9}(\.\d{1,2})?$/.test(body.amount.trim())) return fail("Enter an amount like 12.50.");

  const amount = parseUnits(body.amount.trim(), TUSD8_DECIMALS);
  if (amount < MIN_AMOUNT) return fail("The amount must be at least 0.01.");
  if (amount > MAX_AMOUNT) return fail("The amount is too large for this demo till (max 10,000).");

  const client = createPublicClient({ chain: net.chain, transport: http() });
  try {
    const shop = await client.readContract({ address: net.registry, abi: tillRegistryAbi, functionName: "shop", args: [BigInt(body.shopId)] });
    if (!shop.active) return fail("This shop is paused. Turn it back on to take payments.");
  } catch {
    return fail("That shop doesn't exist.");
  }

  const { order, token } = createOrder({
    chainId: net.chain.id,
    shopId: body.shopId,
    amount: amount.toString(),
    note: cleanNote(body.note),
  });
  return NextResponse.json({ order, token });
}
