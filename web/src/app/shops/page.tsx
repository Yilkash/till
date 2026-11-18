"use client";

import { LoginButton } from "@/components/LoginButton";
import { addressUrl, tillRegistryAbi } from "@aevum-kit/aevum";
import Link from "next/link";
import { useState } from "react";
import { isAddress, type Address } from "viem";
import { useAccount, useConfig } from "wagmi";
import { waitForTransactionReceipt, writeContract } from "wagmi/actions";
import { explain } from "@/lib/errors";
import { short } from "@/lib/money";
import { useNetwork } from "@/lib/network";
import { useShops } from "@/lib/shops";

export default function ShopsPage() {
  const { net } = useNetwork();
  const config = useConfig();
  const { address, isConnected, chainId } = useAccount();
  const onChain = isConnected && chainId === net.chain.id;
  const { mine, refetch } = useShops();
  const [name, setName] = useState("");
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [cashier, setCashier] = useState<Record<string, string>>({});

  async function send(label: string, write: () => Promise<`0x${string}`>) {
    setBusy(label);
    setError(null);
    try {
      const hash = await write();
      await waitForTransactionReceipt(config, { hash, chainId: net.chain.id });
      refetch();
      return true;
    } catch (e) {
      setError(explain(e));
      return false;
    } finally {
      setBusy(null);
    }
  }

  async function register() {
    if (!address || !net.registry || !name.trim()) return;
    const ok = await send("register", () =>
      writeContract(config, { address: net.registry!, abi: tillRegistryAbi, functionName: "registerShop", args: [name.trim(), address], chainId: net.chain.id, type: "legacy" }),
    );
    if (ok) setName("");
  }

  return (
    <main className="shell">
      <div className="page-head">
        <div>
          <p className="eyebrow">My shop</p>
          <h1>Your shop</h1>
          <p className="lede">Set it up once. Payments can only go to your account, never to an address someone types in.</p>
        </div>
      </div>

      <div className="row">
        <section className="card stack" style={{ flex: "1 1 340px" }} aria-label="Set up a shop">
          <h2>Set up a shop</h2>
          <label className="field">
            <span>Shop name</span>
            <input value={name} maxLength={60} placeholder="Ada's Bakery" onChange={(e) => setName(e.target.value)} />
          </label>
          <p className="fine">Money goes to your Till wallet{address ? ` (${short(address)})` : ""}. You can change it later.</p>
          {!isConnected ? (
            <LoginButton big label="Log in to start" />
          ) : (
            <button type="button" className="btn big block" disabled={!onChain || !name.trim() || Boolean(busy)} onClick={register}>
              {busy === "register" ? "Creating your shop…" : "Create shop"}
            </button>
          )}
          {error && (
            <div className="notice bad" role="alert">
              <strong>That didn&apos;t work</strong>
              <span>{error}</span>
            </div>
          )}
        </section>

        <section className="card stack" style={{ flex: "1.3 1 420px" }} aria-label="Your shops">
          <h2>Your shops</h2>
          {mine.length === 0 ? (
            <p className="empty">{isConnected ? "No shop yet. Create one to start taking payments." : "Log in to see your shops."}</p>
          ) : (
            mine.map((s) => (
              <div key={s.id.toString()} className="shop-row">
                <div className="row-between">
                  <div>
                    <strong style={{ fontSize: 18 }}>{s.name}</strong>{" "}
                    <span className={`status-pill ${s.active ? "good" : "warn"}`}>{s.active ? "Open" : "Paused"}</span>
                  </div>
                  <span style={{ display: "flex", gap: 12 }}>
                    <Link href="/till">Take a payment</Link>
                    <Link href="/dashboard">Sales</Link>
                  </span>
                </div>
                <p className="fine">
                  Money goes to{" "}
                  {net.hasExplorer ? (
                    <a href={addressUrl(s.payout)} target="_blank" rel="noreferrer">
                      {short(s.payout)}
                    </a>
                  ) : (
                    short(s.payout)
                  )}
                  {s.owned ? " · you own this shop" : " · you're a cashier here"}
                </p>
                {s.owned && (
                  <details className="more">
                  <summary>Pause the shop or add a cashier</summary>
                  <div className="row" style={{ gap: 8 }}>
                    <button
                      type="button"
                      className="btn small ghost"
                      disabled={Boolean(busy)}
                      onClick={() =>
                        send(`active-${s.id}`, () =>
                          writeContract(config, { address: net.registry!, abi: tillRegistryAbi, functionName: "setActive", args: [s.id, !s.active], chainId: net.chain.id, type: "legacy" }),
                        )
                      }
                    >
                      {s.active ? "Pause shop" : "Reopen shop"}
                    </button>
                    <input
                      className="inline-input"
                      placeholder="Cashier's wallet address (0x…)"
                      value={cashier[s.id.toString()] ?? ""}
                      onChange={(e) => setCashier({ ...cashier, [s.id.toString()]: e.target.value })}
                    />
                    <button
                      type="button"
                      className="btn small ghost"
                      disabled={Boolean(busy) || !isAddress(cashier[s.id.toString()] ?? "")}
                      onClick={async () => {
                        const who = cashier[s.id.toString()] as Address;
                        const ok = await send(`op-${s.id}`, () =>
                          writeContract(config, { address: net.registry!, abi: tillRegistryAbi, functionName: "setOperator", args: [s.id, who, true], chainId: net.chain.id, type: "legacy" }),
                        );
                        if (ok) setCashier({ ...cashier, [s.id.toString()]: "" });
                      }}
                    >
                      Add cashier
                    </button>
                  </div>
                  </details>
                )}
              </div>
            ))
          )}
        </section>
      </div>
    </main>
  );
}
