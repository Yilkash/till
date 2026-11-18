"use client";

import { LoginButton } from "@/components/LoginButton";
import { tillAbi, txUrl } from "@aevum-kit/aevum";
import Link from "next/link";
import QRCode from "qrcode";
import { useEffect, useRef, useState } from "react";
import type { Hash, Hex } from "viem";
import { useAccount, usePublicClient, useReadContract } from "wagmi";
import { money, orderLabel, short, timeOf } from "@/lib/money";
import { useNetwork } from "@/lib/network";
import { useSelectedShop, useShops } from "@/lib/shops";
import { playPaid } from "@/lib/sound";

interface Sale {
  orderId: Hex;
  shopId: string;
  amount: string;
  note: string;
  payer?: string;
  paidAt?: number;
  tx?: Hash;
  byAgent?: boolean;
}

const KEYS = ["1", "2", "3", "4", "5", "6", "7", "8", "9", ".", "0", "⌫"];

export default function TillPage() {
  const { net } = useNetwork();
  const client = usePublicClient({ chainId: net.chain.id });
  const { isConnected } = useAccount();
  const { mine, isLoading } = useShops();
  const { selected, select } = useSelectedShop(mine);

  const [amount, setAmount] = useState("");
  const [note, setNote] = useState("");
  const [current, setCurrent] = useState<{ sale: Sale; link: string; qr: string } | null>(null);
  const [paid, setPaid] = useState<Sale | null>(null);
  const [history, setHistory] = useState<Sale[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const chimed = useRef<string | null>(null);

  function press(key: string) {
    setError(null);
    if (key === "⌫") return setAmount((a) => a.slice(0, -1));
    if (key === "." && (amount.includes(".") || amount === "")) return;
    const next = amount + key;
    if (!/^\d{0,7}(\.\d{0,2})?$/.test(next)) return;
    setAmount(next.replace(/^0+(?=\d)/, ""));
  }

  async function charge() {
    if (!selected || !amount) return;
    setCreating(true);
    setError(null);
    try {
      const res = await fetch("/api/orders", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ chainId: net.chain.id, shopId: selected.id.toString(), amount, note }),
      });
      const data = (await res.json()) as { token?: string; order?: { orderId: Hex; shopId: string; amount: string; note: string }; error?: string };
      if (!res.ok || !data.token || !data.order) throw new Error(data.error ?? "Couldn't start the sale.");
      const link = `${window.location.origin}/pay/${data.token}`;
      const qr = await QRCode.toDataURL(link, { margin: 1, width: 320, errorCorrectionLevel: "M" });
      setCurrent({ sale: { orderId: data.order.orderId, shopId: data.order.shopId, amount: data.order.amount, note: data.order.note }, link, qr });
      setPaid(null);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setCreating(false);
    }
  }

  // Watch the chain for this order. "Paid" only shows once Till has recorded it on Aevum.
  const payment = useReadContract({
    address: net.till,
    abi: tillAbi,
    functionName: "paymentOf",
    args: current ? [BigInt(current.sale.shopId), current.sale.orderId] : undefined,
    chainId: net.chain.id,
    query: { enabled: Boolean(current && net.till && !paid), refetchInterval: 2000 },
  });

  useEffect(() => {
    const p = payment.data;
    if (!current || !p || p.payer === "0x0000000000000000000000000000000000000000") return;
    if (chimed.current === current.sale.orderId) return;
    chimed.current = current.sale.orderId;
    playPaid();
    const done: Sale = { ...current.sale, payer: p.payer, paidAt: Number(p.paidAt) };
    setPaid(done);
    setHistory((h) => [done, ...h].slice(0, 20));
    // Find the transaction, for the explorer link, and whether an AI agent's vault paid.
    void (async () => {
      if (!client || !net.till) return;
      try {
        const latest = await client.getBlockNumber();
        const logs = await client.getContractEvents({
          address: net.till!,
          abi: tillAbi,
          eventName: "Paid",
          args: { shopId: BigInt(done.shopId), orderId: done.orderId },
          fromBlock: latest > 900n ? latest - 900n : 0n,
          toBlock: latest,
        });
        const code = await client.getCode({ address: p.payer });
        const enriched = { ...done, tx: logs[0]?.transactionHash ?? undefined, byAgent: Boolean(code && code !== "0x") };
        setPaid(enriched);
        setHistory((h) => h.map((s) => (s.orderId === done.orderId ? enriched : s)));
      } catch {
        // The receipt link still works without these.
      }
    })();
  }, [payment.data, current, client, net.till]);

  function newSale() {
    setCurrent(null);
    setPaid(null);
    setAmount("");
    setNote("");
    setError(null);
  }

  if (!isConnected) {
    return (
      <main className="shell">
        <div className="card stack" style={{ maxWidth: 520, margin: "48px auto" }}>
          <h1>Open the till</h1>
          <p className="lede">Log in with the account you registered your shop with, or a cashier account the owner added.</p>
          <LoginButton big />
        </div>
      </main>
    );
  }
  if (!isLoading && mine.length === 0) {
    return (
      <main className="shell">
        <div className="card stack" style={{ maxWidth: 520, margin: "48px auto" }}>
          <h1>No shop yet</h1>
          <p className="lede">Register your shop first. It takes one step.</p>
          <Link className="btn big block" href="/shops">
            Register a shop
          </Link>
        </div>
      </main>
    );
  }

  return (
    <main className="shell">
      <div className="page-head">
        <div>
          <p className="eyebrow">Till</p>
          <h1>{selected?.name ?? "…"}</h1>
        </div>
        {mine.length > 1 && (
          <select className="inline-input" style={{ flex: "0 1 260px" }} value={selected?.id.toString()} onChange={(e) => select(e.target.value)} aria-label="Shop">
            {mine.map((s) => (
              <option key={s.id.toString()} value={s.id.toString()}>
                {s.name}
              </option>
            ))}
          </select>
        )}
      </div>

      <div className="row">
        <section className="card stack till" style={{ flex: "1 1 360px" }} aria-label="Ring up a sale">
          {!current ? (
            <>
              <div className="till-amount" aria-live="polite">
                <span className="till-currency">$</span>
                {amount || "0"}
              </div>
              <input className="field-input" placeholder="What's it for? (optional)" maxLength={80} value={note} onChange={(e) => setNote(e.target.value)} />
              <div className="keypad">
                {KEYS.map((k) => (
                  <button key={k} type="button" onClick={() => press(k)} aria-label={k === "⌫" ? "Delete" : k}>
                    {k}
                  </button>
                ))}
              </div>
              <button type="button" className="btn big block" disabled={!amount || Number(amount) <= 0 || creating || !selected?.active} onClick={charge}>
                {creating ? "Starting…" : !selected?.active ? "Shop is paused" : `Charge ${amount ? `$${amount}` : ""}`}
              </button>
            </>
          ) : paid ? (
            <div className="paid stack" role="status">
              <div className="paid-mark">✓</div>
              <h2>Paid</h2>
              <div className="till-amount">${money(paid.amount)}</div>
              <p className="lede">
                {paid.note ? `${paid.note} · ` : ""}
                {paid.byAgent ? "Paid by an AI agent" : "Paid by a customer"} {paid.payer ? `(${short(paid.payer)})` : ""}
              </p>
              <div className="row" style={{ justifyContent: "center", gap: 16 }}>
                <Link href={`/receipt/${paid.shopId}/${paid.orderId}`}>Receipt</Link>
                {paid.tx && net.hasExplorer && (
                  <a href={txUrl(paid.tx)} target="_blank" rel="noreferrer">
                    On the explorer
                  </a>
                )}
              </div>
              <button type="button" className="btn big block" onClick={newSale}>
                New sale
              </button>
            </div>
          ) : (
            <div className="stack" style={{ alignItems: "center", textAlign: "center" }}>
              <p className="eyebrow">Scan to pay</p>
              <div className="till-amount">${money(current.sale.amount)}</div>
              {current.sale.note && <p className="lede">{current.sale.note}</p>}
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img className="qr" src={current.qr} alt="QR code to pay" width={280} height={280} />
              <p className="waiting">Waiting for payment…</p>
              <div className="row" style={{ justifyContent: "center", gap: 12 }}>
                <button type="button" className="btn small ghost" onClick={() => void navigator.clipboard?.writeText(current.link)}>
                  Copy payment link
                </button>
                <button type="button" className="btn small ghost" onClick={newSale}>
                  Cancel
                </button>
              </div>
              <p className="fine">Order {orderLabel(current.sale.orderId)} · the link works for 30 minutes</p>
            </div>
          )}
          {error && (
            <div className="notice bad" role="alert">
              <strong>Couldn&apos;t start the sale</strong>
              <span>{error}</span>
            </div>
          )}
        </section>

        <section className="card stack" style={{ flex: "1 1 320px" }} aria-label="Today on this till">
          <div className="row-between">
            <h2>This session</h2>
            <Link href="/dashboard">All sales</Link>
          </div>
          {history.length === 0 ? (
            <p className="empty">Sales you take on this till appear here.</p>
          ) : (
            <div className="lines">
              {history.map((s) => (
                <Link key={s.orderId} href={`/receipt/${s.shopId}/${s.orderId}`} className="line sale-line">
                  <span>
                    {s.paidAt ? timeOf(s.paidAt) : ""} · {s.note || orderLabel(s.orderId)} {s.byAgent && <span className="tag">AI agent</span>}
                  </span>
                  <span className="num">${money(s.amount)}</span>
                </Link>
              ))}
            </div>
          )}
        </section>
      </div>
    </main>
  );
}
