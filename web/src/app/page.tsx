"use client";

import { usePrivy } from "@privy-io/react-auth";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect } from "react";
import { useAccount } from "wagmi";
import { FeatureIcon } from "@/components/FeatureIcon";
import { PaymentPreview } from "@/components/PaymentPreview";
import { LoginButton } from "@/components/LoginButton";
import { money, timeOf } from "@/lib/money";
import { useSales } from "@/lib/sales";
import { useSelectedShop, useShops } from "@/lib/shops";

function greeting() {
  const h = new Date().getHours();
  return h < 12 ? "Good morning" : h < 17 ? "Good afternoon" : "Good evening";
}

export default function Home() {
  const { ready, authenticated, user } = usePrivy();
  const { mine, isLoading } = useShops();
  const { selected } = useSelectedShop(mine);
  const { sold, refunded, count, rows, fromAgents } = useSales(selected);
  const { address } = useAccount();
  const router = useRouter();
  // Logged in: wait for the wallet and the shop list, then show the dashboard,
  // or send someone without a shop straight to setting one up.
  const loggedIn = ready && authenticated;
  const shopsKnown = loggedIn && Boolean(address) && !isLoading;
  useEffect(() => {
    if (shopsKnown && mine.length === 0) router.replace("/shops");
  }, [shopsKnown, mine.length, router]);

  if (loggedIn && (!shopsKnown || !selected)) {
    return (
      <main className="shell">
        <p className="empty">{shopsKnown ? "Taking you to set up your shop…" : "Loading your shop…"}</p>
      </main>
    );
  }

  if (loggedIn && selected) {
    const first = user?.google?.name?.split(" ")[0] ?? user?.email?.address?.split("@")[0];
    const ico = { width: 16, height: 16, viewBox: "0 0 24 24", fill: "none", stroke: "currentColor", strokeWidth: 2, strokeLinecap: "round" as const, strokeLinejoin: "round" as const, "aria-hidden": true };
    const actions = [
      { href: "/till", title: "Take a payment", sub: "Show a QR code", icon: <svg {...ico}><rect x="4" y="4" width="6" height="6" rx="1" /><rect x="14" y="4" width="6" height="6" rx="1" /><rect x="4" y="14" width="6" height="6" rx="1" /><path d="M14 14h2v2h-2zM18 18h2v2h-2z" /></svg> },
      { href: "/dashboard", title: "Sales", sub: "Payments and refunds", icon: <svg {...ico}><path d="M4 19h16M7 15l4-4 3 3 5-6" /></svg> },
      { href: "/agents", title: "AI agent", sub: "Spending card and tasks", icon: <svg {...ico}><rect x="5" y="8" width="14" height="11" rx="3" /><path d="M12 4v4M9 13h.01M15 13h.01" /></svg> },
      { href: "/shops", title: "My shop", sub: "Cashiers and settings", icon: <svg {...ico}><path d="M4 9.5 5.5 4h13L20 9.5V20H4zM10 20v-4h4v4" /></svg> },
    ];
    return (
      <main className="shell">
        <h1>
          {greeting()}
          {first ? `, ${first}` : ""}
        </h1>

        <section className="card flush">
          <div className="money-main">
            <span className="money-label">Sold today · {selected.name}</span>
            <strong className="money-big">${money(sold)}</strong>
            <span className="money-sub">
              {count} sale{count === 1 ? "" : "s"}
            </span>
          </div>
          <div className="money-row">
            <span>You keep today</span>
            <strong>${money(sold - refunded)}</strong>
          </div>
          <div className="money-row">
            <span>From AI agents today</span>
            <span>
              <strong>${money(fromAgents)}</strong>
              <Link href="/dashboard" className="row-link">
                Sales ›
              </Link>
            </span>
          </div>
        </section>

        <div className="actions">
          {actions.map((a) => (
            <Link key={a.href} href={a.href} className="action">
              <span className="action-icon">{a.icon}</span>
              <strong>{a.title}</strong>
              <span>{a.sub}</span>
            </Link>
          ))}
        </div>

        <section className="card stack">
          <div className="row-between">
            <h2>Recent activity</h2>
            <Link href="/dashboard" className="row-link">
              See all ›
            </Link>
          </div>
          {rows.length === 0 ? (
            <p className="empty">No payments yet. Take your first one.</p>
          ) : (
            <div className="activity">
              {rows.slice(0, 6).map((r) => (
                <Link key={`${r.tx}-${r.kind}`} href={`/receipt/${r.shopId}/${r.orderId}`} className="activity-row">
                  <span className="activity-icon" aria-hidden="true">{r.kind === "refunded" ? "↗" : "↙"}</span>
                  <span className="activity-text">
                    <strong>{r.kind === "refunded" ? "Refund" : r.byAgent ? "AI agent paid" : "Customer paid"}</strong>
                    <span>
                      {r.time ? new Date(r.time * 1000).toLocaleString("en-US", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }) : "…"}
                    </span>
                  </span>
                  <strong className={r.kind === "refunded" ? "amount out" : "amount in"}>
                    {r.kind === "refunded" ? "−" : "+"}${money(r.amount)}
                  </strong>
                </Link>
              ))}
            </div>
          )}
        </section>
      </main>
    );
  }

  return (
    <main className="shell landing">
      <section className="landing-hero">
        <div className="hero-copy">
          <h1>Get paid in<br /><em>digital dollars.</em></h1>
          <h2>No card machine needed.</h2>
          <p className="hero-description">Type the amount, show a QR code, and get paid in seconds. Your <strong>AI agent</strong>, software that shops for you, can restock too, with a spending card you control.</p>
          <div className="hero-actions">
            {ready && authenticated ? <Link className="btn big" href="/shops">Set up my shop <span aria-hidden="true">→</span></Link> : <LoginButton big label="Get started, it’s free →" />}
          </div>
        </div>
        <PaymentPreview />
      </section>
      <section className="how-section" id="how" aria-labelledby="how-heading">
        <div className="section-heading"><h2 id="how-heading">How it works</h2></div>
        <ol className="process-grid">
          <li><span className="process-symbol"><FeatureIcon kind="keypad" /></span><h3>Type the amount</h3><p>Ring up a sale on your phone,<br />like a card machine.</p></li>
          <li><span className="process-symbol"><FeatureIcon kind="scan" /></span><h3>Customer scans and pays</h3><p>They see your shop name<br />and the price.</p></li>
          <li><span className="process-symbol"><FeatureIcon kind="check" /></span><h3>Hear the chime</h3><p>“Paid” appears, with a receipt.<br />You’re ready for the next sale.</p></li>
        </ol>
      </section>
      <section className="how-section" id="safety" aria-labelledby="safe-heading">
        <div className="section-heading"><h2 id="safe-heading">Safe for people and AI agents</h2></div>
        <div className="trust-grid">
          <div><span className="process-symbol"><FeatureIcon kind="shield" /></span><h3>The price is locked</h3><p>The amount is set when you ring it up. Nobody can change it on the way to the customer.</p></div>
          <div><span className="process-symbol"><FeatureIcon kind="check" /></span><h3>Only to your shop</h3><p>Money can only reach the account you registered, never an address someone types in.</p></div>
          <div className="ai" id="ai"><span className="process-symbol"><FeatureIcon kind="scan" /></span><h3>AI that can&apos;t overspend</h3><p>Your AI agent shops with a spending card: a weekly limit, your chosen suppliers, and big payments wait for your OK. Scam invoices get stopped.</p><Link href="/agents">Meet the AI agent →</Link></div>
        </div>
      </section>
      <footer className="landing-footer"><span>Simple payments. More possibilities.</span><Link href="/till">Open your till <span aria-hidden="true">→</span></Link></footer>
    </main>
  );
}
