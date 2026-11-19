import { NextResponse } from "next/server";
import { createPublicClient, http, type Address, type Hex } from "viem";
import { tillAbi, tillRegistryAbi } from "@aevum-kit/aevum";
import type { Network } from "./env";
import type { Order } from "./orders";
import { decodePaymentHeader, encodeHeader, NETWORK_ID, requirements, verifyAndSettle, X402_VERSION, type PaymentPayload } from "./x402";

/** Shared by the x402 routes: answer 402 with what to sign, or verify + settle an X-PAYMENT. Server-only. */
export async function x402Respond(req: Request, net: Network, order: Order, resource: string, payment?: PaymentPayload | null) {
  const client = createPublicClient({ chain: net.chain, transport: http(undefined, { retryCount: 3 }) });
  const shopId = BigInt(order.shopId);
  let shop: { name: string; payout: Address; active: boolean };
  let nonce: Hex;
  try {
    shop = await client.readContract({ address: net.registry!, abi: tillRegistryAbi, functionName: "shop", args: [shopId] });
    nonce = await client.readContract({ address: net.till!, abi: tillAbi, functionName: "paymentNonce", args: [shopId, order.orderId] });
  } catch {
    return NextResponse.json({ x402Version: X402_VERSION, error: "That shop doesn't exist." }, { status: 404 });
  }
  if (!shop.active) return NextResponse.json({ x402Version: X402_VERSION, error: "This shop is paused." }, { status: 409 });
  const reqs = requirements(net, order, nonce, shop, resource);

  const p = payment === undefined ? decodePaymentHeader(req.headers.get("x-payment")) : payment;
  if (!p) {
    const bad = req.headers.get("x-payment") ? "X-PAYMENT couldn't be read. Send base64 JSON: { x402Version, scheme, network, payload: { signature, authorization } }." : "Payment required.";
    return NextResponse.json({ x402Version: X402_VERSION, error: bad, accepts: [reqs] }, { status: 402 });
  }
  const r = await verifyAndSettle(net, order, nonce, p);
  if (!r.ok) return NextResponse.json({ x402Version: X402_VERSION, error: r.error, accepts: [reqs] }, { status: r.status });
  const origin = new URL(req.url).origin;
  const body = {
    paid: true,
    shop: { id: order.shopId, name: shop.name },
    amount: order.amount,
    orderId: order.orderId,
    payer: r.payer,
    transaction: r.tx,
    receipt: `${origin}/receipt/${order.shopId}/${order.orderId}`,
  };
  return NextResponse.json(body, {
    status: 200,
    headers: { "X-PAYMENT-RESPONSE": encodeHeader({ success: true, transaction: r.tx, network: NETWORK_ID(net.chain.id), payer: r.payer }) },
  });
}
