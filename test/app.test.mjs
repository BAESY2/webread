import { test } from "node:test";
import assert from "node:assert/strict";
import * as core from "../.testbuild/core.mjs";
import { wasmRunner } from "./setup.mjs";
core.setRunner(wasmRunner());

const PAGE = '<html lang="en"><head><title>Example Domain</title><meta name="description" content="Example"></head><body><main><h1>Example Domain</h1><p>' + "This domain is for use in examples. ".repeat(10) + '<a href="/more">More</a></p></main></body></html>';
const fetchImpl = async (url) => url === "https://example.com/" ? new Response(PAGE, { headers: { "content-type": "text/html" } }) : new Response("nope", { status: 404 });
const mk = () => ({ store: new core.MemoryStore(), salt: "s", fetchImpl, adminToken: "adm" });
let ipn = 0;
const req = (path, init = {}, ip) => new Request("https://webread.test" + path, { ...init, headers: { "cf-connecting-ip": ip || "1.2.3." + (++ipn % 250), ...(init.headers || {}) } });
const rpc = (body, headers = {}, ip) => req("/mcp", { method: "POST", headers: { "content-type": "application/json", ...headers }, body: JSON.stringify(body) }, ip);

test("REST read anonymous with rate limit headers", async () => {
  const env = mk();
  const r = await core.handle(req("/v1/read?url=example.com"), env);
  assert.equal(r.status, 200);
  const j = await r.json();
  assert.match(j.markdown, /^# Example Domain/);
  assert.equal(r.headers.get("x-tier"), "anon");
  assert.equal(r.headers.get("x-ratelimit-remaining"), String(core.TIERS.anon.daily - 1));
});

test("REST errors are clean JSON", async () => {
  const env = mk();
  let r = await core.handle(req("/v1/read"), env); assert.equal(r.status, 400);
  r = await core.handle(req("/v1/read?url=http://127.0.0.1/"), env); assert.equal(r.status, 400); assert.equal((await r.json()).error.code, "blocked_url");
  r = await core.handle(req("/v1/read?url=https://example.com/missing"), env); assert.equal(r.status, 502);
  r = await core.handle(req("/v1/read", { method: "POST", body: "not json", headers: { "content-type": "application/json" } }), env); assert.equal(r.status, 400);
  r = await core.handle(req("/v1/read?url=example.com", { headers: { authorization: "Bearer junk" } }), env); assert.equal(r.status, 401);
  r = await core.handle(req("/v1/nope"), env); assert.equal(r.status, 404);
});

test("key issuance, keyed usage, tier flip, per-IP key cap", async () => {
  const env = mk();
  const r = await core.handle(req("/v1/keys", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ email: "a@b.co" }) }, "9.9.9.9"), env);
  assert.equal(r.status, 201);
  const { api_key, key_prefix } = await r.json();
  assert.match(api_key, core.KEY_RE);
  assert.equal(env.store.keys.size, 1);
  assert.ok(![...env.store.keys.values()][0].key_hash.includes(api_key), "only hash stored");
  const r2 = await core.handle(req("/v1/metadata?url=example.com", { headers: { authorization: "Bearer " + api_key } }), env);
  assert.equal(r2.status, 200); assert.equal(r2.headers.get("x-tier"), "free");
  assert.equal((await r2.json()).title, "Example Domain");
  const u = await (await core.handle(req("/v1/usage", { headers: { "x-api-key": api_key } }), env)).json();
  assert.equal(u.used, 1); assert.equal(u.daily_limit, core.TIERS.free.daily);
  // flip to pro directly in the store (admin endpoint does the same via D1)
  [...env.store.keys.values()][0].tier = "pro"; core.clearKeyCache();
  const r3 = await core.handle(req("/v1/links?url=example.com", { headers: { authorization: "Bearer " + api_key } }), env);
  assert.equal(r3.headers.get("x-tier"), "pro");
  for (let i = 0; i < 4; i++) assert.equal((await core.handle(req("/v1/keys", { method: "POST" }, "9.9.9.9"), env)).status, 201);
  assert.equal((await core.handle(req("/v1/keys", { method: "POST" }, "9.9.9.9"), env)).status, 429);
  assert.ok(key_prefix.startsWith("wr_"));
});

