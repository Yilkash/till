import { clientIp, reserveLimits, releaseLimit } from "@/lib/limits";
import { NextResponse } from "next/server";
import { createPublicClient, createWalletClient, http, isAddress, isHex, parseEther, type Address, type Hex } from "viem";
import { nonceManager, privateKeyToAccount, type PrivateKeyAccount } from "viem/accounts";
import { isAnvilAccount } from "@aevum-kit/aevum";
import { defaultNetwork, networkByChainId } from "@/lib/env";

/**
 * POST /api/gas { chainId, address }
 * Sends a little test gas (tQDAY) to a wallet that has almost none, so people who log in with
 * Google or email can use Till without a faucet. Testnet only, small, and rate-limited:
 * one top-up per wallet per day, a few per IP per hour, and a daily total cap.
 */
export const runtime = "nodejs";

const DRIP = parseEther("0.02");
const LOW = parseEther("0.003");
const DAILY_CAP = 100;

let cached: PrivateKeyAccount | null | undefined;
function sender(): PrivateKeyAccount | undefined {
  if (cached === undefined) {
    const raw = process.env.RELAYER_PRIVATE_KEY?.trim();
    const key = (raw?.startsWith("0x") ? raw : `0x${raw ?? ""}`) as Hex;
    cached = raw && isHex(key) && key.length === 66 ? privateKeyToAccount(key, { nonceManager }) : null;
  }
  return cached ?? undefined;
}

export async function POST(req: Request) {
  let body: Record<string, unknown>;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON." }, { status: 400 });
  }
  if (!body || typeof body !== "object") return NextResponse.json({ error: "Invalid request." }, { status: 400 });
  const net = body.chainId === undefined ? defaultNetwork : networkByChainId(Number(body.chainId));
  if (!net || net.chain.id !== 44005) return NextResponse.json({ sent: false, reason: "Gas top-ups are only for the QDay testnet." });
  if (typeof body.address !== "string" || !isAddress(body.address)) return NextResponse.json({ error: "Bad address." }, { status: 400 });
  const address = body.address as Address;

  const account = sender();
  if (!account || isAnvilAccount(account.address)) return NextResponse.json({ sent: false, reason: "Top-ups aren't set up on this server." });

  // Reserve all quotas together before awaiting RPC, including the per-wallet slot.
  const reservation = reserveLimits([
    { key: `gas:wallet:${address.toLowerCase()}`, max: 1, window: 86_400_000 },
    { key: `gas:ip:${clientIp(req)}`, max: 5, window: 3_600_000 },
    { key: "gas:global", max: DAILY_CAP, window: 86_400_000 },
  ]);
  if (!reservation) return NextResponse.json({ sent: false, reason: "Top-up limit reached. Try later." });
  const client = createPublicClient({ chain: net.chain, transport: http() });
  try {
    if ((await client.getBalance({ address })) >= LOW) {
      releaseLimit(reservation);
      return NextResponse.json({ sent: false, reason: "This wallet has enough gas." });
    }
  } catch {
    releaseLimit(reservation);
    return NextResponse.json({ sent: false, reason: "Couldn't check the wallet balance. Try later." }, { status: 502 });
  }
  try {
    const wallet = createWalletClient({ account, chain: net.chain, transport: http() });
    const hash = await wallet.sendTransaction({ to: address, value: DRIP, type: "legacy" });
    return NextResponse.json({ sent: true, tx: hash });
  } catch (e) {
    // A send timeout may still have broadcast the transaction. Retain the reservation.
    console.error("[gas] top-up failed", e);
    return NextResponse.json({ sent: false, reason: "Gas submission could not be confirmed. Check your balance before retrying." }, { status: 502 });
  }
}
