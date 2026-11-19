import {
  BaseError,
  createPublicClient,
  createWalletClient,
  http,
  isAddress,
  isHex,
  parseSignature,
  verifyTypedData,
  type Address,
  type Hash,
  type Hex,
} from "viem";
import { nonceManager, privateKeyToAccount, type PrivateKeyAccount } from "viem/accounts";
import { erc20Abi, isAnvilAccount, receiveWithAuthorizationTypes, tillAbi, tusd8Domain, TUSD8_ADDRESS } from "@aevum-kit/aevum";
import type { Network } from "./env";
import { explain } from "./errors";
import type { Order } from "./orders";

/**
 * x402 for Till: any AI agent can pay a Till shop over plain HTTP.
 *
 *   1. GET a Till x402 URL            -> 402 Payment Required + what to sign (this file's `requirements`)
 *   2. the agent signs an EIP-3009 ReceiveWithAuthorization with its own wallet (no gas)
 *   3. GET again with X-PAYMENT       -> Till verifies it and settles it through the Till contract
 *                                        (Till acts as its own facilitator), then 200 + X-PAYMENT-RESPONSE
 *
 * Scheme "exact" on eip155:44005 (QDay Aevum testnet), asset tUSD8. One difference from the plain
 * transferWithAuthorization flavour: the authorization is ReceiveWithAuthorization to the Till
 * contract with the order's nonce, so the payment is recorded as a Till order with a receipt, only
 * Till can submit it, and it can't be paid twice. `extra` tells the client exactly what to sign.
 * Server-only.
 */
export const X402_VERSION = 1;
export const NETWORK_ID = (chainId: number) => `eip155:${chainId}`;
const MAX_WINDOW_SECONDS = 3600n;

export interface PaymentRequirements {
  scheme: "exact";
  network: string;
  maxAmountRequired: string;
  resource: string;
  description: string;
  mimeType: string;
  payTo: Address;
  maxTimeoutSeconds: number;
  asset: Address;
  extra: {
    name: string;
    version: string;
    primaryType: "ReceiveWithAuthorization";
    nonce: Hex;
    chainId: number;
    shopId: string;
    shopName: string;
    orderId: Hex;
    payout: Address;
  };
}

export interface PaymentPayload {
  x402Version: number;
  scheme: string;
  network: string;
  payload: {
    signature: Hex;
    authorization: { from: Address; to: Address; value: string; validAfter: string; validBefore: string; nonce: Hex };
  };
}

export function requirements(net: Network, order: Order, nonce: Hex, shop: { name: string; payout: Address }, resource: string): PaymentRequirements {
  return {
    scheme: "exact",
    network: NETWORK_ID(net.chain.id),
    maxAmountRequired: order.amount,
    resource,
    description: `Pay ${shop.name} on Till${order.note ? `: ${order.note}` : ""}`,
    mimeType: "application/json",
    payTo: net.till!,
    maxTimeoutSeconds: Number(MAX_WINDOW_SECONDS),
    asset: TUSD8_ADDRESS,
    extra: {
      name: "tUSD8",
      version: "2",
      primaryType: "ReceiveWithAuthorization",
      nonce,
      chainId: net.chain.id,
      shopId: order.shopId,
      shopName: shop.name,
      orderId: order.orderId,
      payout: shop.payout,
    },
  };
}

export function decodePaymentHeader(header: string | null): PaymentPayload | null {
  if (!header) return null;
  try {
    const p = JSON.parse(Buffer.from(header, "base64").toString("utf8")) as PaymentPayload;
    const a = p?.payload?.authorization;
    if (!a || !isHex(p.payload.signature) || !isAddress(a.from) || !isAddress(a.to) || !isHex(a.nonce)) return null;
    if (![a.value, a.validAfter, a.validBefore].every((x) => typeof x === "string" && /^\d{1,78}$/.test(x))) return null;
    return p;
  } catch {
    return null;
  }
}

export const encodeHeader = (o: unknown) => Buffer.from(JSON.stringify(o)).toString("base64");

let cached: PrivateKeyAccount | null | undefined;
function relayer(net: Network): PrivateKeyAccount | undefined {
  if (cached === undefined) {
    const raw = process.env.RELAYER_PRIVATE_KEY?.trim();
    const key = (raw?.startsWith("0x") ? raw : `0x${raw ?? ""}`) as Hex;
    cached = raw && isHex(key) && key.length === 66 ? privateKeyToAccount(key, { nonceManager }) : null;
  }
  if (!cached || (isAnvilAccount(cached.address) && net.chain.id === 44005)) return undefined;
  return cached;
}

