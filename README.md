# Till

![Till](docs/brand/till-banner.jpg)

**Payment infrastructure for human and agent commerce.**
In plain words: a checkout where people and AI agents both pay the shop. Built on **QDay Aevum testnet** (chain `44005`) for the Aevum Builder Challenge #1.

Till is a full shop till: price list, QR checkout, receipts, refunds and live sales. It also safely lets AI agents be customers and pay suppliers. A spending limit alone doesn't make an agent safe to pay with, so Till puts five layers around every agent payment: a verified identity, an AI that reads bills as untrusted text, a scam check, a signed one-time intent, and on-chain spending limits.

A shop rings up a sale and shares a QR code or payment link. Then one of three things happens:
- **A person** opens the link, sees the verified shop name, logs in with Google or email and pays. There's no gas, no seed phrase and no crypto words. A swapped link can't redirect the money.
- **Their AI agent** pays from a **spending card**, a smart contract with a weekly budget, a per-payment cap, allowed shops and an expiry. It can't spend more than the owner allowed, even if the agent is tricked.
- **Any outside AI agent** pays over plain HTTP with **x402**.

Every payment gets a receipt, shows in the shop's sales and can be refunded with one signature. Each of these flows has a [real transaction on Aevum testnet](#sample-transactions-on-aevum-testnet).

> **QDay's guidance, which Till follows** (PQA-Morris, QDay team, Discord, 19 Nov 2026):
> *"Account abstraction isn't required. A normal wallet plus tUSD8 payments on Aevum is enough. For gasless payments, use EIP-3009 with a relayer."*
> *"To get budgets, per-transaction limits, expiry and revoke, write them into your own contract. That counts for the judging criteria."*
> *"tUSD8 supports EIP-3009 (transferWithAuthorization), so you can run your own [x402 facilitator]."*
> *"ERC-8004 registries: none are officially provided. You can deploy your own."*

---

## What's in it

| For | What they can do |
|---|---|
| **Shop owner** | Create a shop and keep a price list. Ring up a sale and show the QR. Watch sales arrive live. Refund with one signature. Add cashiers. Pause the shop. |
| **Customer** | Scan, log in with Google, email or a wallet, and tap **Pay**. Gas-free. Gets a receipt page. |
| **Owner of an AI agent** | Give the agent a **spending card**: an ongoing card (weekly budget, per-payment cap, "ask me above $X", allowed shops, expiry) or a **one-time card** (one shop, one amount, expires in hours). Top it up, take money back, pause it. See every decision the agent made. |
| **Supplier** | Gets a private **bill link**. They post a bill and the owner's agent checks it and pays it, or asks the owner first. |
| **Any AI agent** | Pays any Till shop over **x402**: request → `402 Payment Required` → sign (no gas) → `200` + receipt. |

### Confirmation of Payee, built in

Every shop is registered on-chain with its name and payout address (`TillRegistry`). Before anyone pays, a person or an agent, they see the verified shop name ("You're paying Shoe Vendor"), and the contract can only send the money to that shop's registered payout address. A QR code, a link or a bill can't redirect it, and only the shop owner can change the payout address.

### How an agent payment is checked

Every agent order goes through the same steps, and each one is logged:

1. **Who is paying?** The agent must be registered in Till's **ERC-8004** identity registry.
2. **Read the order.** Claude (`claude-haiku-5-5`) reads it as **untrusted text**. The code then checks that the shop exists and that the amount appears in the text, so the model can't invent either.
3. **Scam check.** It looks for prompt injection ("ignore your rules…"), urgency, changed bank details and pay-someone-else tricks. Rule checks run too, as a backstop.
4. **The agent signs one payment intent**, for that shop, that amount and that order only. It never holds money.
5. **The spending card contract enforces the limits on-chain**: budget, cap, allowed shops, expiry, approval threshold and pause. Above the threshold, the payment waits for the owner's OK.

Agent tasks use persistent request IDs. Supplier bills require an invoice number, scoped to the card and supplier shop. Retrying the same request reuses its saved payment intent; changing its details with the same ID is rejected.

### Identity, authorization and invoice security

The AI is never the final authority on a payment. It only reads the order. Code validates it, and the contract decides.

**Full detail:** [`THREAT-MODEL.md`](THREAT-MODEL.md) lists every threat, the defence, **where it's enforced (contract or server)** and the test that proves it. It separates what the contracts guarantee from what the server checks.

