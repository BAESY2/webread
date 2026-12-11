export class ToolError extends Error {
  constructor(public code: string, message: string, public status = 400) { super(message); }
}

const BLOCKED_HOST = /(^|\.)(localhost|local|internal|intranet|lan|home|corp|localdomain|arpa)$/i;
export const MAX_BYTES = 3 * 1024 * 1024;
export const UA = "WebReadBot/1.0 (+https://webread.sbae36175.workers.dev/docs)";

function privateV4(h: string): boolean {
  const m = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(h);
  if (!m) return false;
  const [a, b] = [+m[1], +m[2]];
  return a === 0 || a === 10 || a === 127 || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 100 && b >= 64 && b <= 127) || a >= 224 || (a === 198 && (b === 18 || b === 19));
}

export function validateUrl(input: unknown): URL {
  if (typeof input !== "string" || !input.trim()) throw new ToolError("invalid_url", "'url' is required (absolute http/https URL)");
  let s = input.trim();
  if (s.length > 4096) throw new ToolError("invalid_url", "URL too long (max 4096 chars)");
  if (!/^[a-z][a-z0-9+.-]*:\/\//i.test(s)) s = "https://" + s;
  let u: URL;
  try { u = new URL(s); } catch { throw new ToolError("invalid_url", "Not a valid URL: " + input.slice(0, 200)); }
  if (u.protocol !== "http:" && u.protocol !== "https:") throw new ToolError("invalid_url", "Only http and https URLs are supported");
  if (u.username || u.password) throw new ToolError("invalid_url", "URLs with embedded credentials are not allowed");
  const host = u.hostname.toLowerCase().replace(/^\[|\]$/g, "");
  if (!host.includes(".") && !host.includes(":")) throw new ToolError("blocked_url", "Host must be a public domain name");
  if (BLOCKED_HOST.test(host) || privateV4(host)) throw new ToolError("blocked_url", "Private, local or reserved addresses are not allowed");
  if (host.includes(":")) { // IPv6 literal
    if (host === "::1" || host === "::" || /^(fc|fd|fe8|fe9|fea|feb|ff)/i.test(host) || /^::ffff:/i.test(host)) throw new ToolError("blocked_url", "Private, local or reserved addresses are not allowed");
  }
  if (u.port && !["80", "443", "8080", "8443"].includes(u.port)) throw new ToolError("blocked_url", "Only ports 80, 443, 8080 and 8443 are allowed");
  u.hash = "";
  return u;
}

export interface Fetched { url: string; finalUrl: string; status: number; headers: Record<string, string>; contentType: string; body: string; bytes: number; truncated: boolean; redirects: string[]; ms: number }

async function readCapped(res: Response, cap: number): Promise<{ bytes: Uint8Array; truncated: boolean }> {
  if (!res.body) return { bytes: new Uint8Array(0), truncated: false };
  const reader = res.body.getReader();
  const chunks: Uint8Array[] = []; let n = 0; let truncated = false;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    if (n + value.byteLength > cap) { chunks.push(value.subarray(0, cap - n)); n = cap; truncated = true; try { await reader.cancel(); } catch { /* */ } break; }
    chunks.push(value); n += value.byteLength;
  }
  const out = new Uint8Array(n); let o = 0; for (const c of chunks) { out.set(c, o); o += c.byteLength; }
  return { bytes: out, truncated };
}

function decode(bytes: Uint8Array, contentType: string): string {
  let cs = /charset=["']?([\w-]+)/i.exec(contentType)?.[1];
  if (!cs) {
    const head = new TextDecoder("utf-8").decode(bytes.subarray(0, 2048));
    cs = /<meta[^>]+charset=["']?([\w-]+)/i.exec(head)?.[1];
  }
  try { return new TextDecoder((cs || "utf-8").toLowerCase() as "utf-8").decode(bytes); } catch { return new TextDecoder("utf-8").decode(bytes); }
}

export async function safeFetch(input: unknown, opts: { accept?: string; maxBytes?: number; timeoutMs?: number; method?: "GET" | "HEAD"; fetchImpl?: typeof fetch } = {}): Promise<Fetched> {
  const start = Date.now();
  let u = validateUrl(input);
  const first = u.toString();
  const redirects: string[] = [];
  const f = opts.fetchImpl || fetch;
  const signal = AbortSignal.timeout(opts.timeoutMs ?? 12000);
  for (let hop = 0; hop <= 5; hop++) {
    let res: Response;
    try {
      res = await f(u.toString(), { method: opts.method || "GET", redirect: "manual", signal, headers: { "user-agent": UA, accept: opts.accept || "text/html,application/xhtml+xml,application/xml;q=0.9,text/plain;q=0.8,*/*;q=0.5", "accept-language": "en-US,en;q=0.8,*;q=0.5" } });
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      if (/timeout|abort/i.test(msg)) throw new ToolError("timeout", "Target did not respond in time", 504);
      throw new ToolError("fetch_failed", "Could not fetch target: " + msg.slice(0, 200), 502);
    }
    if (res.status >= 300 && res.status < 400 && res.headers.get("location")) {
      if (hop === 5) throw new ToolError("too_many_redirects", "More than 5 redirects", 502);
      const next = new URL(res.headers.get("location")!, u);
      redirects.push(next.toString());
      u = validateUrl(next.toString());
      try { await res.body?.cancel(); } catch { /* */ }
      continue;
    }
    const headers: Record<string, string> = {};
    res.headers.forEach((v, k) => { headers[k] = v; });
    const contentType = (res.headers.get("content-type") || "").toLowerCase();
    if (opts.method === "HEAD") return { url: first, finalUrl: u.toString(), status: res.status, headers, contentType, body: "", bytes: 0, truncated: false, redirects, ms: Date.now() - start };
    const { bytes, truncated } = await readCapped(res, opts.maxBytes ?? MAX_BYTES);
    return { url: first, finalUrl: u.toString(), status: res.status, headers, contentType, body: decode(bytes, contentType), bytes: bytes.byteLength, truncated, redirects, ms: Date.now() - start };
  }
  throw new ToolError("too_many_redirects", "More than 5 redirects", 502);
}

export function isHtml(ct: string, body: string): boolean {
  if (/html|xhtml/.test(ct)) return true;
  if (!ct || /octet-stream|text\/plain/.test(ct)) return /^\s*(<!doctype html|<html|<head|<body)/i.test(body.slice(0, 1000));
  return false;
}
