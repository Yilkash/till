import { randomUUID } from "node:crypto";
import { atomic, db } from "./store";

export function clientIp(req: Request): string {
  const header = process.env.TRUSTED_IP_HEADER?.trim().toLowerCase();
  // A shared anonymous bucket is safer than trusting a caller-supplied forwarding header.
  return header ? req.headers.get(header)?.split(",")[0]?.trim() || "unknown" : "unknown";
}
export function reserveLimits(buckets: { key: string; max: number; window: number }[], now = Date.now()): string | null {
  return atomic(() => {
    const d = db();
    d.prepare("DELETE FROM limits WHERE expires <= ?").run(now);
    for (const b of buckets) {
      const row = d.prepare("SELECT COUNT(*) AS n FROM limits WHERE bucket=?").get(b.key) as { n: number };
      if (row.n >= b.max) return null;
    }
    const id = randomUUID();
    for (const b of buckets) d.prepare("INSERT INTO limits VALUES (?,?,?)").run(b.key, id, now + b.window);
    return id;
  });
}
export function releaseLimit(id: string) { db().prepare("DELETE FROM limits WHERE id=?").run(id); }
