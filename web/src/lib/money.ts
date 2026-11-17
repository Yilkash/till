import { formatUnits } from "viem";

/** tUSD8 has 6 decimals. Shows "12.50", or more decimals only when they matter. */
export function money(amount: bigint | number | string, decimals = 6): string {
  const n = Number(formatUnits(BigInt(amount), decimals));
  return n.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: n < 1 && n > 0 ? 4 : 2 });
}

/** Short label for an order id ("#3F2A-91C0"). */
export function orderLabel(orderId: string): string {
  return `#${orderId.slice(2, 6).toUpperCase()}-${orderId.slice(-4).toUpperCase()}`;
}

export function short(value: string, head = 6, tail = 4): string {
  return value.length > head + tail + 1 ? `${value.slice(0, head)}…${value.slice(-tail)}` : value;
}

export function timeOf(seconds: number | bigint): string {
  return new Date(Number(seconds) * 1000).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" });
}
