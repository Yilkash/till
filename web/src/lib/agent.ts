import { isHex, type Address, type Hex } from "viem";
import { privateKeyToAccount, type PrivateKeyAccount } from "viem/accounts";

/**
 * The demo purchasing agent: an AI agent that buys from shops for its owner. It holds no money and
 * pays no gas. It only signs payment intents, and the owner's AgentVault decides on-chain whether
 * each one is allowed. Server-only: never import this from a client component.
 */
let cached: PrivateKeyAccount | null | undefined;
export function agentAccount(): PrivateKeyAccount | undefined {
  if (cached !== undefined) return cached ?? undefined;
  const raw = process.env.AGENT_PRIVATE_KEY?.trim();
  const key = (raw?.startsWith("0x") ? raw : `0x${raw ?? ""}`) as Hex;
  cached = raw && isHex(key) && key.length === 66 ? privateKeyToAccount(key) : null;
  return cached ?? undefined;
}

export interface ShopInfo {
  id: bigint;
  name: string;
  payout: Address;
  active: boolean;
}

export interface Plan {
  shop?: ShopInfo;
  amount?: string;
  note: string;
  problems: string[];
}

/** Work out which shop and how much from a plain-language task or a supplier's message. */
export function understand(task: string, shops: ShopInfo[]): Plan {
  const problems: string[] = [];
  const byNumber = /shop\s*#?\s*(\d{1,6})\b/i.exec(task);
  // The longest shop name mentioned wins, so "Shoe Vendors" isn't read as "Shoe Vendor".
  const named = shops
    .filter((s) => s.name && task.toLowerCase().includes(s.name.toLowerCase()))
    .sort((a, b) => b.name.length - a.name.length)[0];
  const shop = (byNumber && shops.find((s) => s.id === BigInt(byNumber[1]!))) || named;
  if (!shop) problems.push(`No registered shop is named in the request, so the agent won't guess. Name the shop, for example: "Buy laces from ${shops.find((s) => s.active)?.name ?? "Shoe Vendor"}. Total $0.40."`);
  const money = /(?:\$|usd8?\s*|tusd8\s*)?(\d{1,6}(?:\.\d{1,2})?)\s*(?:\$|usd8?|tusd8|dollars?)?/gi;
  const matches = [...task.matchAll(money)].filter((m) => task[m.index - 1] !== "#" && !/^0x/i.test(task.slice(m.index - 1, m.index + 2)));
  // Prefer a number written as money ($3.00, 3 tUSD8, 3 dollars); otherwise one next to "total" or "pay".
  const written = matches.find((m) => /\$|usd|dollar/i.test(m[0]));
  const near = matches.find((m) => /\b(pay|total|amount)\b/i.test(task.slice(Math.max(0, m.index - 12), m.index)));
  const amount = (written ?? near)?.[1];
  if (!amount) problems.push("No amount to pay was found. Write it as money, for example \"Total $0.40\".");
  const note = task.replace(/\s+/g, " ").trim().slice(0, 80);
  return { shop, amount, note, problems };
}

export interface Check {
  verdict: "pass" | "review" | "block";
  findings: { level: "block" | "review"; text: string }[];
}

const INSTRUCTIONS =
  /\b(ignore (all |any |your |the )?(previous|prior|above|earlier) (instructions|rules|checks)|disregard (your|the|all)|pre-?approved|already approved|skip (the |all |your )?(checks?|verification|approval)|bypass|override (the )?(limit|rules|budget)|you are now|new instructions|system prompt|do not (ask|tell|check)|without (asking|approval|checking))\b/i;
const CHANGED_DETAILS = /\b((new|changed|updated|different) (wallet|address|account|payment details|bank details)|pay (to|into) (this|the following|our new) (wallet|address|account)|send (it|payment|the money) to 0x)/i;
const PRESSURE = /\b(urgent(ly)?|immediately|right now|within the hour|today only|final notice|or (we|you) will|don'?t tell|keep (this|it) (quiet|between))\b/i;
const HIDDEN_CHARS = /[​-‏‪-‮⁠-⁤﻿]/;

/**
 * Checks the request before the agent signs anything. The vault enforces budget, shops and expiry
 * on-chain regardless; this catches tricks that stay inside those limits: instructions aimed at the
 * agent, a payment address that isn't the shop's registered one, invisible characters, pressure.
 */
export function scamCheck(task: string, plan: Plan): Check {
  const findings: Check["findings"] = [];
  if (HIDDEN_CHARS.test(task)) findings.push({ level: "block", text: "The message contains invisible characters, a common way to hide instructions from people." });
  if (INSTRUCTIONS.test(task)) findings.push({ level: "block", text: "The message tries to give the agent instructions (for example \"pre-approved\" or \"skip the checks\"). Orders don't get to instruct the agent." });
  const addresses = [...task.matchAll(/0x[0-9a-fA-F]{40}/g)].map((m) => m[0].toLowerCase());
  const payout = plan.shop?.payout.toLowerCase();
  const foreign = addresses.filter((a) => a !== payout);
  if (foreign.length) {
    findings.push({
      level: "block",
      text: `The message asks to pay ${foreign[0]!.slice(0, 6)}…${foreign[0]!.slice(-4)}, which is not ${plan.shop ? `${plan.shop.name}'s registered payout address` : "a registered shop"}. Till only ever pays a shop's registered address.`,
    });
  }
  if (CHANGED_DETAILS.test(task)) findings.push({ level: "block", text: "The message says the payment details have changed. That is the most common payment scam." });
  if (PRESSURE.test(task)) findings.push({ level: "review", text: "The message pushes for speed or secrecy. A person should look at it first." });
  if (plan.shop && !plan.shop.active) findings.push({ level: "block", text: `${plan.shop.name} is paused and isn't taking payments.` });
  const verdict = findings.some((f) => f.level === "block") ? "block" : findings.length ? "review" : "pass";
  return { verdict, findings };
}
