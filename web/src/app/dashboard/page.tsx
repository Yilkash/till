"use client";

import { LoginButton } from "@/components/LoginButton";
import { txUrl } from "@aevum-kit/aevum";
import { useQuery } from "@tanstack/react-query";
import Link from "next/link";
import { useAccount } from "wagmi";
import { money, orderLabel, short } from "@/lib/money";
import { useNetwork } from "@/lib/network";
import { useSelectedShop, useShops } from "@/lib/shops";

interface Row {
  kind: "paid" | "refunded";
  shopId: string;
  orderId: string;
  payer: string;
  amount: string;
  tx: string;
  time: number | null;
  byAgent: boolean;
}

const startOfToday = () => {
  const d = new Date();
  d.setHours(0, 0, 0, 0);
  return d.getTime() / 1000;
};

export default function DashboardPage() {
  const { net } = useNetwork();
  const { isConnected } = useAccount();
  const { mine } = useShops();
  const { selected, select } = useSelectedShop(mine);

  const sales = useQuery({
    queryKey: ["sales", net.chain.id, selected?.id.toString()],
    enabled: Boolean(selected),
    refetchInterval: 10_000,
    queryFn: async () => {
      const res = await fetch(`/api/sales?chainId=${net.chain.id}&shopId=${selected!.id}`);
      const data = (await res.json()) as { events?: Row[]; error?: string };
      if (!res.ok || !data.events) throw new Error(data.error ?? "Couldn't load sales.");
      return data.events;
    },
  });

  const rows = [...(sales.data ?? [])].reverse();
  const today = rows.filter((r) => (r.time ?? 0) >= startOfToday());
  const sum = (list: Row[], kind: Row["kind"]) => list.filter((r) => r.kind === kind).reduce((t, r) => t + BigInt(r.amount), 0n);
  const sold = sum(today, "paid");
  const refunded = sum(today, "refunded");
  const fromAgents = today.filter((r) => r.kind === "paid" && r.byAgent).reduce((t, r) => t + BigInt(r.amount), 0n);
  const count = today.filter((r) => r.kind === "paid").length;

  function exportCsv() {
    const lines = [
      ["time", "type", "order", "amount", "paid_by", "payer", "transaction"].join(","),
      ...rows.map((r) =>
        [
          r.time ? new Date(r.time * 1000).toISOString() : "",
          r.kind,
          r.orderId,
          (Number(r.amount) / 1e6).toFixed(2),
          r.kind === "paid" ? (r.byAgent ? "ai_agent" : "customer") : "",
          r.payer,
          r.tx,
        ].join(","),
      ),
    ];
    const blob = new Blob([lines.join("\n")], { type: "text/csv" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = `till-${selected?.name.replace(/\W+/g, "-").toLowerCase()}-${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    URL.revokeObjectURL(a.href);
  }

  if (!isConnected) {
    return (
      <main className="shell">
        <div className="card stack" style={{ maxWidth: 520, margin: "48px auto" }}>
          <h1>Sales</h1>
          <p className="lede">Log in with the account you run your shop with.</p>
          <LoginButton big />
        </div>
      </main>
    );
  }

  return (
    <main className="shell">
      <div className="page-head">
        <div>
          <p className="eyebrow">Sales</p>
          <h1>{selected?.name ?? "No shop yet"}</h1>
          <p className="lede">Every payment and refund, from customers and AI assistants.</p>
        </div>
        <div className="row" style={{ gap: 8 }}>
          {mine.length > 1 && (
            <select className="inline-input" value={selected?.id.toString()} onChange={(e) => select(e.target.value)} aria-label="Shop">
              {mine.map((s) => (
                <option key={s.id.toString()} value={s.id.toString()}>
                  {s.name}
                </option>
              ))}
            </select>
          )}
          <button type="button" className="btn small ghost" disabled={rows.length === 0} onClick={exportCsv}>
            Download for my accountant
          </button>
        </div>
      </div>

      {!selected ? (
        <p className="empty">
          <Link href="/shops">Set up your shop</Link> to start.
        </p>
      ) : (
        <>
          <div className="stats">
            <div className="stat" style={{ background: "var(--tile-sky)" }}><span>Sold today</span><strong>${money(sold)}</strong><small>{count} sale{count === 1 ? "" : "s"}</small></div>
            <div className="stat" style={{ background: "var(--tile-peach)" }}><span>Given back today</span><strong>${money(refunded)}</strong></div>
            <div className="stat" style={{ background: "var(--tile-mint)" }}><span>You keep today</span><strong>${money(sold - refunded)}</strong></div>
            <div className="stat" style={{ background: "var(--tile-lemon)" }}><span>From AI assistants</span><strong>${money(fromAgents)}</strong></div>
          </div>

          <section className="card stack" aria-label="All payments">
            <div className="row-between">
              <h2>All payments</h2>
              {sales.isFetching && <span className="fine">Updating…</span>}
            </div>
            {sales.error ? (
              <p className="notice bad">{(sales.error as Error).message}</p>
            ) : rows.length === 0 ? (
              <p className="empty">{sales.isLoading ? "Reading sales from the chain…" : "No payments yet. Take your first one."}</p>
            ) : (
              <div className="table-wrap">
                <table className="sales">
                  <thead>
                    <tr><th>When</th><th>Order</th><th>From</th><th className="num">Amount</th><th>Proof</th></tr>
                  </thead>
                  <tbody>
                    {rows.map((r) => (
                      <tr key={`${r.tx}-${r.kind}-${r.orderId}`} className={r.kind}>
                        <td>{r.time ? new Date(r.time * 1000).toLocaleString("en-US", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }) : "…"}</td>
                        <td><Link href={`/receipt/${r.shopId}/${r.orderId}`}>{orderLabel(r.orderId)}</Link></td>
                        <td>
                          {r.kind === "refunded" ? <span className="tag refund">Refund</span> : r.byAgent ? <span className="tag agent">AI assistant</span> : <span className="tag">Customer</span>} {short(r.payer)}
                        </td>
                        <td className="num">{r.kind === "refunded" ? "−" : ""}${money(r.amount)}</td>
                        <td>{net.hasExplorer ? <a href={txUrl(r.tx)} target="_blank" rel="noreferrer">View</a> : short(r.tx)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>
        </>
      )}
    </main>
  );
}
