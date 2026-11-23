"use client";
export function CardFunding({ mode, amount, setAmount, busy, close, submit }: { mode: "add" | "take" | null; amount: string; setAmount: (v: string) => void; busy: string | null; close: () => void; submit: () => void }) {
  if (!mode) return null;
  return <div className="card money-row">
    <span className="money-input"><input className="field-input" inputMode="decimal" aria-label="Amount" autoFocus value={amount} onChange={(e) => setAmount(e.target.value.replace(/[^\d.]/g, ""))} /></span>
    <button type="button" className="btn" disabled={Boolean(busy) || !/^\d+(\.\d{1,6})?$/.test(amount) || !(Number(amount) > 0)} onClick={submit}>{busy === "fund" ? "Adding…" : busy === "withdraw" ? "Taking back…" : mode === "add" ? "Add to card" : "Take back"}</button>
    <button type="button" className="btn ghost" disabled={Boolean(busy)} onClick={close}>Cancel</button>
  </div>;
}
