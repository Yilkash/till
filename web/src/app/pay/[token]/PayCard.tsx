"use client";

import { authorizationWindow, checkoutTypedData, erc20Abi, tillAbi, tillRegistryAbi, TUSD8_ADDRESS, txUrl } from "@aevum-kit/aevum";
import Link from "next/link";
import { X402Link } from "@/components/X402Link";
import { useState } from "react";
import type { Hash, Hex } from "viem";
import { useAccount, useConfig, useReadContract } from "wagmi";
import { readContract, signTypedData, waitForTransactionReceipt } from "wagmi/actions";
import { LoginButton } from "@/components/LoginButton";
import { explain } from "@/lib/errors";
import { money } from "@/lib/money";
import { useNetwork } from "@/lib/network";
import { networkByChainId } from "@/lib/env";

interface Order {
  chainId: number;
  shopId: string;
  orderId: Hex;
  amount: string;
  note: string;
  expiresAt: number;
}

type Phase = "idle" | "signing" | "sending" | "done" | "error";

export function PayCard({ order, token }: { order: Order; token: string }) {
  const config = useConfig();
  const { select } = useNetwork();
  const net = networkByChainId(order.chainId);
  const { address, isConnected, chainId } = useAccount();
  const onChain = isConnected && chainId === order.chainId;
  const shopId = BigInt(order.shopId);
  const amount = BigInt(order.amount);

  const [phase, setPhase] = useState<Phase>("idle");
  const [error, setError] = useState<string | null>(null);
  const [tx, setTx] = useState<Hash | null>(null);

  const shop = useReadContract({ address: net?.registry, abi: tillRegistryAbi, functionName: "shop", args: [shopId], chainId: order.chainId, query: { enabled: Boolean(net?.registry) } });
  const already = useReadContract({ address: net?.till, abi: tillAbi, functionName: "isPaid", args: [shopId, order.orderId], chainId: order.chainId, query: { enabled: Boolean(net?.till) } });
  const tokenAddress = net?.key === "local" ? undefined : TUSD8_ADDRESS;
  const balance = useReadContract({
    address: tokenAddress,
    abi: erc20Abi,
    functionName: "balanceOf",
    args: address ? [address] : undefined,
    chainId: order.chainId,
    query: { enabled: onChain && Boolean(tokenAddress) },
  });
  const enough = balance.data === undefined || balance.data >= amount;

  async function pay() {
    if (!address || !net?.till || !tokenAddress) return;
    setError(null);
    try {
      if (await readContract(config, { address: net.till, abi: tillAbi, functionName: "isPaid", args: [shopId, order.orderId], chainId: order.chainId })) {
        throw new Error("This order is already paid.");
      }
      setPhase("signing");
      const nonce = await readContract(config, { address: net.till, abi: tillAbi, functionName: "paymentNonce", args: [shopId, order.orderId], chainId: order.chainId });
      const { validAfter, validBefore } = authorizationWindow(600);
      const signature = await signTypedData(config, {
        account: address,
        ...checkoutTypedData(order.chainId, tokenAddress, { from: address, to: net.till, value: amount, validAfter, validBefore, nonce }),
      });
      setPhase("sending");
      const res = await fetch("/api/relay", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ chainId: order.chainId, token, from: address, validAfter: validAfter.toString(), validBefore: validBefore.toString(), signature }),
      });
      const data = (await res.json()) as { hash?: Hash; error?: string };
      if (!res.ok || !data.hash) throw new Error(data.error ?? "The payment wasn't accepted.");
      setTx(data.hash);
      const receipt = await waitForTransactionReceipt(config, { hash: data.hash, chainId: order.chainId });
      if (receipt.status !== "success") throw new Error("The payment didn't go through. Nothing was charged.");
      setPhase("done");
    } catch (e) {
      setError(explain(e));
      setPhase("error");
    }
  }

  const name = shop.data?.name ?? "…";
  const isPaid = phase === "done" || already.data === true;

  return (
    <main className="shell">
      <div className="card stack pay-card">
        <div className="pay-shop">
          <span className="shop-avatar" aria-hidden="true">{name.slice(0, 1).toUpperCase()}</span>
          <p className="fine">You&apos;re paying</p>
          <h1 style={{ fontSize: 26 }}>{name}</h1>
        </div>
        <div className="till-amount">${money(amount)}</div>
        {order.note && <p className="lede" style={{ margin: "0 auto" }}>{order.note}</p>}

        {isPaid ? (
          <div className="paid stack" role="status">
            <div className="paid-mark">✓</div>
            <h2>{phase === "done" ? "Paid. Thank you!" : "This is already paid"}</h2>
            <div className="row" style={{ justifyContent: "center", gap: 16 }}>
              <Link href={`/receipt/${order.shopId}/${order.orderId}`}>Your receipt</Link>
              {tx && net?.hasExplorer && (
                <a href={txUrl(tx)} target="_blank" rel="noreferrer">
                  Proof
                </a>
              )}
            </div>
          </div>
        ) : !isConnected ? (
          <div className="stack" style={{ alignItems: "center" }}>
            <LoginButton big label="Log in to pay" />
            <p className="fine">Use Google, email or your own wallet. No fees.</p>
          </div>
        ) : !onChain ? (
          <button type="button" className="btn big block" onClick={() => net && select(net.key)}>
            Switch to {net?.chain.name ?? "the right network"}
          </button>
        ) : (
          <>
            <button type="button" className="btn big block" disabled={phase === "signing" || phase === "sending" || !enough} onClick={pay}>
              {phase === "signing" ? "Confirming…" : phase === "sending" ? "Paying…" : `Pay $${money(amount)}`}
            </button>
            {!enough && (
              <div className="notice warn" role="status">
                <strong>Not enough money</strong>
                <span>
                  You have ${money(balance.data ?? 0n)}. This needs ${money(amount)} in test dollars (tUSD8).
                </span>
              </div>
            )}
            <p className="trust">🔒 No fees. Your OK only works for this shop, this amount and this order.</p>
          </>
        )}

        {!isPaid && (
          <X402Link
            path={`/api/x402/pay/${encodeURIComponent(token)}`}
            hint="An AI agent can pay this order on its own: it opens this address, gets a 402 asking for payment, signs with its wallet (no gas) and gets the receipt."
          />
        )}

        {error && (
          <div className="notice bad" role="alert">
            <strong>Payment didn&apos;t go through</strong>
            <span>{error}</span>
          </div>
        )}
      </div>
    </main>
  );
}
