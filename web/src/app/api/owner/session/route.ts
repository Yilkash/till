import { NextResponse } from "next/server";
import { isAddress, isHex } from "viem";
import { authFailure, challenge, completeChallenge, requireOwner, sameOrigin, SESSION_COOKIE, vaultOwner } from "@/lib/ownerAuth";
import { clientIp, reserveLimits } from "@/lib/limits";
export const runtime = "nodejs";
export async function GET(req: Request) {
  try {
    const u = new URL(req.url);
    const session = await requireOwner(req, Number(u.searchParams.get("chainId")), u.searchParams.get("vault") ?? "");
    return NextResponse.json({ address: session.address }, { headers: { "Cache-Control": "no-store" } });
  } catch (e) { return authFailure(e); }
}
export async function POST(req: Request) {
  try {
    const origin = sameOrigin(req);
    if (!reserveLimits([{ key: `auth:${clientIp(req)}`, max: 30, window: 60_000 }])) return NextResponse.json({ error: "Too many attempts. Try in a minute." }, { status: 429 });
    const b = await req.json();
    if (!b || typeof b !== "object") return NextResponse.json({ error: "Invalid request." }, { status: 400 });
    if (typeof b.nonce === "string" && b.nonce.length === 48 && typeof b.signature === "string" && isHex(b.signature)) {
      const token = await completeChallenge(b.nonce, b.signature, origin);
      const res = NextResponse.json({ ok: true });
      res.cookies.set(SESSION_COOKIE, token, { httpOnly: true, secure: new URL(origin).protocol === "https:", sameSite: "strict", path: "/", maxAge: 3600 });
      return res;
    }
    if (!isAddress(b.address ?? "") || !isAddress(b.vault ?? "") || !Number.isInteger(b.chainId)) return NextResponse.json({ error: "Invalid card or wallet." }, { status: 400 });
    if ((await vaultOwner(b.chainId, b.vault)).toLowerCase() !== b.address.toLowerCase()) return NextResponse.json({ error: "Only the card owner can verify." }, { status: 403 });
    return NextResponse.json(challenge(origin, b.address, b.chainId, b.vault));
  } catch (e) { return authFailure(e); }
}
export async function DELETE(req: Request) {
  try {
    sameOrigin(req);
    const res = NextResponse.json({ ok: true });
    res.cookies.set(SESSION_COOKIE, "", { httpOnly: true, sameSite: "strict", path: "/", maxAge: 0 });
    return res;
  } catch (e) { return authFailure(e); }
}