test("daily quota enforced", async () => {
  const env = mk();
  const id = await core.identify(env.store, null, "5.5.5.5", "s");
  await env.store.incr(id.subject, core.today(), core.TIERS.anon.daily);
  const r = await core.handle(req("/v1/read?url=example.com", {}, "5.5.5.5"), env);
  assert.equal(r.status, 429);
  assert.match((await r.json()).error.message, /POST https:\/\/webread\.test\/v1\/keys/);
});

test("burst limiter", async () => {
  const now = Date.now();
  for (let i = 0; i < 10; i++) assert.equal(core.burstAllow("t:burst", 10, now), true);
  assert.equal(core.burstAllow("t:burst", 10, now), false);
  assert.equal(core.burstAllow("t:burst", 10, now + 61000), true);
});

test("MCP initialize / list / call / notification / batch / errors", async () => {
  const env = mk();
  let j = await (await core.handle(rpc({ jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "t", version: "1" } } }), env)).json();
  assert.equal(j.result.protocolVersion, "2025-06-18");
  assert.equal(j.result.serverInfo.name, "webread");
  j = await (await core.handle(rpc({ jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "1999-01-01" } }), env)).json();
  assert.equal(j.result.protocolVersion, "2025-11-25");
  const n = await core.handle(rpc({ jsonrpc: "2.0", method: "notifications/initialized" }), env);
  assert.equal(n.status, 202);
  j = await (await core.handle(rpc({ jsonrpc: "2.0", id: 2, method: "tools/list" }), env)).json();
  assert.deepEqual(j.result.tools.map((t) => t.name), ["read_url", "get_metadata", "extract_links", "inspect_seo"]);
  j = await (await core.handle(rpc({ jsonrpc: "2.0", id: 3, method: "tools/call", params: { name: "read_url", arguments: { url: "https://example.com" } } }), env)).json();
  assert.equal(j.result.isError, undefined);
  assert.match(j.result.content[0].text, /# Example Domain/);
  assert.equal(j.result.structuredContent.title, "Example Domain");
  j = await (await core.handle(rpc({ jsonrpc: "2.0", id: 4, method: "tools/call", params: { name: "read_url", arguments: { url: "http://10.0.0.1" } } }), env)).json();
  assert.equal(j.result.isError, true);
  j = await (await core.handle(rpc({ jsonrpc: "2.0", id: 5, method: "tools/call", params: { name: "nope", arguments: {} } }), env)).json();
  assert.equal(j.error.code, -32602);
  j = await (await core.handle(rpc({ jsonrpc: "2.0", id: 6, method: "bogus" }), env)).json();
  assert.equal(j.error.code, -32601);
  j = await (await core.handle(rpc([{ jsonrpc: "2.0", id: 7, method: "ping" }, { jsonrpc: "2.0", method: "notifications/initialized" }]), env)).json();
  assert.equal(j.length, 1); assert.deepEqual(j[0].result, {});
  const bad = await core.handle(req("/mcp", { method: "POST", body: "{", headers: { "content-type": "application/json" } }), env);
  assert.equal((await bad.json()).error.code, -32700);
  assert.equal((await core.handle(req("/mcp"), env)).status, 405);
  j = await (await core.handle(rpc({ jsonrpc: "2.0", id: 8, method: "tools/call", params: { name: "get_metadata", arguments: { url: "example.com" } } }, { authorization: "Bearer wr_bad" }), env)).json();
  assert.equal(j.result.isError, true); assert.match(j.result.content[0].text, /Malformed API key/);
});

test("discovery + pages", async () => {
  const env = mk();
  for (const p of ["/", "/docs", "/terms", "/privacy", "/llms.txt", "/robots.txt", "/sitemap.xml", "/health"]) assert.equal((await core.handle(req(p), env)).status, 200, p);
  const card = await (await core.handle(req("/.well-known/mcp/server-card.json"), env)).json();
  assert.equal(card.transport.endpoint, "https://webread.test/mcp");
  assert.equal(card.tools.length, 4);
  const oa = await (await core.handle(req("/openapi.json"), env)).json();
  assert.ok(oa.paths["/v1/read"].get);
  assert.equal((await core.handle(req("/admin/stats"), env)).status, 404);
  assert.equal((await core.handle(req("/nope"), env)).status, 404);
  assert.equal((await core.handle(req("/v1/read", { method: "OPTIONS" }), env)).status, 204);
});
