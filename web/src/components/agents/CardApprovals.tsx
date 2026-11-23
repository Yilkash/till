"use client";
import { money, orderLabel } from "@/lib/money";
export function CardApprovals({ pending, busy, shopName, decide }: { pending: { id: bigint; r?: { amount: bigint; shopId: bigint; orderId: string } }[]; busy: string | null; shopName: (id: bigint) => string; decide: (id: bigint, approve: boolean) => void }) {
  if (!pending.length) return null;
  return <div className="card stack"><h2>Waiting for your OK</h2>{pending.map(({ id, r }) => r && <div key={id.toString()} className="shop-row"><div className="row-between">
    <span><strong>${money(r.amount)}</strong> to {shopName(r.shopId)}<span className="fine"> · {orderLabel(r.orderId)}</span></span>
    <span style={{ display: "flex", gap: 8 }}><button className="btn small" disabled={Boolean(busy)} onClick={() => decide(id, true)}>{busy === `ok-${id}` ? "Paying…" : "Approve"}</button><button className="btn small ghost" disabled={Boolean(busy)} onClick={() => decide(id, false)}>Decline</button></span>
  </div></div>)}</div>;
}
