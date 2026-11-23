import { readInboxToken } from "@/lib/inbox";
import { BillForm } from "./BillForm";

/** A supplier's page for sending a bill to a shop owner's AI agent. No login, no wallet. */
export default async function BillPage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const card = await readInboxToken(token);
  if (!card) {
    return (
      <main className="shell">
        <div className="card stack pay-card">
          <h1 style={{ fontSize: 26 }}>This bill link isn&apos;t valid</h1>
          <p className="lede" style={{ margin: "0 auto" }}>Ask the shop for a new link.</p>
        </div>
      </main>
    );
  }
  return <BillForm token={token} chainId={card.chainId} />;
}
