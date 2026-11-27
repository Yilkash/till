"use client";

import { Lock, ReceiptText } from "lucide-react";
import { useState } from "react";
import { useShops } from "@/lib/shops";

type Result = { outcome: string; message: string; tx: string | null };

export function BillForm({ token, chainId }: { token: string; chainId: number }) {
  const { shops } = useShops();
  const open = shops.filter((s) => s.active);
  const [invoiceId, setInvoiceId] = useState("");
  const [shopId, setShopId] = useState("");
  const [amount, setAmount] = useState("");
  const [note, setNote] = useState("");
  const [sending, setSending] = useState(false);
  const [result, setResult] = useState<Result | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function send() {
    setSending(true);
    setError(null);
    try {
      const res = await fetch(`/api/inbox/${token}`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ invoiceId, shopId, shopName: open.find((s) => s.id.toString() === shopId)?.name ?? "", amount, note }),
      });
      const body = (await res.json()) as Result & { error?: string };
      if (!res.ok) throw new Error(body.error ?? "Couldn't send the bill.");
      setResult(body);
    } catch (e) {
      setError(`${(e as Error).message} Retry using the same invoice number to check its result.`);
    } finally {
      setSending(false);
    }
  }

  if (result) {
    const good = result.outcome === "paid";
    return (
      <main className="shell">
        <div className="card stack pay-card">
          <div className={good ? "paid-mark" : "paid-mark wait"}>{good ? "✓" : "…"}</div>
          <h1 style={{ fontSize: 24 }}>{good ? "Paid" : "Bill received"}</h1>
          <p className="lede" style={{ margin: "0 auto" }}>{result.message}</p>
          {error && <p role="alert" className="notice bad">{error}</p>}
          {result.tx && chainId === 44005 && (
            <a href={`https://explorer-test.qday.info/tx/${result.tx}`} target="_blank" rel="noreferrer">
              Proof
            </a>
          )}
          {(result.outcome === "pending" || result.outcome === "approval") && <button type="button" className="btn" disabled={sending} onClick={() => void send()}>{sending ? "Checking…" : "Check this invoice"}</button>}
          <button
            disabled={result.outcome === "pending"}
            type="button"
            className="btn ghost"
            onClick={() => {
              setResult(null);
              setAmount("");
              setInvoiceId("");
              setNote("");
            }}
          >
            Send another bill
          </button>
        </div>
      </main>
    );
  }

  return (
    <main className="shell">
      <div className="card stack pay-card" style={{ textAlign: "left" }}>
        <div>
          <span className="bill-badge">
            <ReceiptText size={14} aria-hidden /> Supplier invoice · AI agent payment
          </span>
          <h1 style={{ fontSize: 26 }}>Send a bill</h1>
          <p className="lede">The shop&apos;s AI agent pays bills from registered suppliers automatically, within limits the owner sets.</p>
        </div>
        <label className="field">
          <span>Your shop on Till</span>
          <select className="field-input" value={shopId} onChange={(e) => setShopId(e.target.value)}>
            <option value="">Choose your shop</option>
            {open.map((s) => (
              <option key={s.id.toString()} value={s.id.toString()}>
                {s.name}
              </option>
            ))}
          </select>
        </label>
        <label className="field"><span>Invoice number</span><input className="field-input" value={invoiceId} maxLength={100} onChange={(e) => setInvoiceId(e.target.value)} placeholder="e.g. INV-114" /><span className="fine">Use the same number when retrying this bill.</span></label>
        <label className="field">
          <span>Amount</span>
          <span className="money-input">
            <input inputMode="decimal" placeholder="0.00" value={amount} onChange={(e) => setAmount(e.target.value.replace(/[^\d.]/g, ""))} />
          </span>
        </label>
        <label className="field">
          <span>What it&apos;s for</span>
          <textarea className="task-box" style={{ minHeight: 90 }} maxLength={600} placeholder="e.g. 20 pairs of laces, invoice #114" value={note} onChange={(e) => setNote(e.target.value)} />
        </label>
        <button type="button" className="btn big block" disabled={sending || !invoiceId.trim() || !shopId || !(Number(amount) > 0)} onClick={() => void send()}>
          {sending ? "Sending…" : "Send bill"}
        </button>
        {error && (
          <p className="notice bad" role="alert">
            {error}
          </p>
        )}
        <p className="bill-trust">
          <Lock size={13} aria-hidden /> Payments only ever go to your shop&apos;s registered account.
        </p>
      </div>
    </main>
  );
}
