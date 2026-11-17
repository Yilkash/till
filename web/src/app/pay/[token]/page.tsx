import type { Metadata } from "next";
import { readOrder } from "@/lib/orders";
import { PayCard } from "./PayCard";

export const metadata: Metadata = { title: "Pay" };

/** The page behind the till's QR code. The order is checked here, on the server, before anything shows. */
export default async function PayPage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const read = readOrder(decodeURIComponent(token));
  if ("error" in read) {
    return (
      <main className="shell">
        <div className="card stack" style={{ maxWidth: 480, margin: "48px auto" }}>
          <h1>Can&apos;t pay this</h1>
          <p className="lede">{read.error}</p>
        </div>
      </main>
    );
  }
  return <PayCard order={read.order} token={decodeURIComponent(token)} />;
}
