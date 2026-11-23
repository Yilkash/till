import assert from "node:assert/strict";
import { test } from "node:test";
import { privateKeyToAccount } from "viem/accounts";
import type { Address, Chain, Hex } from "viem";
import { receiveWithAuthorizationTypes, tusd8Domain, TUSD8_ADDRESS } from "@aevum-kit/aevum";

// No relayer key: a payment that passes every check stops at "Payments aren't available" (503)
// before touching any chain, so these tests run offline and never move funds.
delete process.env.RELAYER_PRIVATE_KEY;
const { verifyAndSettle, requirements, decodePaymentHeader, encodeHeader, NETWORK_ID } = await import("../src/lib/x402");
import type { Network } from "../src/lib/env";
import type { Order } from "../src/lib/orders";
import type { PaymentPayload } from "../src/lib/x402";

const payer = privateKeyToAccount(`0x${"55".repeat(32)}`);
const stranger = privateKeyToAccount(`0x${"66".repeat(32)}`);
const till = "0xFa2480926aB9532fFa22978def76a075065fEb7B" as Address;
const chain = { id: 44005, name: "Aevum testnet", nativeCurrency: { name: "tQDAY", symbol: "tQDAY", decimals: 18 }, rpcUrls: { default: { http: ["http://127.0.0.1:1"] } } } as Chain;
const net = { key: "aevum", label: "Aevum testnet", chain, till, hasExplorer: false } as Network;
const order: Order = { chainId: 44005, shopId: "1", orderId: `0x${"ab".repeat(32)}`, amount: "1500000", note: "laces", expiresAt: Math.floor(Date.now() / 1000) + 3600 } as Order;
const nonce = `0x${"cd".repeat(32)}` as Hex;
const now = () => Math.floor(Date.now() / 1000);

type Auth = PaymentPayload["payload"]["authorization"];
async function pay(change: Partial<Auth> = {}, signer = payer, top: Partial<PaymentPayload> = {}): Promise<PaymentPayload> {
  const a: Auth = { from: payer.address, to: till, value: order.amount, validAfter: "0", validBefore: String(now() + 600), nonce, ...change };
  const signature = await signer.signTypedData({
    domain: tusd8Domain(44005, TUSD8_ADDRESS),
    types: receiveWithAuthorizationTypes,
    primaryType: "ReceiveWithAuthorization",
    message: { from: a.from, to: a.to, value: BigInt(a.value), validAfter: BigInt(a.validAfter), validBefore: BigInt(a.validBefore), nonce: a.nonce },
  });
  return { x402Version: 1, scheme: "exact", network: NETWORK_ID(44005), payload: { signature, authorization: a }, ...top };
}
async function expectRejected(p: PaymentPayload, message: RegExp) {
  const r = await verifyAndSettle(net, order, nonce, p);
  assert.equal(r.ok, false);
  if (!r.ok) {
    assert.equal(r.status, 402);
    assert.match(r.error, message);
  }
}

test("x402: the 402 reply tells the agent to sign for the Till contract, this order's nonce and the exact price", () => {
  const req = requirements(net, order, nonce, { name: "Shoe Vendor", payout: stranger.address }, "/api/x402/shops/1");
  assert.equal(req.payTo, till);
  assert.equal(req.maxAmountRequired, "1500000");
  assert.equal(req.network, "eip155:44005");
  assert.equal(req.asset, TUSD8_ADDRESS);
  assert.equal(req.extra.nonce, nonce);
  assert.equal(req.extra.primaryType, "ReceiveWithAuthorization");
});

test("x402: a correctly signed payment passes every check", async () => {
  const r = await verifyAndSettle(net, order, nonce, await pay());
  // It only stops because this test server has no relayer, after all the checks passed.
  assert.deepEqual(r, { ok: false, error: "Payments aren't available on this server right now.", status: 503 });
});

test("x402: a tampered amount, payee, nonce or network is rejected", async () => {
  await expectRejected(await pay({ value: "1" }), /amount doesn't match/);
  await expectRejected(await pay({ to: stranger.address }), /must be to the Till contract/);
  await expectRejected(await pay({ nonce: `0x${"ef".repeat(32)}` }), /nonce doesn't match this order/);
  await expectRejected(await pay({}, payer, { network: "eip155:1" }), /Wrong network/);
  await expectRejected(await pay({}, payer, { scheme: "upto" }), /Unsupported x402 version or scheme/);
});

test("x402: expired, not-yet-valid and over-long authorizations are rejected", async () => {
  await expectRejected(await pay({ validBefore: String(now() - 1) }), /expired/);
  await expectRejected(await pay({ validAfter: String(now() + 600), validBefore: String(now() + 1200) }), /isn't valid yet/);
  await expectRejected(await pay({ validBefore: String(now() + 7200) }), /window is too long/);
});

test("x402: a forged signature, or a signed field changed afterwards, is rejected", async () => {
  // A stranger signs in the payer's name.
  await expectRejected(await pay({}, stranger), /signature doesn't match the payer/);
  // The payer signed a 10-minute window; someone stretches it to 20 minutes after signing.
  const p = await pay();
  p.payload.authorization.validBefore = String(now() + 1200);
  await expectRejected(p, /signature doesn't match the payer/);
});

test("x402: malformed X-PAYMENT headers are refused before any check runs", async () => {
  assert.equal(decodePaymentHeader(null), null);
  assert.equal(decodePaymentHeader("not base64 json"), null);
  const p = await pay();
  assert.equal(decodePaymentHeader(encodeHeader({ ...p, payload: { ...p.payload, signature: "nope" } })), null);
  assert.equal(decodePaymentHeader(encodeHeader({ ...p, payload: { ...p.payload, authorization: { ...p.payload.authorization, value: "-5" } } })), null);
  assert.deepEqual(decodePaymentHeader(encodeHeader(p)), p);
});
