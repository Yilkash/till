"use client";

import { tillRegistryAbi } from "@aevum-kit/aevum";
import { useEffect, useState } from "react";
import type { Address } from "viem";
import { useAccount, useReadContract, useReadContracts } from "wagmi";
import { useNetwork } from "./network";

export interface ShopView {
  id: bigint;
  name: string;
  owner: Address;
  payout: Address;
  active: boolean;
  /** The connected wallet owns it or is one of its cashier devices. */
  mine: boolean;
  owned: boolean;
}

/** Every shop on this network, and which of them the connected wallet can run. Fine for a demo-sized registry. */
export function useShops() {
  const { net } = useNetwork();
  const { address } = useAccount();
  const count = useReadContract({
    address: net.registry,
    abi: tillRegistryAbi,
    functionName: "shopCount",
    chainId: net.chain.id,
    query: { enabled: Boolean(net.registry), refetchInterval: 15_000 },
  });
  const n = Number(count.data ?? 0n);
  const ids = Array.from({ length: n }, (_, i) => BigInt(i + 1));
  const reads = useReadContracts({
    contracts: ids.flatMap((id) => [
      { address: net.registry!, abi: tillRegistryAbi, functionName: "shop" as const, args: [id] as const, chainId: net.chain.id },
      { address: net.registry!, abi: tillRegistryAbi, functionName: "canOperate" as const, args: [id, address ?? "0x0000000000000000000000000000000000000000"] as const, chainId: net.chain.id },
    ]),
    query: { enabled: n > 0 && Boolean(net.registry) },
  });
  const shops: ShopView[] = ids.flatMap((id, i) => {
    const s = reads.data?.[i * 2]?.result as { owner: Address; payout: Address; active: boolean; name: string } | undefined;
    const can = reads.data?.[i * 2 + 1]?.result as boolean | undefined;
    if (!s) return [];
    const owned = Boolean(address && s.owner.toLowerCase() === address.toLowerCase());
    return [{ id, name: s.name, owner: s.owner, payout: s.payout, active: s.active, mine: Boolean(can), owned }];
  });
  return { shops, mine: shops.filter((s) => s.mine), isLoading: count.isLoading || reads.isLoading, refetch: () => { void count.refetch(); void reads.refetch(); } };
}

const KEY = "till:shop";

/** The shop this device rings up for, remembered between visits. */
export function useSelectedShop(mine: ShopView[]) {
  const [id, setId] = useState<string | null>(null);
  useEffect(() => {
    try {
      setId(localStorage.getItem(KEY));
    } catch {
      // Storage blocked: just don't remember.
    }
  }, []);
  const selected = mine.find((s) => s.id.toString() === id) ?? mine[0];
  const select = (next: string) => {
    setId(next);
    try {
      localStorage.setItem(KEY, next);
    } catch {
      // See above.
    }
  };
  return { selected, select };
}
