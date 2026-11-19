import { NextResponse } from "next/server";
import { runAgentTask } from "@/lib/agentRun";
import { readInboxToken } from "@/lib/inbox";

/**
 * POST /api/inbox/{token} { shopId, shopName, amount, note }
 * A supplier sends a bill through the owner's bill link. Nobody presses anything after this: the
 * agent reads it, checks it for scams, and the spending card's on-chain rules decide.
 * The supplier gets a short answer; the owner sees the full trail in Activity.
 */
export const runtime = "nodejs";

const hits = new Map<string, number[]>();
function limited(key: string, max: number): boolean {
  const now = Date.now();
  const recent = (hits.get(key) ?? []).filter((t) => now - t < 60_000);
  recent.push(now);
  hits.set(key, recent);
  return recent.length > max;
}

const REPLY: Record<string, string> = {
  paid: "Paid. The money is on its way to your shop.",
  approval: "Received. It's waiting for the owner's approval.",
  duplicate: "This bill was already received. It won't be paid twice.",
  blocked: "Not paid. The owner's agent flagged this bill for review.",
  review: "Received. The owner will look at it before paying.",
  refused: "Not paid automatically. It's outside what the owner allows their agent to pay.",
  unclear: "We couldn't read this bill. Check the amount and try again.",
  failed: "Something went wrong. Try again in a minute.",
};

export async function POST(req: Request, ctx: { params: Promise<{ token: string }> }) {
  const { token } = await ctx.params;
  const card = readInboxToken(token);
  if (!card) return NextResponse.json({ error: "This bill link isn't valid." }, { status: 404 });
  const ip = req.headers.get("x-forwarded-for")?.split(",").at(-1)?.trim() ?? "local";
  if (limited(`ip:${ip}`, 6) || limited(`card:${card.vault}`, 20)) return NextResponse.json({ error: "Too many bills at once. Wait a minute." }, { status: 429 });

  let b: Record<string, unknown>;
  try {
    b = await req.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON." }, { status: 400 });
  }
  const shopId = typeof b.shopId === "string" && /^\d{1,9}$/.test(b.shopId) ? b.shopId : null;
  const shopName = typeof b.shopName === "string" ? b.shopName.slice(0, 60) : "";
  const amount = typeof b.amount === "string" && /^\d{1,6}(\.\d{1,2})?$/.test(b.amount.trim()) ? b.amount.trim() : null;
  const note = typeof b.note === "string" ? b.note.slice(0, 600) : "";
  if (!shopId || !amount || Number(amount) <= 0) return NextResponse.json({ error: "Pick your shop and enter the amount." }, { status: 400 });

  // What the agent reads. The supplier's own words go in as-is: that's where tricks would hide.
  const task = `Bill from supplier ${shopName || `shop #${shopId}`} (shop #${shopId}), sent through the owner's bill link.\nAmount due: $${amount}\nSupplier's note: ${note || "(none)"}`;
  const r = await runAgentTask({ chainId: card.chainId, vault: card.vault, task, source: "inbox" });
  if (r.status !== 200) return NextResponse.json({ error: (r.body as { error?: string }).error ?? "Couldn't send the bill." }, { status: r.status });
  const outcome = (r.body as { outcome: string }).outcome;
  return NextResponse.json({ outcome, message: REPLY[outcome] ?? REPLY.failed, tx: (r.body as { tx?: string }).tx ?? null });
}