const inFlight = new Map<string, number>();
let day = "";
let settledToday = 0;
const DAILY_LIMIT = Number(process.env.X402_DAILY_LIMIT ?? 300);

/** Checks an X-PAYMENT against what Till asked for, then settles it through the Till contract. */
export async function verifyAndSettle(
  net: Network,
  order: Order,
  expectedNonce: Hex,
  p: PaymentPayload,
): Promise<{ ok: true; tx: Hash; payer: Address } | { ok: false; error: string; status: number }> {
  const a = p.payload.authorization;
  const no = (error: string, status = 402) => ({ ok: false as const, error, status });
  if (p.x402Version !== X402_VERSION || p.scheme !== "exact") return no("Unsupported x402 version or scheme. Use x402Version 1, scheme \"exact\".");
  if (p.network !== NETWORK_ID(net.chain.id)) return no(`Wrong network. This payment is on ${NETWORK_ID(net.chain.id)}.`);
  if (a.to.toLowerCase() !== net.till!.toLowerCase()) return no("The authorization must be to the Till contract (payTo).");
  if (a.value !== order.amount) return no("The authorization amount doesn't match the price.");
  if (a.nonce.toLowerCase() !== expectedNonce.toLowerCase()) return no("The authorization nonce doesn't match this order (use extra.nonce).");
  const now = BigInt(Math.floor(Date.now() / 1000));
  if (BigInt(a.validBefore) <= now + 5n) return no("The authorization has expired.");
  if (BigInt(a.validBefore) > now + MAX_WINDOW_SECONDS) return no("The authorization window is too long (max 1 hour).");
  if (BigInt(a.validAfter) > now) return no("The authorization isn't valid yet.");

  const message = { from: a.from, to: a.to, value: BigInt(a.value), validAfter: BigInt(a.validAfter), validBefore: BigInt(a.validBefore), nonce: a.nonce };
  const good = await verifyTypedData({
    address: a.from,
    domain: tusd8Domain(net.chain.id, TUSD8_ADDRESS),
    types: receiveWithAuthorizationTypes,
    primaryType: "ReceiveWithAuthorization",
    message,
    signature: p.payload.signature,
  }).catch(() => false);
  if (!good) return no("The signature doesn't match the payer.");

  const account = relayer(net);
  if (!account) return no("Payments aren't available on this server right now.", 503);
  const client = createPublicClient({ chain: net.chain, transport: http(undefined, { retryCount: 3 }) });
  const balance = await client.readContract({ address: TUSD8_ADDRESS, abi: erc20Abi, functionName: "balanceOf", args: [a.from] });
  if (balance < BigInt(a.value)) return no("The payer doesn't have enough tUSD8.");

  const today = new Date().toISOString().slice(0, 10);
  if (today !== day) {
    day = today;
    settledToday = 0;
  }
  if (settledToday >= DAILY_LIMIT) return no("x402 payments are paused for today. Try again tomorrow.", 503);

  const key = `${net.chain.id}:${order.shopId}:${order.orderId.toLowerCase()}`;
  if (Date.now() - (inFlight.get(key) ?? 0) < 120_000) return no("This order is already being paid.", 409);
  inFlight.set(key, Date.now());
  try {
    const shopId = BigInt(order.shopId);
    if (await client.readContract({ address: net.till!, abi: tillAbi, functionName: "isPaid", args: [shopId, order.orderId] })) return no("This order is already paid.", 409);
    const sig = parseSignature(p.payload.signature);
    const v = Number(sig.v ?? BigInt(27 + (sig.yParity ?? 0)));
    const call = {
      account,
      address: net.till!,
      abi: tillAbi,
      functionName: "payWithAuthorization",
      args: [shopId, order.orderId, a.from, BigInt(a.value), BigInt(a.validAfter), BigInt(a.validBefore), v, sig.r, sig.s],
    } as const;
    await client.simulateContract(call);
    const wallet = createWalletClient({ account, chain: net.chain, transport: http(undefined, { retryCount: 3 }) });
    const tx = await wallet.writeContract({ ...call, type: "legacy" });
    settledToday++;
    const receipt = await client.waitForTransactionReceipt({ hash: tx, timeout: 60_000 }).catch(() => null);
    if (receipt && receipt.status !== "success") return no("The payment failed on-chain. Nothing was charged.", 502);
    return { ok: true, tx, payer: a.from };
  } catch (e) {
    if (e instanceof BaseError && /insufficient funds/i.test(e.message)) return no("Payments are briefly unavailable. Nothing was charged.", 503);
    return no(explain(e));
  } finally {
    inFlight.delete(key);
  }
}
