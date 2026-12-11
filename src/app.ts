import { TOOLS, TOOL_MAP, ToolDef } from "./tools";
import { ToolError } from "./fetcher";
import { Store, identify, charge, AuthError, Identity, TIERS, today, newKey, sha256hex, KEY_CREATES_PER_IP_PER_DAY, Charge, Tier } from "./meter";
import { landingPage, docsPage, termsPage, privacyPage, openapi, serverCard, llmsTxt, NAME, VERSION } from "./pages";

export interface AppEnv { store: Store; salt: string; adminToken?: string; fetchImpl?: typeof fetch; waitUntil?: (p: Promise<unknown>) => void }

const CORS: Record<string, string> = {
  "access-control-allow-origin": "*",
  "access-control-allow-methods": "GET, POST, OPTIONS",
  "access-control-allow-headers": "authorization, content-type, x-api-key, mcp-protocol-version, mcp-session-id, accept",
  "access-control-expose-headers": "x-ratelimit-limit, x-ratelimit-remaining, x-ratelimit-reset, x-tier, mcp-session-id",
};
const SEC = { "x-content-type-options": "nosniff", "referrer-policy": "strict-origin-when-cross-origin" };

function json(data: unknown, status = 200, extra: Record<string, string> = {}) {
  return new Response(JSON.stringify(data), { status, headers: { "content-type": "application/json; charset=utf-8", ...CORS, ...SEC, ...extra } });
}
function html(body: string, status = 200) {
  return new Response(body, { status, headers: { "content-type": "text/html; charset=utf-8", "cache-control": "public, max-age=300", "content-security-policy": "default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; connect-src 'self'; img-src 'self' data:; base-uri 'none'; form-action 'self'", ...SEC } });
}
function text(body: string, type = "text/plain; charset=utf-8") { return new Response(body, { headers: { "content-type": type, "cache-control": "public, max-age=300", ...CORS, ...SEC } }); }
function err(code: string, message: string, status: number, extra: Record<string, string> = {}, more: Record<string, unknown> = {}) { return json({ error: { code, message, ...more } }, status, extra); }

function rlHeaders(id: Identity, c: Charge): Record<string, string> {
  return { "x-ratelimit-limit": String(c.limit), "x-ratelimit-remaining": String(c.remaining), "x-ratelimit-reset": c.reset, "x-tier": id.tier };
}
function apiKeyFrom(req: Request, url: URL): string | null {
  const a = req.headers.get("authorization");
  if (a && /^bearer\s+/i.test(a)) return a.replace(/^bearer\s+/i, "").trim() || null;
  return req.headers.get("x-api-key")?.trim() || url.searchParams.get("api_key")?.trim() || null;
}
function clientIp(req: Request) { return req.headers.get("cf-connecting-ip") || req.headers.get("x-forwarded-for")?.split(",")[0].trim() || "unknown"; }
function quotaMessage(c: Charge, id: Identity, origin: string) {
  if (c.reason === "burst") return "Rate limit: max " + TIERS[id.tier].perMinute + " calls/minute on the " + id.tier + " tier. Slow down and retry in a few seconds.";
  return "Daily quota of " + c.limit + " calls reached on the " + id.tier + " tier (resets " + c.reset + ")." + (id.tier === "anon" ? " Get a free key (500/day) with: curl -X POST " + origin + "/v1/keys" : id.tier === "free" ? " See " + origin + "/docs#pricing for Pro." : "");
}

async function runTool(env: AppEnv, tool: ToolDef, args: Record<string, unknown>) {
  try { return { ok: true as const, data: await tool.run(args, env.fetchImpl) }; }
  catch (e) {
    if (e instanceof ToolError) return { ok: false as const, code: e.code, message: e.message, status: e.status };
    return { ok: false as const, code: "internal_error", message: "Unexpected error while processing the page", status: 500 };
  }
}

const REST_ALIASES: Record<string, string> = { read: "read_url", metadata: "get_metadata", links: "extract_links", seo: "inspect_seo" };

