import Link from "next/link";

export default function Home() {
  return (
    <main className="shell">
      <section className="hero">
        <p className="eyebrow">Till · on QDay Aevum</p>
        <h1>Stablecoin payments that feel like a card.</h1>
        <p className="lede">
          One till for people <em>and</em> AI agents. Customers scan and pay in seconds, with no fees and no crypto words. AI agents buy from the same shop,
          inside budgets their owners set. Receipts, refunds and the day&apos;s sales, all in one place.
        </p>
        <div className="row" style={{ gap: 12 }}>
          <Link className="btn big" href="/till">
            Open the till
          </Link>
          <Link className="btn big ghost" href="/shops">
            Register a shop
          </Link>
        </div>
      </section>

      <div className="grid-3">
        <div className="card stack">
          <h2>For the shop</h2>
          <p>Type the amount, show the QR code, hear the chime. One-tap refunds, a daily sales report and a CSV for the accountant.</p>
        </div>
        <div className="card stack">
          <h2>For the customer</h2>
          <p>Scan, check the shop and amount, approve. No gas, no fees. The receipt lives on the chain and can&apos;t be edited.</p>
        </div>
        <div className="card stack">
          <h2>For AI agents</h2>
          <p>Agents pay the same till with a scoped key: a weekly budget, a cap per payment, allowed shops, an expiry, and a person approves anything big.</p>
        </div>
      </div>

      <section className="card stack" style={{ marginTop: 24 }}>
        <h2>Safe by design</h2>
        <div className="grid-2">
          <p>
            <strong>Pay a shop, not an address.</strong> Customers and agents pay a registered shop. The money can only go to the payout address its owner set.
          </p>
          <p>
            <strong>Prices can&apos;t be changed.</strong> The till signs every order. Nobody can edit the amount between the till and the customer.
          </p>
          <p>
            <strong>Agents can&apos;t overspend.</strong> The agent&apos;s vault enforces its budget, shops and expiry on-chain, even if the agent is tricked.
          </p>
          <p>
            <strong>Refunds go back to the payer.</strong> Never to anyone else, and never more than was paid.
          </p>
        </div>
      </section>
    </main>
  );
}
