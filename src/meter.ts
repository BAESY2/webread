export type Tier = "anon" | "free" | "pro";
export const TIERS: Record<Tier, { daily: number; perMinute: number; label: string }> = {
  anon: { daily: 50, perMinute: 10, label: "Anonymous (no key)" },
  free: { daily: 500, perMinute: 60, label: "Free key" },
  pro: { daily: 25000, perMinute: 600, label: "Pro" },
};
export const KEY_CREATES_PER_IP_PER_DAY = 5;

export interface KeyRecord { key_hash: string; prefix: string; tier: Tier; disabled: number; email: string | null; created_at: number }
export interface Store {
  getKey(hash: string): Promise<KeyRecord | null>;
  createKey(rec: KeyRecord & { ip_hash: string; label: string | null }): Promise<void>;
  incr(subject: string, day: string, by: number): Promise<number>;
  getCount(subject: string, day: string): Promise<number>;
  bumpTool(day: string, tool: string, by: number): Promise<void>;
}

export function today(now = Date.now()) { return new Date(now).toISOString().slice(0, 10); }
export function resetAt(now = Date.now()) { const d = new Date(now); d.setUTCHours(24, 0, 0, 0); return d.toISOString(); }

export async function sha256hex(s: string): Promise<string> {
  const b = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(s));
  return [...new Uint8Array(b)].map((x) => x.toString(16).padStart(2, "0")).join("");
}
export function newKey(): string {
  const b = crypto.getRandomValues(new Uint8Array(20));
  return "wr_" + [...b].map((x) => x.toString(16).padStart(2, "0")).join("");
}
export const KEY_RE = /^wr_[0-9a-f]{40}$/;

// Per-isolate sliding-window burst limiter (best-effort; the daily quota in D1 is authoritative)
const windows = new Map<string, number[]>();
export function burstAllow(subject: string, perMinute: number, now = Date.now()): boolean {
  const arr = (windows.get(subject) || []).filter((t) => now - t < 60000);
  if (arr.length >= perMinute) { windows.set(subject, arr); return false; }
  arr.push(now); windows.set(subject, arr);
  if (windows.size > 5000) { for (const k of windows.keys()) { windows.delete(k); if (windows.size < 2500) break; } }
  return true;
}

const keyCache = new Map<string, { rec: KeyRecord | null; at: number }>();
export async function lookupKey(store: Store, hash: string): Promise<KeyRecord | null> {
  const c = keyCache.get(hash);
  if (c && Date.now() - c.at < 60000) return c.rec;
  const rec = await store.getKey(hash);
  keyCache.set(hash, { rec, at: Date.now() });
  if (keyCache.size > 2000) keyCache.clear();
  return rec;
}
export function clearKeyCache() { keyCache.clear(); }

export interface Identity { subject: string; tier: Tier; keyPrefix: string | null }
export class AuthError extends Error { constructor(message: string, public status = 401) { super(message); } }

export async function identify(store: Store, apiKey: string | null, ip: string, salt: string): Promise<Identity> {
  if (apiKey) {
    if (!KEY_RE.test(apiKey)) throw new AuthError("Malformed API key. Keys look like wr_ followed by 40 hex chars.");
    const hash = await sha256hex(apiKey);
    const rec = await lookupKey(store, hash);
    if (!rec) throw new AuthError("Unknown API key.");
    if (rec.disabled) throw new AuthError("This API key is disabled.", 403);
    return { subject: "k:" + hash.slice(0, 32), tier: rec.tier, keyPrefix: rec.prefix };
  }
  return { subject: "ip:" + (await sha256hex(salt + "|" + ip)).slice(0, 32), tier: "anon", keyPrefix: null };
}

export interface Charge { ok: boolean; used: number; limit: number; remaining: number; reset: string; reason?: "daily" | "burst" }
export async function charge(store: Store, id: Identity, cost: number, now = Date.now()): Promise<Charge> {
  const t = TIERS[id.tier];
  const reset = resetAt(now);
  if (!burstAllow(id.subject, t.perMinute, now)) {
    const used = await store.getCount(id.subject, today(now));
    return { ok: false, used, limit: t.daily, remaining: Math.max(0, t.daily - used), reset, reason: "burst" };
  }
  const used = await store.incr(id.subject, today(now), cost);
  if (used > t.daily) return { ok: false, used: t.daily, limit: t.daily, remaining: 0, reset, reason: "daily" };
  return { ok: true, used, limit: t.daily, remaining: t.daily - used, reset };
}

export class D1Store implements Store {
  constructor(private db: D1Database) {}
  async getKey(hash: string) {
    return await this.db.prepare("SELECT key_hash, prefix, tier, disabled, email, created_at FROM api_keys WHERE key_hash = ?").bind(hash).first<KeyRecord>();
  }
  async createKey(r: KeyRecord & { ip_hash: string; label: string | null }) {
    await this.db.prepare("INSERT INTO api_keys (key_hash, prefix, tier, disabled, email, label, ip_hash, created_at) VALUES (?, ?, ?, 0, ?, ?, ?, ?)").bind(r.key_hash, r.prefix, r.tier, r.email, r.label, r.ip_hash, r.created_at).run();
  }
  async incr(subject: string, day: string, by: number) {
    const row = await this.db.prepare("INSERT INTO usage_daily (subject, day, count) VALUES (?, ?, ?) ON CONFLICT(subject, day) DO UPDATE SET count = count + excluded.count RETURNING count").bind(subject, day, by).first<{ count: number }>();
    return row?.count ?? by;
  }
  async getCount(subject: string, day: string) {
    const row = await this.db.prepare("SELECT count FROM usage_daily WHERE subject = ? AND day = ?").bind(subject, day).first<{ count: number }>();
    return row?.count ?? 0;
  }
  async bumpTool(day: string, tool: string, by: number) {
    await this.db.prepare("INSERT INTO tool_daily (day, tool, count) VALUES (?, ?, ?) ON CONFLICT(day, tool) DO UPDATE SET count = count + excluded.count").bind(day, tool, by).run();
  }
}

export class MemoryStore implements Store {
  keys = new Map<string, KeyRecord & { ip_hash: string; label: string | null }>();
  usage = new Map<string, number>();
  tools = new Map<string, number>();
  async getKey(h: string) { return this.keys.get(h) || null; }
  async createKey(r: KeyRecord & { ip_hash: string; label: string | null }) { this.keys.set(r.key_hash, r); }
  async incr(s: string, d: string, by: number) { const k = s + "|" + d; const v = (this.usage.get(k) || 0) + by; this.usage.set(k, v); return v; }
  async getCount(s: string, d: string) { return this.usage.get(s + "|" + d) || 0; }
  async bumpTool(d: string, t: string, by: number) { const k = d + "|" + t; this.tools.set(k, (this.tools.get(k) || 0) + by); }
}