async function restTool(req: Request, env: AppEnv, url: URL, toolName: string): Promise<Response> {
  const tool = TOOL_MAP.get(toolName);
  if (!tool) return err("not_found", "Unknown tool " + toolName, 404);
  let args: Record<string, unknown> = {};
  if (req.method === "POST") {
    try { const b = await req.json(); if (!b || typeof b !== "object" || Array.isArray(b)) throw new Error(); args = b as Record<string, unknown>; }
    catch { return err("invalid_json", "Request body must be a JSON object", 400); }
  } else {
    for (const [k, v] of url.searchParams) if (k !== "api_key") args[k] = v;
  }
  let id: Identity;
  try { id = await identify(env.store, apiKeyFrom(req, url), clientIp(req), env.salt); }
  catch (e) { if (e instanceof AuthError) return err("unauthorized", e.message, e.status); throw e; }
  if (typeof args.url !== "string" || !args.url) return err("invalid_argument", "'url' is required", 400);
  const c = await charge(env.store, id, tool.cost);
  if (!c.ok) return err("rate_limited", quotaMessage(c, id, url.origin), 429, { ...rlHeaders(id, c), "retry-after": c.reason === "burst" ? "10" : "3600" });
  env.waitUntil?.(env.store.bumpTool(today(), tool.name, 1).catch(() => {}));
  const r = await runTool(env, tool, args);
  if (!r.ok) return err(r.code, r.message, r.status, rlHeaders(id, c));
  return json(r.data, 200, rlHeaders(id, c));
}

async function createKey(req: Request, env: AppEnv, url: URL): Promise<Response> {
  let body: Record<string, unknown> = {};
  const ct = req.headers.get("content-type") || "";
  try {
    if (ct.includes("application/json")) { const b = await req.json(); if (b && typeof b === "object") body = b as Record<string, unknown>; }
    else if (ct.includes("form")) { const f = await req.formData(); for (const [k, v] of f) body[k] = String(v); }
  } catch { return err("invalid_json", "Body must be JSON (optional fields: email, label)", 400); }
  const email = typeof body.email === "string" && body.email.trim() ? body.email.trim().slice(0, 200) : null;
  if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return err("invalid_argument", "email looks invalid", 400);
  const label = typeof body.label === "string" ? body.label.trim().slice(0, 100) || null : null;
  const ipHash = (await sha256hex(env.salt + "|" + clientIp(req))).slice(0, 32);
  const n = await env.store.incr("mk:" + ipHash, today(), 1);
  if (n > KEY_CREATES_PER_IP_PER_DAY) return err("rate_limited", "Too many keys created from this network today. Try again tomorrow.", 429);
  const key = newKey();
  const hash = await sha256hex(key);
  const prefix = key.slice(0, 11);
  await env.store.createKey({ key_hash: hash, prefix, tier: "free", disabled: 0, email, created_at: Date.now(), ip_hash: ipHash, label });
  return json({
    api_key: key, key_prefix: prefix, tier: "free", limits: TIERS.free,
    note: "Store this key now; it is shown only once (we keep only a hash).",
    usage: { rest: "curl -H 'Authorization: Bearer " + key + "' '" + url.origin + "/v1/read?url=https://example.com'", mcp_url: url.origin + "/mcp", mcp_header: "Authorization: Bearer " + key },
  }, 201);
}

async function usage(req: Request, env: AppEnv, url: URL): Promise<Response> {
  let id: Identity;
  try { id = await identify(env.store, apiKeyFrom(req, url), clientIp(req), env.salt); }
  catch (e) { if (e instanceof AuthError) return err("unauthorized", e.message, e.status); throw e; }
  const used = await env.store.getCount(id.subject, today());
  const t = TIERS[id.tier];
  return json({ tier: id.tier, key_prefix: id.keyPrefix, day: today(), used, daily_limit: t.daily, remaining: Math.max(0, t.daily - used), per_minute: t.perMinute });
}

// ---------------- MCP (streamable HTTP, stateless JSON responses) ----------------
const PROTOCOLS = ["2025-11-25", "2025-06-18", "2025-03-26", "2024-11-05"];
type Rpc = { jsonrpc?: string; id?: string | number | null; method?: string; params?: Record<string, unknown> };

