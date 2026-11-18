"use client";

import { useEffect, useRef } from "react";
import { parseEther } from "viem";
import { useAccount, useBalance } from "wagmi";
import { useNetwork } from "@/lib/network";

/**
 * People who log in with Google or email have a brand-new wallet with no tQDAY for gas. When a
 * logged-in wallet runs low, ask the server to send it a little, so nobody has to find a faucet.
 */
export function GasHelper() {
  const { net } = useNetwork();
  const { address } = useAccount();
  const asked = useRef<string | null>(null);
  const balance = useBalance({ address, chainId: net.chain.id, query: { enabled: Boolean(address), refetchInterval: 30_000 } });

  useEffect(() => {
    if (!address || balance.data === undefined) return;
    if (balance.data.value >= parseEther("0.003")) return;
    const key = `${net.chain.id}:${address}`;
    if (asked.current === key) return;
    asked.current = key;
    void fetch("/api/gas", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ chainId: net.chain.id, address }),
    })
      .then(() => setTimeout(() => void balance.refetch(), 3000))
      .catch(() => undefined);
  }, [address, balance, net.chain.id]);

  return null;
}
