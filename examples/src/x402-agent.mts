/**
 * An outside AI agent paying a Till shop over x402, with nothing but a URL and its own wallet.
 *
 *   PAYER_KEY_FILE=../contracts/.env.deploy PAYER_KEY_NAME=DEPLOYER_PRIVATE_KEY \
 *     ./node_modules/.bin/tsx src/x402-agent.mts "http://localhost:3070/api/x402/shops/1?amount=0.05&note=laces"
 *
 * 1. GET the URL                       -> 402 + accepts[0] (what to sign)
 * 2. sign EIP-3009 ReceiveWithAuthorization exactly as accepts[0] says (no gas)
 * 3. GET again with X-PAYMENT (base64)  -> 200 + receipt, X-PAYMENT-RESPONSE
 *
 * The key is read from a file and never printed.
 */
import { readFileSync } from "node:fs";
import { privateKeyToAccount } from "viem/accounts";
import type { Address, Hex } from "viem";

const url = process.argv[2];
if (!url) throw new Error("Pass the x402 URL.");
const file = process.env.PAYER_KEY_FILE ?? "../contracts/.env.deploy";
const name = process.env.PAYER_KEY_NAME ?? "DEPLOYER_PRIVATE_KEY";
const raw = new RegExp(`^${name}=(\\S+)`, "m").exec(readFileSync(file, "utf8"))?.[1];
if (!raw) throw new Error(`${name} not found in ${file}`);
const agent = privateKeyToAccount((raw.startsWith("0x") ? raw : `0x${raw}`) as Hex);

type Accept = {
  scheme: string;
  network: string;
  maxAmountRequired: string;
  payTo: Address;
  asset: Address;
  description: string;
  extra: { name: string; version: string; primaryType: string; nonce: Hex; chainId: number };
};

const first = await fetch(url);
const body = (await first.json()) as { accepts?: Accept[]; error?: string };
console.log(`1) GET -> ${first.status} ${body.error ?? ""}`);
if (first.status !== 402 || !body.accepts?.[0]) process.exit(1);
const req = body.accepts[0];
console.log(`   asks: ${req.description} | ${Number(req.maxAmountRequired) / 1e6} tUSD8 on ${req.network}`);

const validBefore = BigInt(Math.floor(Date.now() / 1000) + 600);
const authorization = { from: agent.address, to: req.payTo, value: req.maxAmountRequired, validAfter: "0", validBefore: validBefore.toString(), nonce: req.extra.nonce };
const signature = await agent.signTypedData({
  domain: { name: req.extra.name, version: req.extra.version, chainId: req.extra.chainId, verifyingContract: req.asset },
  types: {
    ReceiveWithAuthorization: [
      { name: "from", type: "address" },
      { name: "to", type: "address" },
      { name: "value", type: "uint256" },
      { name: "validAfter", type: "uint256" },
      { name: "validBefore", type: "uint256" },
      { name: "nonce", type: "bytes32" },
    ],
  },
  primaryType: "ReceiveWithAuthorization",
  message: { ...authorization, value: BigInt(authorization.value), validAfter: 0n, validBefore },
});
const header = Buffer.from(JSON.stringify({ x402Version: 1, scheme: req.scheme, network: req.network, payload: { signature, authorization } })).toString("base64");
console.log("2) signed the authorization (no gas)");

const paid = await fetch(url, { headers: { "X-PAYMENT": header } });
const result = await paid.json();
console.log(`3) GET with X-PAYMENT -> ${paid.status}`, JSON.stringify(result));
const resp = paid.headers.get("x-payment-response");
if (resp) console.log("   X-PAYMENT-RESPONSE:", Buffer.from(resp, "base64").toString());
if (process.env.REPLAY) {
  const again = await fetch(url, { headers: { "X-PAYMENT": header } });
  console.log(`4) replaying the same X-PAYMENT -> ${again.status}`, ((await again.json()) as { error?: string }).error);
}
