import { randomBytes } from "node:crypto";
import { type Address } from "viem";
import { db } from "./store";
import { vaultOwner } from "./ownerAuth";

/** Opaque, revocable bearer capability. Only the verified owner can issue it. */
export function inboxToken(chainId: number, vault: Address, owner: Address, rotate = false): string {
  const scope = `${chainId}:${vault.toLowerCase()}`;
  const token = randomBytes(32).toString("base64url");
  db().prepare("INSERT INTO links VALUES (?,?,?) ON CONFLICT(scope) DO NOTHING").run(scope, token, owner.toLowerCase());
  if (rotate) db().prepare("UPDATE links SET token=?,owner=? WHERE scope=?").run(token, owner.toLowerCase(), scope);
  // Changing ownership invalidates the old capability even if the new owner hasn't rotated it yet.
  db().prepare("UPDATE links SET token=?,owner=? WHERE scope=? AND owner<>?").run(token, owner.toLowerCase(), scope, owner.toLowerCase());
  return (db().prepare("SELECT token FROM links WHERE scope=?").get(scope) as { token: string }).token;
}
export function revokeInboxToken(chainId: number, vault: Address) {
  db().prepare("DELETE FROM links WHERE scope=?").run(`${chainId}:${vault.toLowerCase()}`);
}
export async function readInboxToken(token: string): Promise<{ chainId: number; vault: Address } | null> {
  if (!/^[A-Za-z0-9_-]{43}$/.test(token)) return null;
  const row = db().prepare("SELECT scope,owner FROM links WHERE token=?").get(token) as { scope: string; owner: string } | undefined;
  if (!row) return null;
  const [chain, vault] = row.scope.split(":");
  const chainId = Number(chain);
  if ((await vaultOwner(chainId, vault as Address)).toLowerCase() !== row.owner) return null;
  return { chainId, vault: vault as Address };
}
