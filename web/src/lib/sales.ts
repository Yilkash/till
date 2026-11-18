"use client";

import { useQuery } from "@tanstack/react-query";
import { useNetwork } from "./network";
import type { ShopView } from "./shops";

export interface SaleRow {
  kind: "paid" | "refunded";
  shopId: string;
  orderId: string;
  payer: string;
  amount: string;
  tx: string;
  time: number | null;
  byAgent: boolean;
}

export const startOfToday = () => {
  const d = new Date();
  d.setHours(0, 0, 0, 0);
  return d.getTime() / 1000;
};

/** A shop's payments and refunds (newest first) and today's totals, read from the chain via /api/sales. */
export function useSales(shop: ShopView | undefined) {
  const { net } = useNetwork();
  const sales = useQuery({
    queryKey: ["sales", net.chain.id, shop?.id.toString()],
    enabled: Boolean(shop),
    refetchInterval: 10_000,
    queryFn: async () => {
      const res = await fetch(`/api/sales?chainId=${net.chain.id}&shopId=${shop!.id}`);
      const data = (await res.json()) as { events?: SaleRow[]; error?: string };
      if (!res.ok || !data.events) throw new Error(data.error ?? "Couldn't load sales.");
      return data.events;
    },
  });
  const rows = [...(sales.data ?? [])].reverse();
  const today = rows.filter((r) => (r.time ?? 0) >= startOfToday());
  const sum = (list: SaleRow[], kind: SaleRow["kind"]) => list.filter((r) => r.kind === kind).reduce((t, r) => t + BigInt(r.amount), 0n);
  const sold = sum(today, "paid");
  const refunded = sum(today, "refunded");
  const fromAgents = today.filter((r) => r.kind === "paid" && r.byAgent).reduce((t, r) => t + BigInt(r.amount), 0n);
  const count = today.filter((r) => r.kind === "paid").length;
  return { sales, rows, sold, refunded, fromAgents, count };
}
