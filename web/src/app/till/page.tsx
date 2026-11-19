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

interface Product {
  id: string;
  name: string;
  cents: number;
}
interface Line extends Product {
  qty: number;
}

const toCents = (v: string) => {
  const m = /^(\d{1,6})(?:\.(\d{1,2}))?$/.exec(v.trim());
  return m ? Number(m[1]) * 100 + Number((m[2] ?? "").padEnd(2, "0")) : 0;
};
const dollars = (c: number) => (c / 100).toFixed(2);

/** Products this shop sells, remembered on this device. */
function useProducts(shopId: string | undefined) {
  const key = `till:products:${shopId ?? ""}`;
  const [products, setProducts] = useState<Product[]>([]);
  useEffect(() => {
    if (!shopId) return;
    try {
      setProducts(JSON.parse(localStorage.getItem(key) ?? "[]") as Product[]);
    } catch {
      setProducts([]);
    }
  }, [key, shopId]);
  const save = (next: Product[]) => {
    setProducts(next);
    try {
      localStorage.setItem(key, JSON.stringify(next));
    } catch {
      // Storage blocked: products last until reload.
    }
  };
  return { products, save };
}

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

  const { products, save: saveProducts } = useProducts(selected?.id.toString());
  const [cart, setCart] = useState<Line[]>([]);
  const [custom, setCustom] = useState("");
  const [newName, setNewName] = useState("");
  const [newPrice, setNewPrice] = useState("");
  const [editing, setEditing] = useState(false);
  const [newOpen, setNewOpen] = useState(false);
  const totalCents = cart.reduce((t, l) => t + l.cents * l.qty, 0);
  const saleNote = cart.map((l) => (l.qty > 1 ? `${l.qty}× ${l.name}` : l.name)).join(", ").slice(0, 80);

  function add(p: Product) {
    setError(null);
    setCart((c) => (c.some((l) => l.id === p.id) ? c.map((l) => (l.id === p.id ? { ...l, qty: l.qty + 1 } : l)) : [...c, { ...p, qty: 1 }]));
  }
  function change(id: string, by: number) {
    setCart((c) => c.map((l) => (l.id === id ? { ...l, qty: l.qty + by } : l)).filter((l) => l.qty > 0));
  }
  function addCustom() {
    const cents = toCents(custom);
    if (!cents) return;
    add({ id: `custom-${Date.now()}`, name: note.trim() || "Item", cents });
    setCustom("");
    setNote("");
  }
  function addProduct() {
    const cents = toCents(newPrice);
    if (!newName.trim() || !cents) return;
    saveProducts([...products, { id: `p-${Date.now()}`, name: newName.trim().slice(0, 40), cents }]);
    setNewName("");
    setNewPrice("");
    setNewOpen(false);
  }

  async function charge() {
    if (!selected || totalCents <= 0) return;
    setCreating(true);
    setError(null);
    try {
      const res = await fetch("/api/orders", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ chainId: net.chain.id, shopId: selected.id.toString(), amount: dollars(totalCents), note: saleNote }),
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
    setCart([]);
    setCustom("");
    setError(null);
  }

  if (!isConnected) {
    return (
      <main className="shell">
        <div className="card stack" style={{ maxWidth: 520, margin: "48px auto" }}>
          <h1>Checkout</h1>
          <p className="lede">Log in to open your till.</p>
          <LoginButton big />
        </div>
      </main>
    );
  }
  if (!isLoading && mine.length === 0) {
    return (
      <main className="shell">
        <div className="card stack" style={{ maxWidth: 520, margin: "48px auto" }}>
          <h1>Set up your shop first</h1>
          <p className="lede">It takes a minute: just give it a name.</p>
          <Link className="btn big block" href="/shops">
            Set up my shop
          </Link>
        </div>
      </main>
    );
  }

  return (
    <main className="shell">
      <div className="page-head">
        <div>
          <p className="eyebrow">Checkout</p>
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

      <div className="pos">
        <section className="stack" aria-label="Items">
          <div className="row-between">
            <h2 style={{ fontSize: 19 }}>Items</h2>
            {products.length > 0 && (
              <button type="button" className="link-btn" onClick={() => setEditing(!editing)}>
                {editing ? "Done" : "Edit"}
              </button>
            )}
          </div>

          <div className="products">
            {products.map((p, i) => (
              <div key={p.id} className={`product t${i % 4}`}>
                <button type="button" className="product-main" disabled={Boolean(current)} onClick={() => add(p)}>
                  <span className="product-name">{p.name}</span>
                  <span className="product-price">${dollars(p.cents)}</span>
                </button>
                {editing && (
                  <button type="button" className="product-remove" aria-label={`Remove ${p.name}`} onClick={() => saveProducts(products.filter((x) => x.id !== p.id))}>
                    ×
                  </button>
                )}
              </div>
            ))}
            {newOpen ? (
              <div className="product new-form">
                <input className="field-input" placeholder="Item name" aria-label="Item name" maxLength={40} autoFocus value={newName} onChange={(e) => setNewName(e.target.value)} />
                <div className="new-form-row">
                  <span className="money-input">
                    <input
                      className="field-input"
                      inputMode="decimal"
                      placeholder="0.00"
                      aria-label="Price"
                      value={newPrice}
                      onChange={(e) => setNewPrice(e.target.value.replace(/[^\d.]/g, ""))}
                      onKeyDown={(e) => e.key === "Enter" && addProduct()}
                    />
                  </span>
                  <button type="button" className="btn small" disabled={!newName.trim() || !toCents(newPrice)} onClick={addProduct}>
                    Save
                  </button>
                  <button type="button" className="btn small ghost" onClick={() => setNewOpen(false)}>
                    Cancel
                  </button>
                </div>
              </div>
            ) : (
              <button type="button" className="product add-tile" disabled={Boolean(current)} onClick={() => setNewOpen(true)}>
                <span aria-hidden="true">+</span>
                Add item
              </button>
            )}
          </div>
          {products.length === 0 && !newOpen && <p className="fine">Add the items you sell once, then each sale is one tap.</p>}

          <div className="card stack" style={{ padding: 18 }}>
            <strong>Custom amount</strong>
            <div className="row" style={{ gap: 8 }}>
              <span className="money-input" style={{ flex: "0 1 150px" }}>
                <input
                  className="field-input"
                  inputMode="decimal"
                  placeholder="0.00"
                  value={custom}
                  disabled={Boolean(current)}
                  onChange={(e) => setCustom(e.target.value.replace(/[^\d.]/g, ""))}
                  onKeyDown={(e) => e.key === "Enter" && addCustom()}
                />
              </span>
              <input className="inline-input" placeholder="What for? (optional)" maxLength={40} value={note} disabled={Boolean(current)} onChange={(e) => setNote(e.target.value)} onKeyDown={(e) => e.key === "Enter" && addCustom()} />
              <button type="button" className="btn ghost" disabled={!toCents(custom) || Boolean(current)} onClick={addCustom}>
                Add
              </button>
            </div>
          </div>

          {history.length > 0 && (
            <div className="card stack" style={{ padding: 18 }}>
              <div className="row-between">
                <strong>Paid on this device today</strong>
                <Link href="/dashboard">All sales</Link>
              </div>
              <div className="lines">
                {history.map((h) => (
                  <Link key={h.orderId} href={`/receipt/${h.shopId}/${h.orderId}`} className="line sale-line">
                    <span>
                      {h.paidAt ? timeOf(h.paidAt) : ""} · {h.note || orderLabel(h.orderId)} {h.byAgent && <span className="tag agent">AI agent</span>}
                    </span>
                    <span className="num">${money(h.amount)}</span>
                  </Link>
                ))}
              </div>
            </div>
          )}
        </section>

        <section className="card ticket stack" aria-label="Current sale">
          {!current ? (
            <>
              <div className="row-between">
                <h2>Current sale</h2>
                {cart.length > 0 && (
                  <button type="button" className="link-btn" onClick={() => setCart([])}>
                    Clear
                  </button>
                )}
              </div>
              {cart.length === 0 ? (
                <p className="empty" style={{ padding: "28px 8px" }}>
                  Tap a product or add an amount.
                </p>
              ) : (
                <div className="lines">
                  {cart.map((l) => (
                    <div key={l.id} className="line ticket-line">
                      <span className="ticket-name">{l.name}</span>
                      <span className="qty">
                        <button type="button" aria-label={`One less ${l.name}`} onClick={() => change(l.id, -1)}>
                          −
                        </button>
                        <span>{l.qty}</span>
                        <button type="button" aria-label={`One more ${l.name}`} onClick={() => change(l.id, 1)}>
                          +
                        </button>
                      </span>
                      <span className="num">${dollars(l.cents * l.qty)}</span>
                    </div>
                  ))}
                </div>
              )}
              <div className="ticket-total">
                <span>Total</span>
                <strong>${dollars(totalCents)}</strong>
              </div>
              <button type="button" className="btn big block" disabled={totalCents <= 0 || creating || !selected?.active} onClick={charge}>
                {creating ? "Getting the QR code ready…" : !selected?.active ? "Shop is paused" : totalCents > 0 ? `Charge $${dollars(totalCents)}` : "Charge"}
              </button>
            </>
          ) : paid ? (
            <div className="paid stack" role="status">
              <div className="paid-mark">✓</div>
              <h2>Paid</h2>
              <div className="till-amount">${money(paid.amount)}</div>
              <p className="fine">
                {paid.byAgent ? "Paid by an AI agent" : "Paid by a customer"}
                {paid.note ? ` · ${paid.note}` : ""}
              </p>
              <div className="row" style={{ justifyContent: "center", gap: 16 }}>
                <Link href={`/receipt/${paid.shopId}/${paid.orderId}`}>Receipt</Link>
                {paid.tx && net.hasExplorer && (
                  <a href={txUrl(paid.tx)} target="_blank" rel="noreferrer">
                    Proof
                  </a>
                )}
              </div>
              <button type="button" className="btn big block" onClick={newSale}>
                Next customer
              </button>
            </div>
          ) : (
            <div className="stack" style={{ alignItems: "center", textAlign: "center" }}>
              <h2>Scan to pay</h2>
              <div className="till-amount" style={{ fontSize: 44 }}>
                ${money(current.sale.amount)}
              </div>
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img className="qr" src={current.qr} alt="QR code to pay" width={260} height={260} />
              <p className="waiting">Waiting for payment…</p>
              <div className="row" style={{ justifyContent: "center", gap: 10 }}>
                <button type="button" className="btn small ghost" onClick={() => void navigator.clipboard?.writeText(current.link)}>
                  Copy payment link
                </button>
                <button type="button" className="btn small ghost" onClick={newSale}>
                  Cancel
                </button>
              </div>
              <p className="fine">Order {orderLabel(current.sale.orderId)} · the code works for 30 minutes</p>
            </div>
          )}
          {error && (
            <div className="notice bad" role="alert">
              <strong>Couldn&apos;t get the QR code ready</strong>
              <span>{error}</span>
            </div>
          )}
        </section>
      </div>
    </main>
  );
}