| Question | How Till answers it |
|---|---|
| **Identity:** is this agent really acting for Ada? | Ada's spending card is her own contract, and it only accepts signatures from the agent key **she** set. The agent also has a public ERC-8004 identity (agent #1). Linking a wallet to it needs that wallet's signature, and a transfer clears the link. Owner actions need Ada's signed ownership check. |
| **Authorization:** can the agent exceed its permissions? | No. The budget, the per-payment cap, the allowed shops, the expiry, the approval threshold and the pause are enforced on-chain by the card contract, so a tricked AI or a stolen agent key still can't spend past them. Each rule has a test ([`THREAT-MODEL.md`](THREAT-MODEL.md)). |
| **Invoice security:** fake bills, changed addresses, replays | Money only ever goes to the shop's payout address registered on-chain, so a bill can't redirect it. Each signed intent is one-time and expires. Request IDs and invoice numbers stop double payment. Bill links are private, tied to one supplier shop, and revocable, and a scam check flags manipulation. |

**Honest gaps:**
- The ERC-8004 check runs in Till's server, not inside the card contract. The card's own agent-key check is what binds the agent to the owner.
- A genuine supplier can still overcharge within the card's limits, because Till doesn't yet match a bill against an order or delivery. The per-payment cap and the "ask me above $X" threshold limit the damage. Matching bills to purchase orders is on the roadmap.

---

## How it works

```mermaid
flowchart LR
  C[Customer<br/>Google / email login] -- signs EIP-3009, no gas --> R[Till relayer]
  X[Outside AI agent] -- x402: X-PAYMENT --> F[Till x402 facilitator]
  A[Owner's AI agent] -- signed intent --> V[AgentVault<br/>spending card]
  R --> T[Till contract]
  F --> T
  V -- only within limits --> T
  T -- tUSD8 --> P[Shop's payout address]
  T -. PaymentReceived .-> S[Sales, receipts, refunds]
  G[(TillRegistry<br/>shops, cashiers)] --- T
  I[(TillAgentRegistry<br/>ERC-8004)] --- A
```

- **Gas-free payments.** The customer signs an EIP-3009 `ReceiveWithAuthorization` for the exact amount, made out to the Till contract, with a nonce tied to the order. Till's relayer submits it and pays the gas. Because the signature is bound to that order, it can't be redirected, changed or paid twice.
- **x402.** Till is its own facilitator, as QDay suggested. It uses scheme `exact` on `eip155:44005` with asset tUSD8. The 402 reply includes `extra` with the exact EIP-712 domain and nonce to sign. Each x402 payment becomes a normal Till order, so it gets a receipt and appears in Sales. It uses `ReceiveWithAuthorization` to the Till contract rather than a plain transfer, so only Till can submit it and it's recorded against the order.
  - `GET /api/x402/shops/{shopId}?amount=1.50&note=laces` buys from any shop.
  - `GET /api/x402/pay/{token}` pays an order the cashier already rang up (the same one as the QR).
  - Try it: `examples/src/x402-agent.mts`.
- **Spending cards instead of session keys.** QDay has no bundler or session-key policy contracts on Aevum. `AgentVault` puts budgets, caps, expiry and revoke into our own contract, as QDay recommended. The owner creates one in **one transaction** with an EIP-2612 permit (`createVaultWithAgent`).
- **Refunds.** The shop owner signs once and the relayer sends the refund (`refundWithAuthorization`). A shop can never refund more than was paid.

---

## Deployed on Aevum testnet (chain 44005)