async function mcpOne(msg: Rpc, req: Request, env: AppEnv, url: URL, idCache: { v?: Identity | AuthError }): Promise<Record<string, unknown> | null> {
  const isNotification = msg.id === undefined || msg.id === null;
  const reply = (result: unknown) => ({ jsonrpc: "2.0", id: msg.id, result });
  const fail = (code: number, message: string) => ({ jsonrpc: "2.0", id: msg.id ?? null, error: { code, message } });
  if (!msg || msg.jsonrpc !== "2.0" || typeof msg.method !== "string") return fail(-32600, "Invalid Request");
  if (isNotification) return null;
  const p = msg.params || {};
  switch (msg.method) {
    case "initialize": {
      const asked = typeof p.protocolVersion === "string" ? p.protocolVersion : PROTOCOLS[0];
      return reply({
        protocolVersion: PROTOCOLS.includes(asked) ? asked : PROTOCOLS[0],
        capabilities: { tools: { listChanged: false } },
        serverInfo: { name: NAME, title: "WebRead", version: VERSION, websiteUrl: url.origin + "/docs" },
        instructions: "WebRead turns any public URL into clean Markdown (read_url), metadata JSON incl. Open Graph and JSON-LD (get_metadata), absolute link lists (extract_links) and an SEO/indexability audit (inspect_seo). Works without a key at " + TIERS.anon.daily + " calls/day per IP; a free key (" + TIERS.free.daily + "/day) is one POST to " + url.origin + "/v1/keys - send it as 'Authorization: Bearer <key>'.",
      });
    }
    case "ping": return reply({});
    case "tools/list": return reply({ tools: TOOLS.map((t) => ({ name: t.name, title: t.title, description: t.description, inputSchema: t.inputSchema, annotations: { readOnlyHint: true, openWorldHint: true, idempotentHint: true, destructiveHint: false } })) });
    case "resources/list": return reply({ resources: [] });
    case "resources/templates/list": return reply({ resourceTemplates: [] });
    case "prompts/list": return reply({ prompts: [] });
    case "tools/call": {
      const name = p.name;
      const tool = typeof name === "string" ? TOOL_MAP.get(name) : undefined;
      if (!tool) return fail(-32602, "Unknown tool: " + String(name));
      const args = (p.arguments && typeof p.arguments === "object" && !Array.isArray(p.arguments) ? p.arguments : {}) as Record<string, unknown>;
      const toolErr = (m: string) => reply({ content: [{ type: "text", text: m }], isError: true });
      if (!idCache.v) { try { idCache.v = await identify(env.store, apiKeyFrom(req, url), clientIp(req), env.salt); } catch (e) { idCache.v = e instanceof AuthError ? e : new AuthError("auth failed"); } }
      if (idCache.v instanceof AuthError) return toolErr("Authentication error: " + idCache.v.message + " Get a key: POST " + url.origin + "/v1/keys");
      const id = idCache.v;
      if (typeof args.url !== "string" || !args.url) return toolErr("Invalid arguments: 'url' (string) is required.");
      const c = await charge(env.store, id, tool.cost);
      if (!c.ok) return toolErr(quotaMessage(c, id, url.origin));
      env.waitUntil?.(env.store.bumpTool(today(), tool.name, 1).catch(() => {}));
      const r = await runTool(env, tool, args);
      if (!r.ok) return toolErr("Error (" + r.code + "): " + r.message);
      const data = r.data as Record<string, unknown>;
      const meta = "[" + id.tier + " tier: " + c.remaining + "/" + c.limit + " calls left today]";
      if (tool.name === "read_url") {
        const head = "# " + (data.title || data.final_url) + "\nSource: " + data.final_url + (data.truncated ? " (truncated)" : "") + "\n\n";
        const { markdown, ...rest } = data;
        return reply({ content: [{ type: "text", text: head + markdown + "\n\n" + meta }], structuredContent: { ...rest, markdown } });
      }
      return reply({ content: [{ type: "text", text: JSON.stringify(data, null, 1) + "\n" + meta }], structuredContent: data });
    }
    default: return fail(-32601, "Method not found: " + msg.method);
  }
}

async function mcp(req: Request, env: AppEnv, url: URL): Promise<Response> {
  if (req.method === "GET") return new Response(JSON.stringify({ error: "This MCP endpoint is stateless; use POST (Streamable HTTP, JSON responses)." }), { status: 405, headers: { allow: "POST, OPTIONS", "content-type": "application/json", ...CORS } });
  if (req.method === "DELETE") return new Response(null, { status: 405, headers: { allow: "POST, OPTIONS", ...CORS } });
  if (req.method !== "POST") return err("method_not_allowed", "Use POST", 405);
  let body: unknown;
  try { body = await req.json(); } catch { return json({ jsonrpc: "2.0", id: null, error: { code: -32700, message: "Parse error" } }, 400); }
  const idCache: { v?: Identity | AuthError } = {};
  if (Array.isArray(body)) {
    if (!body.length || body.length > 20) return json({ jsonrpc: "2.0", id: null, error: { code: -32600, message: "Batch must contain 1-20 messages" } }, 400);
    const out = (await Promise.all(body.map((m) => mcpOne(m as Rpc, req, env, url, idCache)))).filter(Boolean);
    return out.length ? json(out) : new Response(null, { status: 202, headers: CORS });
  }
  const r = await mcpOne(body as Rpc, req, env, url, idCache);
  return r ? json(r) : new Response(null, { status: 202, headers: CORS });
}

