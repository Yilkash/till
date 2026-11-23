"use client";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import type { Address } from "viem";
import { useAccount, useConfig } from "wagmi";
import { signMessage } from "wagmi/actions";

export async function ownerFetch(url: string, init?: RequestInit) {
  const response = await fetch(url, { ...init, cache: "no-store" });
  const data = await response.json();
  if (!response.ok) throw new Error(data.error ?? "Couldn't complete this request.");
  return data;
}
export function useOwnerSession(chainId: number, vault?: Address) {
  const { address } = useAccount();
  const config = useConfig();
  const queries = useQueryClient();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const key = ["owner-session", chainId, vault, address];
  const session = useQuery({ queryKey: key, enabled: Boolean(vault && address), retry: false, staleTime: 30_000, refetchInterval: 60_000,
    queryFn: async () => {
      const res = await fetch(`/api/owner/session?chainId=${chainId}&vault=${vault}`, { cache: "no-store" });
      if (res.status === 401 || res.status === 403) return false;
      if (!res.ok) throw new Error("Couldn't verify ownership. Try again.");
      return ((await res.json()) as { address: string }).address.toLowerCase() === address!.toLowerCase();
    },
  });
  async function verify() {
    if (!vault || !address) return;
    setBusy(true); setError(undefined);
    try {
      const c = await ownerFetch("/api/owner/session", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ chainId, vault, address }) });
      const signature = await signMessage(config, { account: address, message: c.message });
      await ownerFetch("/api/owner/session", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ nonce: c.nonce, signature }) });
      await queries.invalidateQueries({ queryKey: ["owner-session"] });
      await session.refetch();
    } catch (e) { setError((e as Error).message); }
    finally { setBusy(false); }
  }
  return { verified: session.data === true, busy, error: error ?? session.error?.message, verify };
}
