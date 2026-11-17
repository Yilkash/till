import { createPublicClient, http, type Hex } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { aevumFork, checkoutTypedData, tillAbi, TUSD8_ADDRESS, erc20Abi } from "@aevum-kit/aevum";

const BASE = "http://127.0.0.1:3070";
const TILL = "0xc1F1218DbD85B5c61dB4C0E9F0BeACdA1D931210" as const;
const customer = privateKeyToAccount(process.env.CUST_KEY as Hex);
const client = createPublicClient({ chain: aevumFork, transport: http() });
const ok = (c: boolean, m: string) => { console.log(`${c ? "PASS" : "FAIL"}  ${m}`); if (!c) process.exitCode = 1; };

const shop = await client.readContract({ address: "0x99c316ffaB27Ae4725Bf8392e8D0C6eD5aE2523c", abi: (await import("@aevum-kit/aevum")).tillRegistryAbi, functionName: "shop", args: [1n] });
const before = await client.readContract({ address: TUSD8_ADDRESS, abi: erc20Abi, functionName: "balanceOf", args: [shop.payout] });

// 1. Cashier rings up 12.50
const o = await (await fetch(`${BASE}/api/orders`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ chainId: 440050, shopId: "1", amount: "12.50", note: "2 coffees" }) })).json();
ok(typeof o.token === "string" && o.order.amount === "12500000", "cashier creates a signed order for 12.50");

// 2. The pay page renders
const page = await fetch(`${BASE}/pay/${o.token}`);
const html = await page.text();
ok(page.status === 200 && html.includes("12.50") && html.includes("2 coffees"), "customer pay page shows the amount and note");

// 3. Tampered link is refused
const [payload, mac] = o.token.split(".");
const evil = Buffer.from(JSON.stringify({ ...JSON.parse(Buffer.from(payload, "base64url").toString()), amount: "1" })).toString("base64url") + "." + mac;
const evilPage = await (await fetch(`${BASE}/pay/${evil}`)).text();
ok(evilPage.includes("changed or is not from this till"), "a link with a changed price is rejected");

// 4. Customer signs (no gas) and the relayer pays
const nonce = await client.readContract({ address: TILL, abi: tillAbi, functionName: "paymentNonce", args: [1n, o.order.orderId] });
const validBefore = BigInt(Math.floor(Date.now() / 1000) + 600);
const signature = await customer.signTypedData(checkoutTypedData(440050, TUSD8_ADDRESS, { from: customer.address, to: TILL, value: 12_500_000n, validAfter: 0n, validBefore, nonce }));
const relayBad = await (await fetch(`${BASE}/api/relay`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ chainId: 440050, token: evil, from: customer.address, validAfter: "0", validBefore: validBefore.toString(), signature }) })).json();
ok(Boolean(relayBad.error), `relayer refuses the tampered order (${relayBad.error})`);
const r = await (await fetch(`${BASE}/api/relay`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ chainId: 440050, token: o.token, from: customer.address, validAfter: "0", validBefore: validBefore.toString(), signature }) })).json();
ok(typeof r.hash === "string", `relayer submits the payment (${r.hash ?? r.error})`);
const receipt = await client.waitForTransactionReceipt({ hash: r.hash });
ok(receipt.status === "success", "payment confirmed on-chain");
const custGas = await client.getBalance({ address: customer.address });
ok(custGas === 0n, "customer had no gas at all and still paid");
const p = await client.readContract({ address: TILL, abi: tillAbi, functionName: "paymentOf", args: [1n, o.order.orderId] });
ok(p.payer.toLowerCase() === customer.address.toLowerCase() && p.amount === 12_500_000n, "Till recorded the receipt: payer and amount");
const after = await client.readContract({ address: TUSD8_ADDRESS, abi: erc20Abi, functionName: "balanceOf", args: [shop.payout] });
ok(after - before === 12_500_000n, "shop's payout wallet received exactly 12.50");

// 5. Paying the same order again is refused
const again = await (await fetch(`${BASE}/api/relay`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ chainId: 440050, token: o.token, from: customer.address, validAfter: "0", validBefore: validBefore.toString(), signature }) })).json();
ok(Boolean(again.error), `paying twice is refused (${again.error})`);

// 6. Dashboard and receipt
const sales = await (await fetch(`${BASE}/api/sales?chainId=440050&shopId=1`)).json();
ok(sales.events?.some((e: { orderId: string; kind: string; byAgent: boolean }) => e.orderId === o.order.orderId && e.kind === "paid" && !e.byAgent), "sales dashboard lists the payment as from a customer");
ok((await fetch(`${BASE}/receipt/1/${o.order.orderId}`)).status === 200, "receipt page loads");