// ---------------- admin ----------------
async function admin(req: Request, env: AppEnv, url: URL, db?: D1Database): Promise<Response> {
  const tok = req.headers.get("authorization")?.replace(/^bearer\s+/i, "") || "";
  if (!env.adminToken || tok.length !== env.adminToken.length || (await sha256hex(tok)) !== (await sha256hex(env.adminToken))) return err("not_found", "Not found", 404);
  if (!db) return err("unavailable", "No database", 500);
  if (url.pathname === "/admin/tier" && req.method === "POST") {
    const b = (await req.json().catch(() => ({}))) as { prefix?: string; tier?: string; disabled?: boolean };
    if (!b.prefix || !/^wr_[0-9a-f]{8}$/.test(b.prefix)) return err("invalid_argument", "prefix like wr_xxxxxxxx required", 400);
    const tier = (b.tier || "free") as Tier;
    if (!(tier in TIERS) || tier === "anon") return err("invalid_argument", "tier must be free or pro", 400);
    const r = await db.prepare("UPDATE api_keys SET tier = ?, disabled = ? WHERE prefix = ?").bind(tier, b.disabled ? 1 : 0, b.prefix).run();
    return json({ updated: r.meta.changes, prefix: b.prefix, tier, disabled: !!b.disabled, note: "Takes effect within ~60s (per-isolate key cache)." });
  }
  if (url.pathname === "/admin/stats") {
    const day = url.searchParams.get("day") || today();
    const [keys, tools, subjects] = await Promise.all([
      db.prepare("SELECT tier, COUNT(*) n FROM api_keys GROUP BY tier").all(),
      db.prepare("SELECT tool, count FROM tool_daily WHERE day = ? ORDER BY count DESC").bind(day).all(),
      db.prepare("SELECT substr(subject,1,2) kind, COUNT(*) subjects, SUM(count) calls FROM usage_daily WHERE day = ? AND subject NOT LIKE 'mk:%' GROUP BY kind").bind(day).all(),
    ]);
    return json({ day, keys: keys.results, tool_calls: tools.results, callers: subjects.results });
  }
  return err("not_found", "Not found", 404);
}

export async function handle(req: Request, env: AppEnv, db?: D1Database): Promise<Response> {
  const url = new URL(req.url);
  const path = url.pathname.replace(/\/+$/, "") || "/";
  if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: { ...CORS, "access-control-max-age": "86400" } });
  try {
    if (path === "/mcp" || path === "/mcp/stream" || path === "/sse") return await mcp(req, env, url);
    if (path.startsWith("/v1/")) {
      const seg = path.slice(4);
      if (seg === "keys" && req.method === "POST") return await createKey(req, env, url);
      if (seg === "usage") return await usage(req, env, url);
      if (seg === "tools" && req.method === "GET") return json({ tools: TOOLS.map((t) => ({ name: t.name, title: t.title, cost: t.cost, description: t.description, inputSchema: t.inputSchema })) });
      const name = seg.startsWith("tools/") ? seg.slice(6) : REST_ALIASES[seg];
      if (name && (req.method === "GET" || req.method === "POST")) return await restTool(req, env, url, name);
      return err("not_found", "Unknown endpoint. See " + url.origin + "/docs", 404);
    }
    if (path.startsWith("/admin/")) return await admin(req, env, url, db);
    if (req.method !== "GET" && req.method !== "HEAD") return err("method_not_allowed", "Method not allowed", 405);
    switch (path) {
      case "/": return html(landingPage(url.origin));
      case "/docs": return html(docsPage(url.origin));
      case "/terms": return html(termsPage(url.origin));
      case "/privacy": return html(privacyPage(url.origin));
      case "/health": return json({ ok: true, name: NAME, version: VERSION });
      case "/openapi.json": return json(openapi(url.origin), 200, { "cache-control": "public, max-age=300" });
      case "/.well-known/mcp/server-card.json": case "/.well-known/mcp.json": case "/.well-known/mcp/server.json": return json(serverCard(url.origin), 200, { "cache-control": "public, max-age=300" });
      case "/llms.txt": return text(llmsTxt(url.origin));
      case "/robots.txt": return text("User-agent: *\nAllow: /\nDisallow: /admin/\nSitemap: " + url.origin + "/sitemap.xml\n");
      case "/sitemap.xml": return text('<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">' + ["/", "/docs", "/terms", "/privacy", "/llms.txt"].map((p) => "<url><loc>" + url.origin + p + "</loc></url>").join("") + "</urlset>\n", "application/xml");
      case "/favicon.ico": return new Response(null, { status: 204 });
    }
    return err("not_found", "Not found. Docs: " + url.origin + "/docs", 404);
  } catch (e) {
    console.error("unhandled", e instanceof Error ? e.stack : e);
    return err("internal_error", "Internal error", 500);
  }
}
