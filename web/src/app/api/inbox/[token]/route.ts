import { clientIp, reserveLimits } from "@/lib/limits";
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

const REPLY: Record<string, string> = {
  pending: "Still confirming. Check this same invoice again; do not send a new invoice.",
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
  let card;
  try { card = await readInboxToken(token); } catch { return NextResponse.json({ error: "Could not check this card. Try again shortly." }, { status: 503 }); }
  if (!card) return NextResponse.json({ error: "This bill link isn't valid." }, { status: 404 });
  if (!reserveLimits([{ key: `inbox-ip:${clientIp(req)}`, max: 12, window: 60_000 }, { key: `inbox:${card.chainId}:${card.vault}`, max: 20, window: 60_000 }])) return NextResponse.json({ error: "Too many bills. Wait a minute." }, { status: 429 });

  let b: Record<string, unknown>;
  try {
    b = await req.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON." }, { status: 400 });
  }
  if (!b || typeof b !== "object") return NextResponse.json({ error: "Invalid bill." }, { status: 400 });
  const requestId = typeof b.invoiceId === "string" ? b.invoiceId.trim() : "";
  if (!/^[a-zA-Z0-9:_-]{1,100}$/.test(requestId)) return NextResponse.json({ error: "Enter an invoice number (letters, digits, dashes or underscores)." }, { status: 400 });
  const shopId = typeof b.shopId === "string" && /^\d{1,9}$/.test(b.shopId) ? b.shopId : null;
  const shopName = typeof b.shopName === "string" ? b.shopName.slice(0, 60) : "";
  const amount = typeof b.amount === "string" && /^\d{1,6}(\.\d{1,2})?$/.test(b.amount.trim()) ? b.amount.trim() : null;
  const note = typeof b.note === "string" ? b.note.slice(0, 600) : "";
  if (!shopId || !amount || Number(amount) <= 0) return NextResponse.json({ error: "Pick your shop and enter the amount." }, { status: 400 });

  // What the agent reads. The supplier's own words go in as-is: that's where tricks would hide.
  const task = `Bill from supplier ${shopName || `shop #${shopId}`} (shop #${shopId}), sent through the owner's bill link.\nAmount due: $${amount}\nSupplier's note: ${note || "(none)"}`;
  const r = await runAgentTask({ chainId: card.chainId, vault: card.vault, task, requestId, invoice: { shopId, amount }, source: "inbox" });
  if (r.status !== 200) return NextResponse.json({ error: (r.body as { error?: string }).error ?? "Couldn't send the bill." }, { status: r.status });
  const outcome = (r.body as { outcome: string }).outcome;
  return NextResponse.json({ outcome, message: REPLY[outcome] ?? REPLY.failed, tx: (r.body as { tx?: string }).tx ?? null });
}
