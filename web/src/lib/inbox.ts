import { createHmac, timingSafeEqual } from "node:crypto";
import { getAddress, isAddress, type Address } from "viem";

/**
 * Bill links: a private link per spending card that suppliers use to send bills. The token names the
 * card and is signed with the server secret, so links can't be guessed or edited. Server-only.
 */
function secret(): string {
  const s = process.env.ORDER_SECRET;
  if (!s || s.length < 32) throw new Error("ORDER_SECRET must be set (32+ characters).");
  return s;
}
const b64 = (s: string) => Buffer.from(s).toString("base64url");
const sign = (data: string) => createHmac("sha256", secret()).update(`inbox:${data}`).digest("base64url").slice(0, 22);

export function inboxToken(chainId: number, vault: Address): string {
  const data = b64(JSON.stringify({ c: chainId, v: vault.toLowerCase() }));
  return `${data}.${sign(data)}`;
}

export function readInboxToken(token: string): { chainId: number; vault: Address } | null {
  const [data, mac] = token.split(".");
  if (!data || !mac) return null;
  const want = Buffer.from(sign(data));
  const got = Buffer.from(mac);
  if (want.length !== got.length || !timingSafeEqual(want, got)) return null;
  try {
    const o = JSON.parse(Buffer.from(data, "base64url").toString()) as { c: number; v: string };
    if (!Number.isInteger(o.c) || !isAddress(o.v)) return null;
    return { chainId: o.c, vault: getAddress(o.v) };
  } catch {
    return null;
  }
}
