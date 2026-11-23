import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { createPublicClient, http, isAddress, parseAbi, type Address, type Hex } from "viem";
import { networkByChainId } from "./env";
import { db } from "./store";

export const SESSION_COOKIE = "till_owner";
const SESSION_SECONDS = 3600;
const ownerAbi = parseAbi(["function owner() view returns (address)"]);
export class AuthError extends Error { constructor(message: string, public status = 401) { super(message); } }
export function sameOrigin(req: Request) {
  const origin = process.env.APP_ORIGIN || new URL(req.url).origin;
  if (req.headers.get("origin") !== origin) throw new AuthError("Open Till on its own website to continue.", 403);
  return origin;
}
function mac(value: string) {
  const key = process.env.ORDER_SECRET?.trim();
  if (!key || key.length < 32) throw new Error("ORDER_SECRET must contain at least 32 characters.");
  return createHmac("sha256", key).update(`owner-session:${value}`).digest("base64url");
}
export type OwnerSession = { address: Address; chainId: number; vault: Address; expires: number };
export function sessionToken(session: OwnerSession): string {
  const body = Buffer.from(JSON.stringify(session)).toString("base64url");
  return `${body}.${mac(body)}`;
}
export function readSession(token: string | undefined): OwnerSession | null {
  if (!token || token.length > 2000) return null;
  const parts = token.split(".");
  if (parts.length !== 2) return null;
  const [body, signature] = parts;
  const expected = Buffer.from(mac(body));
  const actual = Buffer.from(signature);
  if (actual.length !== expected.length || !timingSafeEqual(actual, expected)) return null;
  try {
    const s = JSON.parse(Buffer.from(body, "base64url").toString()) as OwnerSession;
    return isAddress(s.address) && isAddress(s.vault) && Number.isInteger(s.chainId) && s.expires > Date.now() ? s : null;
  } catch { return null; }
}
export async function vaultOwner(chainId: number, vault: Address): Promise<Address> {
  const net = networkByChainId(chainId);
  if (!net) throw new AuthError("Unknown network.", 400);
  return createPublicClient({ chain: net.chain, transport: http() }).readContract({ address: vault, abi: ownerAbi, functionName: "owner" });
}
export async function requireOwner(req: Request, chainId: number, vault: string): Promise<OwnerSession> {
  if (!isAddress(vault)) throw new AuthError("Invalid card.", 400);
  if (req.method !== "GET") sameOrigin(req);
  const token = req.headers.get("cookie")?.split(";").map((x) => x.trim()).find((x) => x.startsWith(`${SESSION_COOKIE}=`))?.slice(SESSION_COOKIE.length + 1);
  const s = readSession(token);
  if (!s || s.chainId !== chainId || s.vault.toLowerCase() !== vault.toLowerCase()) throw new AuthError("Verify ownership of this card to continue.");
  if ((await vaultOwner(chainId, vault)).toLowerCase() !== s.address.toLowerCase()) throw new AuthError("This wallet no longer owns the card.", 403);
  return s;
}
export function challenge(origin: string, address: Address, chainId: number, vault: Address) {
  const nonce = randomBytes(24).toString("hex");
  const expires = Date.now() + 5 * 60_000;
  const message = `${origin} requests proof that you own this Till spending card.\n\nWallet: ${address}\nCard: ${vault}\nChain ID: ${chainId}\nNonce: ${nonce}\nExpires: ${new Date(expires).toISOString()}\n\nThis opens a one-hour owner session. It does not transfer funds.`;
  db().prepare("DELETE FROM challenges WHERE expires <= ?").run(Date.now());
  db().prepare("INSERT INTO challenges VALUES (?,?,?)").run(nonce, JSON.stringify({ address, chainId, vault, message, origin }), expires);
  return { nonce, message };
}
export async function completeChallenge(nonce: string, signature: Hex, origin: string) {
  const row = db().prepare("SELECT body FROM challenges WHERE nonce=? AND expires>?").get(nonce, Date.now()) as { body: string } | undefined;
  if (!row) throw new AuthError("Verification expired. Try again.");
  const c = JSON.parse(row.body) as { address: Address; chainId: number; vault: Address; message: string; origin: string };
  if (c.origin !== origin) throw new AuthError("Invalid verification origin.", 403);
  const net = networkByChainId(c.chainId)!;
  const valid = await createPublicClient({ chain: net.chain, transport: http() }).verifyMessage({ address: c.address, message: c.message, signature });
  if (!valid || (await vaultOwner(c.chainId, c.vault)).toLowerCase() !== c.address.toLowerCase()) throw new AuthError("Only the card owner can open this session.", 403);
  const consumed = db().prepare("DELETE FROM challenges WHERE nonce=? AND expires>?").run(nonce, Date.now());
  if (consumed.changes !== 1) throw new AuthError("Verification already used or expired.");
  return sessionToken({ address: c.address, chainId: c.chainId, vault: c.vault, expires: Date.now() + SESSION_SECONDS * 1000 });
}
export function authFailure(e: unknown) {
  if (!(e instanceof AuthError)) console.error("[owner-auth]", e);
  return Response.json({ error: e instanceof AuthError ? e.message : "Couldn't verify card ownership. Try again." }, { status: e instanceof AuthError ? e.status : 503 });
}
