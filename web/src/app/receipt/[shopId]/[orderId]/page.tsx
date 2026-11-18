"use client";

import { addressUrl, authorizationWindow, checkoutTypedData, tillAbi, tillRegistryAbi, TUSD8_ADDRESS, txUrl } from "@aevum-kit/aevum";
import { useParams } from "next/navigation";
import { useEffect, useState } from "react";
import { parseUnits, type Hash, type Hex } from "viem";
import { useAccount, useConfig, usePublicClient, useReadContract } from "wagmi";
import { readContract, signTypedData } from "wagmi/actions";
import { explain } from "@/lib/errors";
import { money, orderLabel, short } from "@/lib/money";
import { useNetwork } from "@/lib/network";

const ZERO = "0x0000000000000000000000000000000000000000";

export default function ReceiptPage() {
  const params = useParams<{ shopId: string; orderId: string }>();
  const shopId = /^\d+$/.test(params.shopId) ? BigInt(params.shopId) : 0n;
  const orderId = params.orderId as Hex;
  const { net } = useNetwork();
  const config = useConfig();
  const client = usePublicClient({ chainId: net.chain.id });
  const { address, isConnected, chainId } = useAccount();
  const onChain = isConnected && chainId === net.chain.id;

  const payment = useReadContract({ address: net.till, abi: tillAbi, functionName: "paymentOf", args: [shopId, orderId], chainId: net.chain.id, query: { enabled: Boolean(net.till) } });
  const shop = useReadContract({ address: net.registry, abi: tillRegistryAbi, functionName: "shop", args: [shopId], chainId: net.chain.id, query: { enabled: Boolean(net.registry) } });
  const canRefund = useReadContract({
    address: net.registry,
    abi: tillRegistryAbi,
    functionName: "canOperate",
    args: [shopId, address ?? ZERO],
    chainId: net.chain.id,
    query: { enabled: Boolean(net.registry && address) },
  });

  const [tx, setTx] = useState<Hash | null>(null);
  const [byAgent, setByAgent] = useState(false);
  const [refundAmount, setRefundAmount] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);

  const p = payment.data;
  const paid = p && p.payer !== ZERO;
  const refundable = paid ? p.amount - p.refunded : 0n;

  useEffect(() => {
    if (!client || !net.till || !paid) return;
    void (async () => {
      try {
        const latest = await client.getBlockNumber();
        const logs = await client.getContractEvents({ address: net.till!, abi: tillAbi, eventName: "Paid", args: { shopId, orderId }, fromBlock: latest > 990n ? latest - 990n : 0n, toBlock: latest });
        if (logs[0]) setTx(logs[0].transactionHash);
        const code = await client.getCode({ address: p.payer });
        setByAgent(Boolean(code && code !== "0x"));
      } catch {
        // Older receipts just don't show the transaction link.
      }
    })();
  }, [client, net.till, paid, p?.payer, shopId, orderId]);

  async function refund() {
    if (!address || !net.till || !shop.data || !paid) return;
    setError(null);
    setDone(null);
    setBusy(true);
    try {
      const value = parseUnits(refundAmount || "0", 6);
      if (value <= 0n || value > refundable) throw new Error(`Refund between 0.01 and ${money(refundable)}.`);
      if (shop.data.payout.toLowerCase() !== address.toLowerCase()) {
        throw new Error("Refunds come from the shop's payout wallet. Log in with the account that owns the shop.");
      }
      // One signature from the shop's payout wallet, no gas: Till's server submits it, and the
      // contract only lets the money go back to the wallet that paid.
      const nonce = await readContract(config, { address: net.till, abi: tillAbi, functionName: "refundNonce", args: [shopId, orderId], chainId: net.chain.id });
      const { validAfter, validBefore } = authorizationWindow(600);
      const signature = await signTypedData(config, {
        account: address,
        ...checkoutTypedData(net.chain.id, TUSD8_ADDRESS, { from: address, to: net.till, value, validAfter, validBefore, nonce }),
      });
      const res = await fetch("/api/refund", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          chainId: net.chain.id,
          shopId: shopId.toString(),
          orderId,
          amount: value.toString(),
          validAfter: validAfter.toString(),
          validBefore: validBefore.toString(),
          signature,
        }),
      });
      const body = (await res.json()) as { tx?: Hash; pending?: boolean; error?: string };
      if (!res.ok || !body.tx) throw new Error(body.error ?? "The refund didn't go through.");
      setDone(body.pending ? `Refund of $${money(value)} sent. It will show here in a few seconds.` : `Refunded $${money(value)} to the customer.`);
      setTimeout(() => void payment.refetch(), 4000);
      setRefundAmount("");
      void payment.refetch();
    } catch (e) {
      setError(explain(e));
    } finally {
      setBusy(false);
    }
  }

  if (payment.isLoading) return <main className="shell"><p className="empty">Loading receipt…</p></main>;
  if (!paid) {
    return (
      <main className="shell">
        <div className="card stack" style={{ maxWidth: 480, margin: "48px auto" }}>
          <h1>Not paid yet</h1>
          <p className="lede">This order hasn&apos;t been paid.</p>
        </div>
      </main>
    );
  }

  return (
    <main className="shell">
      <div className="card stack pay-card receipt-paper">
        <p className="fine">Receipt</p>
        <h1 style={{ fontSize: 26 }}>{shop.data?.name ?? "…"}</h1>
        <div className="till-amount">${money(p.amount)}</div>
        <div className="lines">
          <div className="line"><span>Order</span><span className="mono">{orderLabel(orderId)}</span></div>
          <div className="line"><span>Paid</span><span>{new Date(Number(p.paidAt) * 1000).toLocaleString("en-US")}</span></div>
          <div className="line"><span>Paid by</span><span>{byAgent ? "AI assistant" : "Customer"} · {net.hasExplorer ? <a href={addressUrl(p.payer)} target="_blank" rel="noreferrer">{short(p.payer)}</a> : short(p.payer)}</span></div>
          {p.refunded > 0n && <div className="line"><span>Refunded</span><span className="num">−${money(p.refunded)}</span></div>}
          {tx && net.hasExplorer && <div className="line"><span>Proof</span><a href={txUrl(tx)} target="_blank" rel="noreferrer">View proof</a></div>}
        </div>
        <p className="trust">🔒 This receipt is recorded on {net.chain.name}. Nobody can change it.</p>

        {onChain && canRefund.data && refundable > 0n && (
          <div className="stack refund-box">
            <h2>Give money back</h2>
            <div className="row" style={{ gap: 8 }}>
              <input className="inline-input" inputMode="decimal" placeholder={`Up to ${money(refundable)}`} value={refundAmount} onChange={(e) => setRefundAmount(e.target.value.replace(/[^\d.]/g, ""))} />
              <button type="button" className="btn small ghost" onClick={() => setRefundAmount((Number(refundable) / 1e6).toFixed(2))}>All</button>
              <button type="button" className="btn small" disabled={busy || !refundAmount} onClick={refund}>{busy ? "Refunding…" : "Refund"}</button>
            </div>
            <p className="fine">It goes back only to the customer who paid, never more than they paid. No fees.</p>
          </div>
        )}
        {done && <div className="notice good" role="status"><strong>{done}</strong></div>}
        {error && <div className="notice bad" role="alert"><strong>Refund didn&apos;t go through</strong><span>{error}</span></div>}
      </div>
    </main>
  );
}
