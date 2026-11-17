import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { isHex, type Hex } from "viem";

/**
 * An order the cashier rang up, signed by this server so nobody can change the shop, the amount or
 * the note on the way to the customer. The QR code carries the whole order: no database needed.
 * Only the server (which knows ORDER_SECRET) can make one, and the relayer only pays orders it made.
 *
 * Server-only: never import this from a client component.
 */
export interface Order {
  /** Chain the order is for. */
  chainId: number;
  /** TillRegistry shop id, as a decimal string. */
  shopId: string;
  /** bytes32 order id, unique per order. */
  orderId: Hex;
  /** Amount in tUSD8's smallest unit (6 decimals), as a decimal string. */
  amount: string;
  /** What the customer sees ("2 coffees"). */
  note: string;
  /** Unix seconds after which the order can't be paid. */
  expiresAt: number;
}

const ORDER_LIFETIME_SECONDS = 30 * 60;
const MAX_NOTE = 80;

function secret(): Buffer {
  const s = process.env.ORDER_SECRET?.trim();
  if (!s || s.length < 32) throw new Error("ORDER_SECRET is missing or shorter than 32 characters. Set it in web/.env.local.");
  return Buffer.from(s);
}

const b64 = (data: Buffer | string) => Buffer.from(data).toString("base64url");

function sign(payload: string): string {
  return createHmac("sha256", secret()).update(payload).digest("base64url");
}

export function newOrderId(): Hex {
  return `0x${randomBytes(32).toString("hex")}`;
}

export function cleanNote(note: unknown): string {
  return typeof note === "string" ? note.replace(/[\u0000-\u001f\u007f]/g, " ").trim().slice(0, MAX_NOTE) : "";
}

/** Make a signed order token for the QR code. */
export function createOrder(input: Omit<Order, "orderId" | "expiresAt">, now = Date.now()): { order: Order; token: string } {
  const order: Order = {
    ...input,
    orderId: newOrderId(),
    expiresAt: Math.floor(now / 1000) + ORDER_LIFETIME_SECONDS,
  };
  const payload = b64(JSON.stringify(order));
  return { order, token: `${payload}.${sign(payload)}` };
}

/** Check a token and return its order, or a plain reason it can't be used. */
export function readOrder(token: unknown, now = Date.now()): { order: Order } | { error: string } {
  if (typeof token !== "string" || token.length > 2000) return { error: "This payment link is not valid." };
  const [payload, mac] = token.split(".");
  if (!payload || !mac) return { error: "This payment link is not valid." };
  const expected = Buffer.from(sign(payload));
  const given = Buffer.from(mac);
  if (expected.length !== given.length || !timingSafeEqual(expected, given)) return { error: "This payment link has been changed or is not from this till." };
  let order: Order;
  try {
    order = JSON.parse(Buffer.from(payload, "base64url").toString("utf8"));
  } catch {
    return { error: "This payment link is not valid." };
  }
  if (
    typeof order.chainId !== "number" ||
    !/^\d{1,20}$/.test(order.shopId) ||
    !(isHex(order.orderId) && order.orderId.length === 66) ||
    !/^\d{1,30}$/.test(order.amount) ||
    typeof order.expiresAt !== "number"
  ) {
    return { error: "This payment link is not valid." };
  }
  if (order.expiresAt < Math.floor(now / 1000)) return { error: "This payment link has expired. Ask the cashier for a new one." };
  return { order };
}
