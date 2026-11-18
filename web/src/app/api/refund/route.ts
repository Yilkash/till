import { NextResponse } from "next/server";
import {
  BaseError,
  ContractFunctionRevertedError,
  createPublicClient,
  createWalletClient,
  http,
  isHex,
  parseSignature,
  type Hex,
} from "viem";
import { nonceManager, privateKeyToAccount, type PrivateKeyAccount } from "viem/accounts";
import { isAnvilAccount, tillAbi } from "@aevum-kit/aevum";
import { defaultNetwork, networkByChainId } from "@/lib/env";

/**
 * POST /api/refund { chainId, shopId, orderId, amount, validAfter, validBefore, signature }
 * One-tap refunds: the shop's payout wallet signs an EIP-3009 authorization (no gas), and this
 * server submits Till.refundWithAuthorization. The contract decides everything that matters: the
 * money can only go back to the wallet that paid, never more than was paid, and the signature only
 * works for this order's next refund.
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

let cached: PrivateKeyAccount | null | undefined;
function relayer(): PrivateKeyAccount | undefined {
  if (cached === undefined) {
    const raw = process.env.RELAYER_PRIVATE_KEY?.trim();
    const key = (raw?.startsWith("0x") ? raw : `0x${raw ?? ""}`) as Hex;
    cached = raw && isHex(key) && key.length === 66 ? privateKeyToAccount(key, { nonceManager }) : null;
  }
  return cached ?? undefined;
}

const usd = (v: unknown) => `$${(Number(v) / 1e6).toFixed(2)}`;

function reason(e: unknown): string {
  if (e instanceof BaseError) {
    const revert = e.walk((x) => x instanceof ContractFunctionRevertedError);
    if (revert instanceof ContractFunctionRevertedError) {
      const n = revert.data?.errorName;
      if (n === "RefundTooLarge") return `That's more than is left to refund (${usd(revert.data?.args?.[0])}).`;
      if (n === "NotPaid") return "This order hasn't been paid.";
      if (n === "ZeroAmount") return "Enter an amount to refund.";
      if (/balance/i.test(revert.reason ?? "")) return "The shop's wallet doesn't have enough to refund that.";
      if (/authorization|signature|invalid/i.test(revert.reason ?? "")) return "The refund signature isn't valid. Try again.";
      if (n) return n;
      if (revert.reason) return revert.reason;
    }
    if (/balance/i.test(e.message)) return "The shop's wallet doesn't have enough to refund that.";
    return e.shortMessage;
  }
  return (e as Error).message;
}

export async function POST(req: Request) {
  const ip = req.headers.get("x-forwarded-for")?.split(",").at(-1)?.trim() ?? "local";
  if (limited(ip)) return NextResponse.json({ error: "Too many refunds at once. Wait a minute." }, { status: 429 });
  let b: Record<string, unknown>;
  try {
    b = await req.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON." }, { status: 400 });
  }
  const net = b.chainId === undefined ? defaultNetwork : networkByChainId(Number(b.chainId));
  if (!net?.till) return NextResponse.json({ error: "Till isn't set up on this network." }, { status: 400 });
  const ok =
    typeof b.shopId === "string" && /^\d{1,20}$/.test(b.shopId) &&
    typeof b.orderId === "string" && isHex(b.orderId) && b.orderId.length === 66 &&
    typeof b.amount === "string" && /^\d{1,20}$/.test(b.amount) &&
    typeof b.validAfter === "string" && /^\d{1,20}$/.test(b.validAfter) &&
    typeof b.validBefore === "string" && /^\d{1,20}$/.test(b.validBefore) &&
    typeof b.signature === "string" && isHex(b.signature);
  if (!ok) return NextResponse.json({ error: "Bad refund request." }, { status: 400 });
  const account = relayer();
  if (!account || (isAnvilAccount(account.address) && net.chain.id === 44005)) {
    return NextResponse.json({ error: "Refunds without gas aren't set up on this server." }, { status: 503 });
  }

  let sig;
  try {
    sig = parseSignature(b.signature as Hex);
  } catch {
    return NextResponse.json({ error: "Bad signature." }, { status: 400 });
  }
  const v = Number(sig.v ?? BigInt(27 + (sig.yParity ?? 0)));
  const call = {
    account,
    address: net.till,
    abi: tillAbi,
    functionName: "refundWithAuthorization",
    args: [BigInt(b.shopId as string), b.orderId as Hex, BigInt(b.amount as string), BigInt(b.validAfter as string), BigInt(b.validBefore as string), v, sig.r, sig.s],
  } as const;

  const client = createPublicClient({ chain: net.chain, transport: http(undefined, { retryCount: 4 }) });
  try {
    await client.simulateContract(call);
  } catch (e) {
    return NextResponse.json({ error: reason(e) }, { status: 400 });
  }
  let hash: Hex;
  try {
    const wallet = createWalletClient({ account, chain: net.chain, transport: http(undefined, { retryCount: 4 }) });
    hash = await wallet.writeContract({ ...call, type: "legacy" });
  } catch (e) {
    return NextResponse.json({ error: reason(e) }, { status: 502 });
  }
  try {
    const receipt = await client.waitForTransactionReceipt({ hash, timeout: 60_000 });
    if (receipt.status !== "success") return NextResponse.json({ error: "The refund failed on-chain." }, { status: 502 });
    return NextResponse.json({ tx: hash });
  } catch {
    // Sent, but the network didn't confirm in time. The receipt page re-reads the chain.
    return NextResponse.json({ tx: hash, pending: true });
  }
}