| Contract | Address (Explorer) | Built from commit |
|---|---|---|
| `TillRegistry` (shops, payout addresses, cashiers) | [`0x8b93A7fC8aF791bbD92c7Fe238B9c04Ef50ab993`](https://explorer-test.qday.info/address/0x8b93A7fC8aF791bbD92c7Fe238B9c04Ef50ab993) | `fb8074d` |
| `Till` (payments, receipts, refunds) | [`0xFa2480926aB9532fFa22978def76a075065fEb7B`](https://explorer-test.qday.info/address/0xFa2480926aB9532fFa22978def76a075065fEb7B) | `fb8074d` |
| `AgentVaultFactory` V3 (spending cards) | [`0x064808553bF5BcbF008190b65e07D20142E30A5d`](https://explorer-test.qday.info/address/0x064808553bF5BcbF008190b65e07D20142E30A5d) | `d66dfe1` |
| `TillAgentRegistry` (ERC-8004 identity) | [`0x99EA27D3192C75401528Cd5FC65062E610935845`](https://explorer-test.qday.info/address/0x99EA27D3192C75401528Cd5FC65062E610935845) | `1061058` |
| Till's demo agent (ERC-8004 agent **#1**) | [`0x7eEbC97bb7EDb18F9602FB7962c9152fCc3223F9`](https://explorer-test.qday.info/address/0x7eEbC97bb7EDb18F9602FB7962c9152fCc3223F9) | [register tx](https://explorer-test.qday.info/tx/0x05ff43cfdcbbc8a2ec7fee9e23cd5a57f99277eb45fb0e9695d0c50510d79dbb) |
| tUSD8 (QDay's test stablecoin) | [`0x456569838f1d43009A91ebA4263147Afd7233483`](https://explorer-test.qday.info/address/0x456569838f1d43009A91ebA4263147Afd7233483) | QDay |

- The full manifest is in [`deployments/aevum-testnet.json`](deployments/aevum-testnet.json). It also lists two earlier factory versions (`V1` and `V2`), which the app still reads so older cards keep working.
- Explorer: https://explorer-test.qday.info. Source verification on the explorer was down during the build, so each contract above lists the exact git commit it was built from.

### Sample transactions on Aevum testnet

Every flow below ran on-chain. Click through to see the call and the tUSD8 transfers.

| Flow | Call | Transaction |
|---|---|---|
| Gasless customer payment (paid via Privy login, relayer paid gas) | `Till.payWithAuthorization` | [`0xf62217d3…13a32a`](https://explorer-test.qday.info/tx/0xf62217d3ae79e6e65bb27bd3b11a7393a3ef93fdd399a47eb2dd6f8e5613a32a) |
| AI agent pays from its spending card | `AgentVault.payByAgent` | [`0xfa8690bf…5d008c`](https://explorer-test.qday.info/tx/0xfa8690bf0432e8b7468bd27816105fbd459ebc62504b957f9f6ee8e6fa5d008c) |
| Outside AI agent pays over x402 (`examples/src/x402-agent.mts`, shop #1, $0.05) | `Till.payWithAuthorization` | [`0x763dfdc9…6e2a`](https://explorer-test.qday.info/tx/0x763dfdc94fb2e9536d0633a435d4100544178c90de2bbfed265634d1fb718e2a) |
| One-signature gasless refund | `Till.refundWithAuthorization` | [`0x027c4282…b4f0`](https://explorer-test.qday.info/tx/0x027c428271d68fd6a20a4a01d39bccb3a5abd3870478b26857d2d15cfdfbd4f0) |
| Spending card created in one transaction (EIP-2612 permit) | `AgentVaultFactory.createVaultWithAgent` | [`0xfd7cdd0a…5b92`](https://explorer-test.qday.info/tx/0xfd7cdd0a92cb78a675fdc13d4158feb4233da26b757dae02e406e16b9c375b92) |
| Till's agent registered as ERC-8004 agent #1 | `TillAgentRegistry.register` | [`0x05ff43cf…79dbb`](https://explorer-test.qday.info/tx/0x05ff43cfdcbbc8a2ec7fee9e23cd5a57f99277eb45fb0e9695d0c50510d79dbb) |

- **Live demo:** _TBD_
- **Demo video:** _TBD_

---

## Run it

You need Node 22.13+ (with built-in SQLite), pnpm and Foundry.

```bash
make install
make check                         # build, Shanghai opcode check, unit + fork tests
cp web/.env.example web/.env.local # fill in the settings (names and meaning are in the file)
cd web && pnpm build && pnpm start -p 3070
```

- **Login:** add your site's origin to your Privy app's allowed origins. The demo uses `http://localhost:3070`.
- **The relayer key** needs a little tQDAY for gas. New logins get 0.02 tQDAY from `/api/gas`, so they can set up a spending card.
- **The AI reader** is used when `ANTHROPIC_API_KEY` is set. Without it, Till falls back to the rule-based reader.

**Security:** see [`THREAT-MODEL.md`](THREAT-MODEL.md): contract guarantees vs server checks, with each defence mapped to the test that proves it. **Feedback for QDay:** [`ECOSYSTEM-FEEDBACK.md`](ECOSYSTEM-FEEDBACK.md).

**Tests:** 50 contract tests (`forge test`) plus 32 server tests (`pnpm --filter web test`). Build contracts first (`make build`); the web tests start an isolated Anvil instance and do not use live funds. They include attack cases: over-budget, wrong shop, expired card, replayed or redirected signatures, refunding more than was paid, linking a wallet you don't control, strangers editing an agent, prompt injection that fools the AI, tampered x402 payments, and an agent key that doesn't own its ERC-8004 identity.

---

## Operating notes

### Owner verification and upgrading

- On the AI agent page, choose **Verify ownership** and sign the displayed message. The server checks the current on-chain owner and opens a one-hour, HttpOnly session scoped to that card and chain. Task submission, private activity and bill-link management require this session. Changing card ownership invalidates it.
- Bill links are private bearer capabilities. Anyone holding one can submit bills within the card's limits. Use **Replace link** or **Revoke link** to invalidate a shared link. Old HMAC links from earlier versions no longer work; verify ownership and issue new links after upgrading.
- Configure `APP_ORIGIN` to the browser-facing origin. Configure `TRUSTED_IP_HEADER` only if your reverse proxy overwrites that header; without it, callers share an anonymous quota bucket.
- Existing `.data/agent-log.jsonl` records (or `AGENT_LOG_FILE`) import once into SQLite when activity is first read/written. Keep the old file until the import is verified. Past JSONL records do not contain signed intents, so historical payments cannot be retroactively deduplicated by new request IDs.
- A **Confirming payment** result means the outcome is uncertain. Retry/check the same task or invoice number. Do not create a replacement invoice until the original resolves. The console keeps its request ID in browser session storage; keep the tab/session until confirmation. The explicit **Start a new purchase** action creates a new request.
- Supplier shop IDs and amounts come directly from their validated form fields. Free-text tasks must contain one unambiguous monetary amount; bare invoice numbers and quantities are ignored. Include `shop #ID` for direct lookup at any registry size. Name-based discovery is cached, batched and limited to small registries.

## Project layout

```
contracts/src/       Till, TillRegistry, AgentVault, AgentVaultFactory, TillAgentRegistry
contracts/test/      unit tests + fork tests against the real tUSD8
packages/aevum/      chain config, ABIs, signing helpers
web/src/app/         pages: dashboard, checkout (till), shops, agents, pay, receipt, bill
web/src/app/api/     relay, orders, refund, agent, inbox (bill links), x402, gas, sales
web/src/lib/         agent pipeline (agentRun), AI reader (agentBrain), rules (agent), x402
examples/src/        register-agent.mts, x402-agent.mts
```

---

## Honest limits

- **Testnet only.** Amounts are tUSD8 test dollars.
- **A one-time card pays one bill.** It can't split a bill across two payments.
- **Single host with persistent storage.** Agent requests, private bill links, owner challenges, audit records and agent/gas quotas use SQLite (`TILL_DB_FILE`, default `web/.data/till.sqlite`). Keep its local volume across restarts and back it up with SQLite tooling. The relayer still uses a process-local nonce manager, and other payment routes retain process-local quotas: run one application instance. Multiple hosts or ephemeral/serverless deployments require a shared transactional database and a relayer queue; do not put SQLite on a network filesystem.
- **The AI can be wrong.** That's why it never decides alone: the code validates the shop and the amount, and the contract enforces the limits.

## Roadmap

Matching supplier bills to purchase orders. Settlement to local bank accounts for shops. Agent reputation (ERC-8004 reputation registry). Subscriptions on spending cards. Shared cards for teams. A mainnet deploy when Aevum launches.

---

## Built during the challenge, and AI disclosure

- **Fresh build.** This repo started from QDay's [aevum-starter-kit](https://github.com/qday-io/aevum-starter-kit). The commits by **PQA-Morris** (12–16 Nov 2026) are the starter kit. Every Till commit is by **Yilkash** and dates from **17 Nov 2026** onward. All contracts were deployed on 17 Nov 2026 or later. The starter kit's original README is in [`docs/STARTER-KIT.md`](docs/STARTER-KIT.md).
- **AI-written code.** Much of the code in this repo was written with **Claude Code** (Anthropic's AI coding tool), directed, reviewed and tested by the author. The app itself uses Claude to read agent orders, as described above.

## License

MIT. The starter kit is © 2026 PQA Labs (see `LICENSE`).
